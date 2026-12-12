'use strict';
// Manual Mode (v1.1): the user opens windows with the + button, logs in and
// browses by hand. The tool only watches each window: once a video has been
// played it is never left paused, the window closes when the movie ends, and
// page / network / player errors are collected for the dashboard and report.
const fs = require('fs');
const path = require('path');
const { launchBrowser, withLiteArgs, NET_BUFFER } = require('./browser');
const { liteSettings, applyCap, maybeRaise, freeRamMB, RamEstimator } = require('./lite');
const { DATA, loadConfig } = require('./config');
const { KEEP_VISIBLE_SCRIPT, fmt } = require('./session');
const { waf } = require('./waf');

const ARGS = [
  '--autoplay-policy=no-user-gesture-required',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,GlobalMediaControls',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-dev-shm-usage',
];

// Runs in every frame. Finds the main video (the longest one), and once the
// user has played it ("armed"), presses play again whenever it pauses.
function guardVideo([autoResume, muted]) {
  const vids = Array.from(document.querySelectorAll('video'));
  if (!vids.length) return null;
  let v = vids[0];
  for (const x of vids) if ((isFinite(x.duration) ? x.duration : 0) > (isFinite(v.duration) ? v.duration : 0)) v = x;
  if (!v.__ottm) {
    v.__ottm = { armed: false, waiting: 0, resumes: 0, endedSeen: false };
    v.addEventListener('waiting', () => v.__ottm.waiting++);
    v.addEventListener('playing', () => { v.__ottm.armed = true; });
    v.addEventListener('ended', () => { v.__ottm.endedSeen = true; });
    if (!v.paused && v.currentTime > 0) v.__ottm.armed = true;
  }
  const m = v.__ottm;
  if (muted && !v.muted) v.muted = true;
  let resumed = false;
  if (autoResume && m.armed && v.paused && !v.ended) {
    const p = v.play();
    if (p && p.catch) p.catch(() => {});
    m.resumes++;
    resumed = true;
  }
  return {
    t: v.currentTime,
    d: isFinite(v.duration) ? v.duration : 0,
    paused: v.paused,
    ended: v.ended || m.endedSeen,
    armed: m.armed,
    waiting: m.waiting,
    resumes: m.resumes,
    resumed,
    width: v.videoWidth,
    height: v.videoHeight,
    drm: !!v.mediaKeys,
    mediaError: v.error ? `code ${v.error.code} ${v.error.message || ''}`.trim() : null,
  };
}

class ManualRunner {
  constructor(log) {
    this.log = log;
    this.windows = [];
    this.browsers = [];
    this.nextId = 1;
    this.timer = null;
    this.reportDir = null;
    this.ram = new RamEstimator();
  }

  settings() {
    const cfg = loadConfig();
    const m = cfg.manual || {};
    const out = {
      cfg,
      defaultUrl: m.defaultUrl || (cfg.login && cfg.login.url) || '',
      autoResume: m.autoResume !== false,
      closeOnEnd: m.closeOnEnd !== false,
      minDurationToCloseSec: m.minDurationToCloseSec ?? 50,
      muteAudio: m.muteAudio !== false,
      windowWidth: m.windowWidth || 1000,
      windowHeight: m.windowHeight || 650,
      windowsPerBrowser: m.windowsPerBrowser || (cfg.run && cfg.run.sessionsPerBrowser) || 10,
      checkIntervalSec: m.checkIntervalSec || 2,
      lite: liteSettings(cfg),
    };
    // v2.2 Lite: check windows a little less often (less work per window).
    if (out.lite.enabled) out.checkIntervalSec = Math.max(3, out.checkIntervalSec);
    return out;
  }

