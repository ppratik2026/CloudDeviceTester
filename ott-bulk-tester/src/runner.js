'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { ROOT, loadConfig, loadAccounts } = require('./config');
const { Session, fmt } = require('./session');
const { cancelAllManual, sleep } = require('./otp');
const sysmon = require('./sysmon');

const CHROME_ARGS = [
  '--autoplay-policy=no-user-gesture-required',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-background-media-suspend',
  '--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,GlobalMediaControls',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-dev-shm-usage',
];

class Runner {
  constructor() {
    this.reset();
  }

  reset() {
    this.running = false;
    this.stopping = false;
    this.stopRequested = false;
    this.closingBrowsers = false;
    this.sessions = [];
    this.browsers = [];
    this.logs = [];
    this.logSeq = 0;
    this.startedAt = null;
    this.finishedAt = null;
    this.cfg = null;
    this.runDir = null;
    this.prevBytes = 0;
    this.prevBytesAt = Date.now();
    this.mbps = 0;
    this.baselineRamGB = null;
    this.fatal = '';
    this.warnings = [];
  }

  log(msg) {
    const line = `${new Date().toLocaleTimeString()} ${msg}`;
    this.logs.push({ seq: ++this.logSeq, line });
    if (this.logs.length > 500) this.logs.shift();
    console.log(line);
  }

  async start(overrides = {}) {
    if (this.running) throw new Error('A test is already running');
    this.reset();
    const cfg = loadConfig();
    if (overrides.sessions) cfg.run.sessions = Number(overrides.sessions);
    const accounts = loadAccounts(cfg);
    this.cfg = cfg;
    this.running = true;
    this.startedAt = Date.now();
    this.baselineRamGB = sysmon.sample().ramUsedGB;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    this.runDir = path.join(ROOT, 'results', `run-${stamp}`);
    fs.mkdirSync(path.join(this.runDir, 'screenshots'), { recursive: true });

    const ctx = { log: m => this.log(m), runDir: this.runDir };
    this.sessions = accounts.map((a, i) => new Session(i + 1, a, cfg, ctx));
    this.log(`Starting ${this.sessions.length} sessions | browser=${cfg.browser.channel} headless=${!!cfg.browser.headless} | OTP=${cfg.login.otp && cfg.login.otp.enabled ? cfg.login.otp.mode : 'off'}`);
    this.reportTimer = setInterval(() => this.writeReport(), 30000);
    this.launchAll().catch(e => {
      if (this.stopRequested) return;
      this.fatal = String(e.message || e).split('\n')[0];
      if (/Executable doesn't exist|is not found at|distribution .* is not found/i.test(this.fatal)) {
        this.fatal += ' -> Browser not installed. Run: npx playwright install chrome  (or: npx playwright install chromium)';
      }
      this.log(`FATAL: ${this.fatal}`);
      this.stop();
    });
  }

  async getBrowser(no) {
    if (this.browsers[no]) return this.browsers[no];
    const b = this.cfg.browser;
    const args = [...CHROME_ARGS, `--window-size=${b.windowWidth || 640},${(b.windowHeight || 360) + 90}`];
    if (b.muted !== false) args.push('--mute-audio');
    if (process.platform === 'linux' && process.getuid && process.getuid() === 0) args.push('--no-sandbox');
    const opts = {
      headless: !!b.headless,
      args,
      // Playwright disables component updates by default; Widevine (DRM) needs them.
      ignoreDefaultArgs: ['--disable-component-update', '--mute-audio'],
    };
    if (b.channel && b.channel !== 'chromium') opts.channel = b.channel;
    if (b.executablePath) opts.executablePath = b.executablePath;
    this.log(`Launching browser #${no + 1} (${b.channel || 'chromium'})`);
    const promise = chromium.launch(opts);
    this.browsers[no] = promise;
    const browser = await promise;
    if (this.stopRequested) { await browser.close().catch(() => {}); throw new Error('Stopped'); }
    if (no === 0 && b.drmCheck !== false) await this.checkDrm(browser);
    browser.on('disconnected', () => { if (this.running && !this.stopping && !this.closingBrowsers) this.log(`Browser #${no + 1} closed unexpectedly`); });
    return browser;
  }

