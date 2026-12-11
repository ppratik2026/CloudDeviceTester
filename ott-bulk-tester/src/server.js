'use strict';
const path = require('path');
const fs = require('fs');
const express = require('express');
const { ROOT, DATA, loadConfig, loadAccounts } = require('./config');
const { Runner } = require('./runner');
const { submitManualOtp } = require('./otp');
const { ManualRunner } = require('./manual');
const { waf } = require('./waf');
const { Updater } = require('./updater');
const datafiles = require('./datafiles');

const VERSION = require('../package.json').version;
const runner = new Runner();
const manual = new ManualRunner(m => runner.log(m));
const updater = new Updater(m => runner.log(m));
// An update must not replace files under a running test.
const busy = () => {
  if (runner.running) return 'Stop the Auto Mode test first, then update.';
  if (manual.snapshot().totals.open > 0) return 'Close all Manual Mode windows first, then update.';
  return '';
};

// One log line per tab per minute when the WAF blocks it (not one per request).
waf.onHit = (record, info, label) => {
  const now = Date.now();
  if (record._wafLoggedAt && now - record._wafLoggedAt < 60000) return;
  Object.defineProperty(record, '_wafLoggedAt', { value: now, writable: true, enumerable: false, configurable: true });
  runner.log(`[WAF] ${label}: ${info.kind} on ${info.where}`);
};
const app = express();
app.use(express.json({ limit: '25mb' }));
app.use(express.static(path.join(ROOT, 'public')));
app.use('/results', express.static(path.join(DATA, 'results')));

app.get('/api/info', (req, res) => {
  try {
    const cfg = loadConfig();
    const accounts = loadAccounts(cfg);
    res.json({ version: VERSION, accounts: accounts.length, configOk: true, ramFix: require('./browser').netPatchActive() });
  } catch (e) {
    res.json({ version: VERSION, accounts: 0, configOk: false, error: e.message });
  }
});

