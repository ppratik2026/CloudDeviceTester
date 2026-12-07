'use strict';
const path = require('path');
const fs = require('fs');
const express = require('express');
const { ROOT, loadConfig, loadAccounts } = require('./config');
const { Runner } = require('./runner');
const { submitManualOtp } = require('./otp');

const VERSION = require('../package.json').version;
const runner = new Runner();
const app = express();
app.use(express.json());
app.use(express.static(path.join(ROOT, 'public')));
app.use('/results', express.static(path.join(ROOT, 'results')));

app.get('/api/info', (req, res) => {
  try {
    const cfg = loadConfig();
    const accounts = loadAccounts(cfg);
    res.json({ version: VERSION, accounts: accounts.length, configOk: true });
  } catch (e) {
    res.json({ version: VERSION, accounts: 0, configOk: false, error: e.message });
  }
});

app.post('/api/start', async (req, res) => {
  try {
    await runner.start({ sessions: req.body && req.body.sessions });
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

// Live updates via Server-Sent Events, once per second.
app.get('/api/stream', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  const send = () => res.write(`data: ${JSON.stringify(runner.snapshot())}\n\n`);
  send();
  const t = setInterval(send, 1000);
  req.on('close', () => clearInterval(t));
});

let cfg = {};
try { cfg = loadConfig(); } catch (e) { console.error(`config.json problem: ${e.message}`); }
const port = Number(process.env.PORT || cfg.dashboardPort || 8080);
const host = process.env.HOST || cfg.dashboardHost || '127.0.0.1';
app.listen(port, host, () => {
  console.log(`OTT Bulk Tester v${VERSION} dashboard: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
});

const shutdown = async () => { await runner.stop(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
