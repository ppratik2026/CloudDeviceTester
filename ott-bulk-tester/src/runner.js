'use strict';
const fs = require('fs');
const path = require('path');
const { launchBrowser, withLiteArgs } = require('./browser');
const { liteSettings, freeRamMB } = require('./lite');
const { DATA, loadConfig, loadAccounts } = require('./config');
const { Session, fmt } = require('./session');
const { cancelAllManual, sleep } = require('./otp');
const sysmon = require('./sysmon');
const { waf } = require('./waf');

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
    this.finder = null;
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
    this.runDir = path.join(DATA, 'results', `run-${stamp}`);
    fs.mkdirSync(path.join(this.runDir, 'screenshots'), { recursive: true });

    const ctx = { log: m => this.log(m), runDir: this.runDir };
    this.sessions = accounts.map((a, i) => new Session(i + 1, a, cfg, ctx));
    this.log(`Starting ${this.sessions.length} sessions | browser=${cfg.browser.channel} headless=${!!cfg.browser.headless} | OTP=${cfg.login.otp && cfg.login.otp.enabled ? cfg.login.otp.mode : 'off'}`);
    this.reportTimer = setInterval(() => this.writeReport(), 30000);
    if (overrides.finder) this.setupFinder(cfg, overrides);
    const launcher = this.finder ? this.launchFinder() : this.launchAll();
    launcher.catch(e => {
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
    const lite = liteSettings(this.cfg).enabled;
    const args = withLiteArgs([...CHROME_ARGS, `--window-size=${b.windowWidth || 640},${(b.windowHeight || 360) + 90}`], liteSettings(this.cfg));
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
    this.log(`Launching browser #${no + 1} (${b.channel || 'chromium'}${lite ? ', Lite mode' : ''})`);
    const promise = launchBrowser(opts, m => this.log(m));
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
      await this.waitForRam(i);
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

  // v2.1 RAM guard: when the PC is nearly out of memory, wait before the next tab
  // (a tab opened then would make every tab hang). Tabs that end free RAM again.
  async waitForRam(i) {
    const min = liteSettings(this.cfg).minFreeRamMB;
    if (!min || i === 0) return;
    let told = false;
    while (!this.stopRequested && freeRamMB() < min) {
      if (!told) { this.log(`RAM almost full (${freeRamMB()} MB free): waiting before tab #${i + 1}. ${i} tabs are running.`); told = true; }
      this.ramWaiting = true;
      await sleep(5000);
    }
    this.ramWaiting = false;
    if (told && !this.stopRequested) this.log(`RAM free again (${freeRamMB()} MB), opening tab #${i + 1}`);
  }

  // ---- v1.2 Safe Limit Finder ----
  // Adds tabs in steps and watches each step for WAF blocks and machine limits.
  setupFinder(cfg, o) {
    const f = cfg.finder || {};
    const n = v => (v != null && v !== '' && !isNaN(Number(v)) ? Number(v) : null);
    this.finder = {
      step: Math.max(1, n(o.step) ?? f.step ?? 5),
      stepWaitSec: Math.max(10, n(o.stepWaitSec) ?? f.stepWaitSec ?? 300),
      stopCpuPercent: f.stopCpuPercent ?? 90,
      stopRamPercent: f.stopRamPercent ?? 90,
      stopAllWhenDone: f.stopAllWhenDone !== false,
      maxTabs: this.sessions.length,
      stepNo: 0, tabs: 0, phase: 'starting', stepStartedAt: null,
      history: [], done: false, outcome: '', safeTabs: null, result: '',
    };
    this.log(`[finder] Safe limit finder: +${this.finder.step} tabs per step, ${this.finder.stepWaitSec}s per step, up to ${this.finder.maxTabs} tabs (accounts in CSV)`);
  }

  async launchFinder() {
    const f = this.finder;
    const per = Math.max(1, this.cfg.run.sessionsPerBrowser || 10);
    const gap = this.cfg.run.launchIntervalMs ?? 3000;
    const runs = [];
    let launched = 0;
    let outcome = '';
    while (launched < this.sessions.length && !this.stopRequested && !outcome) {
      const hitsBefore = waf.totalHits;
      const target = Math.min(launched + f.step, this.sessions.length);
      f.stepNo++; f.phase = 'adding tabs';
      this.log(`[finder] step ${f.stepNo}: going up to ${target} tabs`);
      for (; launched < target && !this.stopRequested; launched++) {
        const no = Math.floor(launched / per);
        const browser = await this.getBrowser(no);
        if (this.stopRequested) break;
        runs.push(this.sessions[launched].run(browser, no + 1));
        f.tabs = launched + 1;
        if (waf.totalHits > hitsBefore) { outcome = 'waf'; break; }
        await sleep(gap);
      }
      if (this.stopRequested) break;
      f.phase = 'watching'; f.stepStartedAt = Date.now();
      let hotCpu = 0, peakCpu = 0, peakRam = 0, peakRpm = 0;
      while (!outcome && !this.stopRequested && Date.now() - f.stepStartedAt < f.stepWaitSec * 1000) {
        await sleep(3000);
        const sys = sysmon.sample();
        peakCpu = Math.max(peakCpu, sys.cpuPercent); peakRam = Math.max(peakRam, sys.ramPercent);
        peakRpm = Math.max(peakRpm, waf.requestsPerMinute());
        if (waf.totalHits > hitsBefore) outcome = 'waf';
        else if (sys.ramPercent >= f.stopRamPercent) outcome = 'machine';
        else if (sys.cpuPercent >= f.stopCpuPercent) { if (++hotCpu >= 5) outcome = 'machine'; }
        else hotCpu = 0;
      }
      const sys = sysmon.sample();
      f.history.push({
        step: f.stepNo, tabs: f.tabs,
        playing: this.sessions.filter(x => x.state.status === 'playing').length,
        requestsPerMinute: Math.max(peakRpm, waf.requestsPerMinute()),
        wafHits: waf.totalHits - hitsBefore,
        cpuPercent: Math.max(peakCpu, sys.cpuPercent), ramPercent: Math.max(peakRam, sys.ramPercent),
        result: outcome === 'waf' ? 'WAF BLOCKED' : outcome === 'machine' ? 'MACHINE LIMIT' : 'OK',
      });
      this.log(`[finder] step ${f.stepNo} (${f.tabs} tabs): ${f.history[f.history.length - 1].result}, ~${f.history[f.history.length - 1].requestsPerMinute} requests/min`);
    }
    if (!this.stopRequested) this.finishFinder(outcome);
    if (f.stopAllWhenDone && !this.stopRequested) {
      await this.stop();
      return;
    }
    await Promise.allSettled(runs);
    if (!this.stopRequested) {
      this.log('All sessions have ended');
      await this.finish();
    }
  }

  finishFinder(outcome) {
    const f = this.finder;
    const okSteps = f.history.filter(h => h.result === 'OK');
    const lastOk = okSteps[okSteps.length - 1];
    f.done = true; f.phase = 'done'; f.outcome = outcome || 'none';
    f.safeTabs = outcome ? (lastOk ? lastOk.tabs : 0) : f.tabs;
    const rpm = lastOk ? lastOk.requestsPerMinute : null;
    if (outcome === 'waf') {
      f.result = lastOk
        ? `WAF started blocking at about ${f.tabs} tabs. Safe limit on this internet connection: about ${lastOk.tabs} tabs (~${rpm} requests/min from this IP).`
        : `WAF blocked already in the first step (${f.tabs} tabs). Try a smaller step, or ask your team to whitelist this IP.`;
    } else if (outcome === 'machine') {
      f.result = `This computer reached its own limit (CPU/RAM) at ${f.tabs} tabs, before any WAF block. Safe on this computer: about ${f.safeTabs} tabs.`;
    } else {
      f.result = `No WAF block up to ${f.tabs} tabs (every account in accounts.csv was used). Add more accounts to test further.`;
    }
    this.log(`[finder] RESULT: ${f.result}`);
    this.writeFinderReport();
  }

  writeFinderReport() {
    if (!this.runDir || !this.finder) return;
    const f = this.finder;
    const lines = ['step,tabs,playing,requestsPerMinute,wafHits,cpuPercent,ramPercent,result'];
    for (const h of f.history) lines.push([h.step, h.tabs, h.playing, h.requestsPerMinute, h.wafHits, h.cpuPercent, h.ramPercent, h.result].join(','));
    lines.push('', `"RESULT: ${String(f.result).replace(/"/g, '""')}"`);
    try { fs.writeFileSync(path.join(this.runDir, 'safe-limit.csv'), lines.join('\n')); } catch (e) { /* ignore */ }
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
    if (this.finder && !this.finder.done) {
      Object.assign(this.finder, { done: true, phase: 'stopped', outcome: 'stopped',
        result: `Stopped by you at ${this.finder.tabs} tabs before a result.` });
    }
    this.writeFinderReport();
    this.running = false;
    this.stopping = false;
    this.log(`Test ended. Report: ${path.relative(DATA, this.runDir)}${path.sep}report.csv`);
  }

  writeReport() {
    if (!this.runDir) return;
    const cols = ['id', 'email', 'movieUrl', 'status', 'message', 'browserNo', 'watched', 'duration', 'loginMs', 'startupMs',
      'bufferEvents', 'pauseResumes', 'recoveries', 'droppedFrames', 'resolution', 'drm', 'downloadedMB', 'wafHits', 'wafLast', 'lastError', 'screenshot'];
    const esc = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [cols.join(',')];
    for (const s of this.sessions) {
      const st = s.state;
      lines.push([st.id, st.email, st.movieUrl, st.status, st.message, st.browserNo, fmt(st.currentTime), fmt(st.duration),
        st.loginMs, st.startupMs, st.bufferEvents, st.pauseResumes, st.recoveries, st.droppedFrames, st.resolution,
        st.drm ? 'yes' : 'no', (st.bytes / 1048576).toFixed(1), st.wafHits || 0, st.wafLast || '', st.lastError, st.screenshot].map(esc).join(','));
    }
    try { fs.writeFileSync(path.join(this.runDir, 'report.csv'), lines.join('\n')); } catch (e) { /* ignore */ }
  }

  snapshot() {
    const sys = sysmon.sample();
    const sessions = this.sessions.map(s => ({ ...s.state, wafBlocked: waf.isBlocked(s.state) }));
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
      runDir: this.runDir ? path.relative(DATA, this.runDir) : '',
      setup: cfg ? {
        browser: cfg.browser.channel, headless: !!cfg.browser.headless,
        otpMode: cfg.login.otp && cfg.login.otp.enabled ? cfg.login.otp.mode : 'off',
        sessionsPerBrowser: cfg.run.sessionsPerBrowser, launchIntervalMs: cfg.run.launchIntervalMs,
        maxWatchMinutes: cfg.run.maxWatchMinutes, movies: [...new Set(sessions.map(s => s.movieUrl))].length || (cfg.movies || []).length,
        loginUrl: cfg.login.url,
        lite: liteSettings(cfg).enabled, maxVideoKbps: liteSettings(cfg).maxVideoKbps,
      } : null,
      system: {
        ...sys,
        browsers: this.browsers.length,
        nodeRamMB: Math.round(process.memoryUsage().rss / 1048576),
        ramWaiting: !!this.ramWaiting,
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
        wafBlocked: sessions.filter(s => s.wafBlocked).length,
      },
      sessions,
      finder: this.finder ? { ...this.finder, stepLeftSec: this.finder.phase === 'watching' && this.finder.stepStartedAt
        ? Math.max(0, Math.round(this.finder.stepWaitSec - (Date.now() - this.finder.stepStartedAt) / 1000)) : null } : null,
      logs: this.logs.slice(-150),
    };
  }
}

function safeConfig() {
  try { return loadConfig(); } catch (e) { return null; }
}

module.exports = { Runner };