app.post('/api/start', async (req, res) => {
  try {
    const b = req.body || {};
    await runner.start({ sessions: b.sessions, finder: !!b.finder, step: b.step, stepWaitSec: b.stepWaitSec });
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
});

app.post('/api/stop', async (req, res) => {
  runner.stop();
  res.json({ ok: true });
});

app.post('/api/otp', (req, res) => {
  const { id, otp } = req.body || {};
  const ok = otp && submitManualOtp(Number(id), otp);
  res.json({ ok: !!ok });
});

app.get('/api/report', (req, res) => {
  if (!runner.runDir) return res.status(404).send('No test has been run yet');
  runner.writeReport();
  const file = path.join(runner.runDir, 'report.csv');
  if (!fs.existsSync(file)) return res.status(404).send('Report not written yet');
  res.download(file, `ott-report-${path.basename(runner.runDir)}.csv`);
});

app.post('/api/public-ip', async (req, res) => {
  try { res.json({ ok: true, ip: await waf.fetchPublicIp() }); }
  catch (e) { res.json({ ok: false, error: 'Could not look up the public IP: ' + String(e.message || e).split('\n')[0] }); }
});

// ---- Settings, Accounts, Demo site (v2.0) ----
const dataAction = fn => async (req, res) => {
  try { res.json({ ok: true, result: await fn(req.body || {}) }); }
  catch (e) { res.json({ ok: false, error: String(e.message || e).split('\n')[0] }); }
};
app.get('/api/config', dataAction(() => datafiles.readConfigRaw()));
app.post('/api/config', dataAction(b => datafiles.writeConfig(b.config)));
// v2.1: Lite mode on/off switch from the Manual Mode screen. Applies to browsers opened after it.
app.post('/api/lite', dataAction(b => {
  const cfg = datafiles.readConfigRaw();
  cfg.lite = { ...(cfg.lite || {}), enabled: !!b.enabled };
  datafiles.writeConfig(cfg);
  runner.log(`Lite mode ${b.enabled ? 'ON' : 'OFF'} (used by windows/tabs opened from now on)`);
  return cfg.lite.enabled;
}));
app.get('/api/accounts', dataAction(() => datafiles.readAccounts()));
app.post('/api/accounts', dataAction(b => {
  if (runner.running) throw new Error('Stop the Auto Mode test first, then save accounts.');
  return datafiles.writeAccounts(b.rows);
}));
app.post('/api/accounts/import', dataAction(b => datafiles.importFile(b.name, Buffer.from(String(b.data || ''), 'base64'))));
app.get('/api/accounts/export', (req, res) => {
  res.set('Content-Type', 'text/csv');
  res.set('Content-Disposition', 'attachment; filename="accounts.csv"');
  res.send(datafiles.exportCsv());
});
let demoStarted = false;
app.post('/api/demo/start', dataAction(() => {
  if (!demoStarted) { require('../mock-site/server.js'); demoStarted = true; runner.log('Demo website started: http://localhost:3000/login (password Pass@123, OTP 123456)'); }
  return 'http://localhost:3000/login';
}));

// ---- Software Update (v1.3) ----
const updAction = fn => async (req, res) => {
  try { res.json({ ok: true, result: await fn(req.body || {}) }); }
  catch (e) { res.json({ ok: false, error: String(e.message || e).split('\n')[0] }); }
};
app.post('/api/update/token', updAction(b => { updater.saveToken(b.token); return updater.hasToken(); }));
app.post('/api/update/check', updAction(() => updater.check()));
app.post('/api/update/install', updAction(() => updater.install(busy)));
app.post('/api/update/rollback', updAction(b => updater.rollback(b.name, busy)));

// ---- Manual Mode (v1.1) ----
const manualAction = fn => async (req, res) => {
  try { res.json({ ok: true, result: await fn(req.body || {}) }); }
  catch (e) { res.status(400).json({ ok: false, error: String(e.message || e).split('\n')[0] }); }
};
app.post('/api/manual/add', manualAction(async b => { const w = await manual.addWindow(b.url); return { id: w.id }; }));
app.post('/api/manual/focus', manualAction(b => manual.focus(Number(b.id))));
app.post('/api/manual/close', manualAction(b => manual.close(Number(b.id))));
app.post('/api/manual/label', manualAction(b => manual.setLabel(Number(b.id), b.label)));
app.post('/api/manual/close-all', manualAction(() => manual.closeAll()));
app.post('/api/manual/clear', manualAction(() => manual.clearList()));
app.get('/api/manual/report', (req, res) => {
  manual.writeReport();
  const file = manual.reportDir && path.join(manual.reportDir, 'manual-report.csv');
  if (!file || !fs.existsSync(file)) return res.status(404).send('No manual windows opened yet');
  res.download(file, `ott-manual-report-${path.basename(manual.reportDir)}.csv`);
});

// Live updates via Server-Sent Events, once per second.
app.get('/api/stream', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  const send = () => {
    const snap = runner.snapshot();
    snap.system.browsers += manual.browsers.filter(Boolean).length;
    res.write(`data: ${JSON.stringify({ ...snap, manual: manual.snapshot(), waf: waf.summary(), update: updater.snapshot() })}\n\n`);
  };
  send();
  const t = setInterval(send, 1000);
  req.on('close', () => clearInterval(t));
});

let cfg = {};
try { cfg = loadConfig(); } catch (e) { console.error(`config.json problem: ${e.message}`); }
const port = Number(process.env.PORT || cfg.dashboardPort || 8080);
const host = process.env.HOST || cfg.dashboardHost || '127.0.0.1';
updater.startAutoCheck(busy);
const server = app.listen(port, host, () => {
  const p = server.address().port;
  console.log(`OTT Bulk Tester v${VERSION} dashboard: http://${host === '0.0.0.0' ? 'localhost' : host}:${p}`);
});

// Closes every test window and browser. The desktop app calls it before quitting.
const closeAll = () => Promise.allSettled([runner.stop(), manual.closeAll()]);
const shutdown = async () => { await closeAll(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

module.exports = {
  ready: new Promise((resolve, reject) => {
    server.on('listening', () => resolve({ port: server.address().port }));
    server.on('error', reject);
  }),
  closeAll, updater, runner, manual,
};