  async getBrowser(index, s) {
    const no = Math.floor(index / s.windowsPerBrowser);
    const existing = this.browsers[no];
    if (existing) {
      const b = await existing;
      if (b.isConnected()) return b;
    }
    const b = s.cfg.browser || {};
    const args = withLiteArgs([...ARGS, `--window-size=${s.windowWidth},${s.windowHeight}`], s.lite);
    if (s.muteAudio) args.push('--mute-audio');
    if (process.platform === 'linux' && process.getuid && process.getuid() === 0) args.push('--no-sandbox');
    const opts = {
      headless: false, // manual mode always needs visible windows
      args,
      ignoreDefaultArgs: ['--disable-component-update', '--mute-audio'],
    };
    if (b.channel && b.channel !== 'chromium') opts.channel = b.channel;
    if (b.executablePath) opts.executablePath = b.executablePath;
    this.log(`[manual] launching browser #${no + 1} (${b.channel || 'chromium'}${s.lite.enabled ? ', Lite mode' : ''})`);
    const p = launchBrowser(opts, this.log);
    this.browsers[no] = p;
    try { return await p; } catch (e) { this.browsers[no] = null; throw e; }
  }

  async addWindow(url) {
    const s = this.settings();
    url = String(url || s.defaultUrl || '').trim();
    if (!/^https?:\/\//i.test(url)) throw new Error('Enter a full link starting with http:// or https://');
    if (!this.reportDir) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      this.reportDir = path.join(DATA, 'results', `manual-${stamp}`);
      fs.mkdirSync(this.reportDir, { recursive: true });
    }
    // RAM guard: a new window on a PC that is out of memory makes every window hang.
    const free = freeRamMB();
    if (s.lite.minFreeRamMB && free < s.lite.minFreeRamMB) {
      throw new Error(`Not enough free RAM: ${free} MB free, at least ${s.lite.minFreeRamMB} MB is needed for a new window. Close a window or another program first (limit: Settings → Lite mode → minFreeRamMB).`);
    }
    if (!this.windows.some(x => !['finished', 'closed'].includes(x.status))) { this.ram.reset(); this.ram.markStart(); }
    const id = this.nextId++;
    const w = {
      id, label: '', startUrl: url, url, title: '', status: 'opening', message: '',
      openedAt: Date.now(), closedAt: null,
      currentTime: 0, duration: 0, resolution: '', drm: false,
      bufferEvents: 0, autoResumes: 0, everPlayed: false,
      bytes: 0, errors: [], errorCount: 0, drmSupport: '',
      wafHits: 0, wafLast: '', wafLastAt: null,
      kbps: 0, shrunk: false,
    };
    this.windows.push(w);
    let browser;
    try { browser = await this.getBrowser(id - 1, s); } catch (e) {
      w.status = 'closed'; w.message = `could not open: ${String(e.message || e).split('\n')[0]}`; w.closedAt = Date.now();
      throw e;
    }
    const context = await browser.newContext({ viewport: null, ignoreHTTPSErrors: true });
    await context.addInitScript(KEEP_VISIBLE_SCRIPT);
    const page = await context.newPage();
    Object.defineProperty(w, '_ctx', { value: { context, page, s }, enumerable: false, writable: true });
    Object.defineProperty(w, '_ctxLiteApprox', { value: s.lite.enabled && !s.lite.exactByteCount, enumerable: false });
    this.attachListeners(w, page, context);
    await this.placeWindow(page, id, s);
    this.log(`[manual] window #${id} opened: ${url}`);
    page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
      .then(() => this.checkDrm(w))
      .catch(e => this.addError(w, 'page', `Could not open link: ${String(e.message).split('\n')[0]}`));
    w.status = 'open';
    this.startTimer();
    return w;
  }