  // Checks once that this browser can play Widevine DRM, on the site's own origin.
  async checkDrm(browser) {
    let ctx;
    try {
      ctx = await browser.newContext();
      const page = await ctx.newPage();
      await page.goto(this.cfg.login.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      const r = await page.evaluate(async () => {
        if (!window.isSecureContext) return 'insecure';
        try {
          await navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{
            initDataTypes: ['cenc'],
            videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }],
          }]);
          return 'ok';
        } catch (e) { return 'missing'; }
      });
      if (r === 'ok') this.log('DRM check: Widevine is available in this browser');
      else if (r === 'insecure') this.warn('DRM check skipped: login page is not https, so DRM cannot work there');
      else this.warn('DRM check FAILED: this browser has no Widevine, so DRM movies will not play. Use real Google Chrome (browser.channel "chrome", run "npx playwright install chrome") or Microsoft Edge ("msedge"). "Chrome for Testing" and bundled Chromium have no Widevine.');
    } catch (e) {
      this.warn(`DRM check could not run: ${String(e.message || e).split('\n')[0]}`);
    } finally {
      if (ctx) await ctx.close().catch(() => {});
    }
  }

  warn(msg) {
    this.warnings.push(msg);
    this.log(`WARNING: ${msg}`);
  }

  async launchAll() {
    const per = Math.max(1, this.cfg.run.sessionsPerBrowser || 10);
    const gap = this.cfg.run.launchIntervalMs ?? 3000;
    const runs = [];
    for (let i = 0; i < this.sessions.length; i++) {
      if (this.stopRequested) break;
      const no = Math.floor(i / per);
      const browser = await this.getBrowser(no);
      if (this.stopRequested) break;
      runs.push(this.sessions[i].run(browser, no + 1));
      if (i < this.sessions.length - 1) await sleep(gap);
    }
    await Promise.allSettled(runs);
    if (!this.stopRequested) {
      this.log('All sessions have ended');
      await this.finish();
    }
  }

  async stop() {
    if (!this.running || this.stopping) return;
    this.stopping = true;
    this.stopRequested = true;
    this.log('Stopping all sessions...');
    cancelAllManual();
    await Promise.allSettled(this.sessions.map(s => s.stop()));
    await this.finish();
  }

  async finish() {
    clearInterval(this.reportTimer);
    this.closingBrowsers = true;
    const browsers = this.browsers;
    this.browsers = [];
    await Promise.allSettled(browsers.map(async p => { const b = await p; await b.close(); }));
    this.finishedAt = Date.now();
    this.writeReport();
    this.running = false;
    this.stopping = false;
    this.log(`Test ended. Report: ${path.relative(ROOT, this.runDir)}${path.sep}report.csv`);
  }

  writeReport() {
    if (!this.runDir) return;
    const cols = ['id', 'email', 'movieUrl', 'status', 'message', 'browserNo', 'watched', 'duration', 'loginMs', 'startupMs',
      'bufferEvents', 'pauseResumes', 'recoveries', 'droppedFrames', 'resolution', 'drm', 'downloadedMB', 'lastError', 'screenshot'];
    const esc = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [cols.join(',')];
    for (const s of this.sessions) {
      const st = s.state;
      lines.push([st.id, st.email, st.movieUrl, st.status, st.message, st.browserNo, fmt(st.currentTime), fmt(st.duration),
        st.loginMs, st.startupMs, st.bufferEvents, st.pauseResumes, st.recoveries, st.droppedFrames, st.resolution,
        st.drm ? 'yes' : 'no', (st.bytes / 1048576).toFixed(1), st.lastError, st.screenshot].map(esc).join(','));
    }
    try { fs.writeFileSync(path.join(this.runDir, 'report.csv'), lines.join('\n')); } catch (e) { /* ignore */ }
  }

  snapshot() {
    const sys = sysmon.sample();
    const sessions = this.sessions.map(s => s.state);
    const totalBytes = sessions.reduce((a, s) => a + s.bytes, 0);
    const now = Date.now();
    const dt = (now - this.prevBytesAt) / 1000;
    if (dt >= 1) {
      this.mbps = Math.max(0, ((totalBytes - this.prevBytes) * 8) / 1e6 / dt);
      this.prevBytes = totalBytes; this.prevBytesAt = now;
    }
    const count = st => sessions.filter(s => s.status === st).length;
    const active = sessions.filter(s => !['queued', 'finished', 'error', 'stopped'].includes(s.status)).length;
    const cfg = this.cfg || safeConfig();
    return {
      running: this.running,
      stopping: this.stopping,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
      fatal: this.fatal,
      warnings: this.warnings,
      runDir: this.runDir ? path.relative(ROOT, this.runDir) : '',
      setup: cfg ? {
        browser: cfg.browser.channel, headless: !!cfg.browser.headless,
        otpMode: cfg.login.otp && cfg.login.otp.enabled ? cfg.login.otp.mode : 'off',
        sessionsPerBrowser: cfg.run.sessionsPerBrowser, launchIntervalMs: cfg.run.launchIntervalMs,
        maxWatchMinutes: cfg.run.maxWatchMinutes, movies: [...new Set(sessions.map(s => s.movieUrl))].length || (cfg.movies || []).length,
        loginUrl: cfg.login.url,
      } : null,
      system: {
        ...sys,
        browsers: this.browsers.length,
        nodeRamMB: Math.round(process.memoryUsage().rss / 1048576),
        ramPerSessionMB: active && this.baselineRamGB != null
          ? Math.max(0, Math.round(((sys.ramUsedGB - this.baselineRamGB) * 1024) / active)) : null,
        mbps: +this.mbps.toFixed(1),
        totalDownloadedGB: +(totalBytes / 1073741824).toFixed(2),
      },
      totals: {
        sessions: sessions.length,
        active,
        playing: count('playing'),
        buffering: count('buffering') + count('resuming'),
        recovering: count('recovering'),
        loggingIn: count('logging_in') + count('launching') + count('waiting_otp') + count('opening_movie'),
        waitingOtp: count('waiting_otp'),
        finished: count('finished'),
        error: count('error'),
        queued: count('queued'),
        stopped: count('stopped'),
      },
      sessions,
      logs: this.logs.slice(-150),
    };
  }
}

function safeConfig() {
  try { return loadConfig(); } catch (e) { return null; }
}

module.exports = { Runner };