  // Cascade the windows so they do not all sit exactly on top of each other.
  async placeWindow(page, id, s) {
    try {
      const cdp = await page.context().newCDPSession(page);
      const { windowId } = await cdp.send('Browser.getWindowForTarget');
      const w = this.windows.find(x => x.id === id);
      if (w) Object.defineProperty(w, '_lite', { value: { cdp, windowId, kbps: 0, buf: [] }, enumerable: false, writable: true });
      const step = 40, slot = (id - 1) % 12;
      await cdp.send('Browser.setWindowBounds', {
        windowId,
        bounds: { left: 20 + slot * step, top: 20 + slot * step, width: s.windowWidth, height: s.windowHeight, windowState: 'normal' },
      });
      // Count downloaded bytes for this window. v2.2 Lite: the exact DevTools count
      // sends an event for every piece of video to the tool, so by default the
      // size of each response is added instead (see attachListeners).
      if (s.lite.enabled && !s.lite.exactByteCount) {
        if (w && s.lite.maxVideoKbps > 0) {
          await applyCap(cdp, s.lite.maxVideoKbps);
          w._lite.kbps = w.kbps = s.lite.maxVideoKbps;
        }
        return;
      }
      const seen = new Map();
      cdp.on('Network.dataReceived', e => {
        w_bytes(this, id, e.encodedDataLength || 0);
        seen.set(e.requestId, (seen.get(e.requestId) || 0) + (e.encodedDataLength || 0));
      });
      cdp.on('Network.loadingFinished', e => {
        const got = seen.get(e.requestId) || 0;
        if (e.encodedDataLength > got) w_bytes(this, id, e.encodedDataLength - got);
        seen.delete(e.requestId);
      });
      await cdp.send('Network.enable', NET_BUFFER);
      if (w && s.lite.enabled && s.lite.maxVideoKbps > 0) {
        await applyCap(cdp, s.lite.maxVideoKbps);
        w._lite.kbps = w.kbps = s.lite.maxVideoKbps;
      }
    } catch (e) { /* not fatal */ }
  }

  attachListeners(w, page, context) {
    waf.attach(context, w, `manual #${w.id}${w.label ? ' ' + w.label : ''}`);
    page.on('pageerror', e => this.addError(w, 'js', String(e.message || e).split('\n')[0]));
    page.on('console', m => { if (m.type() === 'error') this.addError(w, 'console', m.text()); });
    const approxBytes = w._ctxLiteApprox;
    page.on('response', r => {
      if (approxBytes) w.bytes += Number(r.headers()['content-length']) || 0;
      const st = r.status();
      if (st >= 400) this.addError(w, 'http', `${st} ${r.request().method()} ${shortUrl(r.url())}`);
    });
    page.on('requestfailed', r => {
      const f = r.failure();
      const why = f ? f.errorText : 'failed';
      if (why === 'net::ERR_ABORTED') return; // normal when navigating away or seeking
      this.addError(w, 'network', `${why} ${shortUrl(r.url())}`);
    });
    page.on('framenavigated', f => {
      if (f === page.mainFrame()) { w.url = f.url(); }
    });
    page.on('crash', () => this.addError(w, 'crash', 'Tab crashed'));
    // When the user closes the window by hand.
    page.on('close', () => {
      if (!['finished', 'closed'].includes(w.status)) {
        w.status = 'closed'; w.message = 'closed by user'; w.closedAt = Date.now();
        this.log(`[manual] window #${w.id} closed by user`);
      }
      context.close().catch(() => {});
    });
  }

  addError(w, type, text) {
    w.errorCount++;
    w.errors.push({ at: Date.now(), type, text: String(text).slice(0, 300) });
    if (w.errors.length > 50) w.errors.shift();
  }

  async checkDrm(w) {
    if (w.drmSupport || !w._ctx) return;
    try {
      w.drmSupport = await w._ctx.page.evaluate(async () => {
        if (!window.isSecureContext) return 'not https';
        try {
          await navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{ initDataTypes: ['cenc'], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }] }]);
          return 'Widevine OK';
        } catch (e) { return 'NO Widevine'; }
      });
    } catch (e) { /* page navigated */ }
  }

  startTimer() {
    if (this.timer) return;
    const tick = async () => {
      await Promise.allSettled(this.windows.map(w => this.check(w)));
      this.writeReport();
      this.timer = setTimeout(tick, this.settings().checkIntervalSec * 1000);
    };
    this.timer = setTimeout(tick, 1000);
  }

  async check(w) {
    if (!w._ctx || ['finished', 'closed'].includes(w.status) || w._busy) return;
    w._busy = true;
    try {
      const { page, s } = w._ctx;
      if (page.isClosed()) return;
      w.title = await page.title().catch(() => w.title);
      let st = null;
      // Look in the frame that had the video last time first, then in all frames.
      const frames = page.frames();
      if (w._vframe && frames.includes(w._vframe)) frames.unshift(w._vframe);
      for (const f of frames) {
        try { st = await f.evaluate(guardVideo, [s.autoResume, false]); } catch (e) { st = null; }
        if (st) { Object.defineProperty(w, '_vframe', { value: f, enumerable: false, writable: true, configurable: true }); break; }
      }
      if (!st) {
        w.status = waf.isBlocked(w) ? 'waf_blocked' : (w.everPlayed ? 'browsing' : 'open');
        w.message = waf.isBlocked(w) ? w.wafLast : '';
        return;
      }
      w.currentTime = st.t; w.duration = st.d;
      w.resolution = st.width ? `${st.width}x${st.height}` : w.resolution;
      w.drm = w.drm || st.drm;
      if (st.mediaError && w._lastMediaError !== st.mediaError) {
        w._lastMediaError = st.mediaError;
        this.addError(w, 'player', st.mediaError);
      }
      if (st.armed) w.everPlayed = true;
      if (st.resumed) {
        w.autoResumes++;
        this.log(`[manual] window #${w.id}: video was paused at ${fmt(st.t)}, playing again`);
      }
      w.bufferEvents = Math.max(w.bufferEvents, st.waiting);

      if (st.ended && st.d >= s.minDurationToCloseSec) {
        w.status = 'finished';
        w.message = `movie finished (${fmt(st.d)})`;
        w.closedAt = Date.now();
        this.log(`[manual] window #${w.id}: movie finished${s.closeOnEnd ? ', closing window' : ''}`);
        if (s.closeOnEnd) await w._ctx.context.close().catch(() => {});
        return;
      }
      if (!st.armed) { w.status = 'open'; w.message = 'video found, press Play'; return; }
      w.status = st.paused ? 'resuming' : (w._lastT != null && st.t <= w._lastT + 0.2 ? 'buffering' : 'playing');
      w.message = '';
      if (s.lite.enabled && s.lite.shrinkWindowAfterPlay && !w.shrunk && !w._noShrink && w.status === 'playing') await this.shrink(w, s);
      const raised = await maybeRaise(w._lite, w.status === 'buffering', s.lite);
      if (raised != null) {
        w.kbps = raised;
        this.log(`[manual] window #${w.id}: kept buffering, speed cap raised to ${raised ? raised + ' kbps' : 'no limit'}`);
      }
      if (w.status !== 'playing' && waf.isBlocked(w)) { w.status = 'waf_blocked'; w.message = w.wafLast; }
      w._lastT = st.t;
    } finally {
      w._busy = false;
    }
  }

  // Lite mode: once the movie plays, make the window small and tile it, so many fit on screen.
  async shrink(w, s) {
    w.shrunk = true;
    if (!w._lite) return;
    const { cdp, windowId } = w._lite;
    const sw = s.lite.smallWindowWidth, sh = s.lite.smallWindowHeight;
    const cols = 4, slot = (w.id - 1) % 12;
    try {
      await cdp.send('Browser.setWindowBounds', {
        windowId,
        bounds: { left: 10 + (slot % cols) * (sw + 10), top: 10 + Math.floor(slot / cols) * (sh + 10), width: sw, height: sh, windowState: 'normal' },
      });
    } catch (e) { /* window gone */ }
  }

  async focus(id) {
    const w = this.windows.find(x => x.id === id);
    if (!w || !w._ctx || w._ctx.page.isClosed()) return false;
    if (w.shrunk && w._lite) {
      // "Show" brings a shrunk window back to its normal size.
      const s = w._ctx.s;
      await w._lite.cdp.send('Browser.setWindowBounds', { windowId: w._lite.windowId, bounds: { width: s.windowWidth, height: s.windowHeight } }).catch(() => {});
      w.shrunk = false; w._noShrink = true;
    }
    await w._ctx.page.bringToFront();
    return true;
  }

  async close(id) {
    const w = this.windows.find(x => x.id === id);
    if (!w || !w._ctx) return false;
    if (!['finished', 'closed'].includes(w.status)) {
      w.status = 'closed'; w.message = 'closed from dashboard'; w.closedAt = Date.now();
    }
    await w._ctx.context.close().catch(() => {});
    return true;
  }

  setLabel(id, label) {
    const w = this.windows.find(x => x.id === id);
    if (w) w.label = String(label || '').slice(0, 80);
    return !!w;
  }

  async closeAll() {
    for (const w of this.windows) {
      if (!['finished', 'closed'].includes(w.status)) {
        w.status = 'closed'; w.message = 'closed from dashboard'; w.closedAt = Date.now();
      }
    }
    const bs = this.browsers; this.browsers = [];
    await Promise.allSettled(bs.filter(Boolean).map(async p => (await p).close()));
    clearTimeout(this.timer); this.timer = null;
    this.writeReport();
    this.log('[manual] all windows closed');
  }

  clearList() {
    if (this.windows.some(w => !['finished', 'closed'].includes(w.status))) return false;
    this.windows = []; this.nextId = 1; this.reportDir = null; this.ram.reset();
    return true;
  }

  writeReport() {
    if (!this.reportDir || !this.windows.length) return;
    const esc = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const cols = ['id', 'label', 'startUrl', 'lastUrl', 'status', 'watched', 'duration', 'resolution', 'drm',
      'bufferEvents', 'autoResumes', 'downloadedMB', 'wafHits', 'wafLast', 'errorCount', 'lastErrors', 'openedAt', 'closedAt'];
    const lines = [cols.join(',')];
    for (const w of this.windows) {
      lines.push([w.id, w.label, w.startUrl, w.url, w.status, fmt(w.currentTime), fmt(w.duration), w.resolution,
        w.drm ? 'yes' : 'no', w.bufferEvents, w.autoResumes, (w.bytes / 1048576).toFixed(1), w.wafHits, w.wafLast, w.errorCount,
        w.errors.slice(-5).map(e => `[${e.type}] ${e.text}`).join(' | '),
        new Date(w.openedAt).toLocaleString(), w.closedAt ? new Date(w.closedAt).toLocaleString() : ''].map(esc).join(','));
    }
    try { fs.writeFileSync(path.join(this.reportDir, 'manual-report.csv'), lines.join('\n')); } catch (e) { /* ignore */ }
  }

  snapshot() {
    let s;
    try { s = this.settings(); } catch (e) { s = {}; }
    const list = this.windows.map(w => ({ ...w, errors: w.errors.slice(-15), wafBlocked: waf.isBlocked(w) }));
    const by = st => list.filter(w => w.status === st).length;
    const openCount = list.filter(w => !['finished', 'closed'].includes(w.status)).length;
    const lite = s.lite || liteSettings({});
    return {
      defaultUrl: s.defaultUrl || '',
      autoResume: s.autoResume, closeOnEnd: s.closeOnEnd,
      reportDir: this.reportDir ? path.relative(DATA, this.reportDir) : '',
      totals: {
        windows: list.length,
        open: list.filter(w => !['finished', 'closed'].includes(w.status)).length,
        playing: by('playing'), buffering: by('buffering') + by('resuming'),
        finished: by('finished'), closed: by('closed'),
        errors: list.reduce((a, w) => a + w.errorCount, 0),
        wafBlocked: list.filter(w => w.wafBlocked).length,
      },
      windows: list,
      lite: { enabled: lite.enabled, maxVideoKbps: lite.maxVideoKbps, minFreeRamMB: lite.minFreeRamMB, ...this.ram.estimate(openCount, lite.minFreeRamMB) },
    };
  }
}

function w_bytes(runner, id, n) {
  const w = runner.windows.find(x => x.id === id);
  if (w) w.bytes += n;
}

function shortUrl(u) {
  try { const x = new URL(u); return (x.host + x.pathname).slice(0, 120); } catch (e) { return String(u).slice(0, 120); }
}

module.exports = { ManualRunner };
