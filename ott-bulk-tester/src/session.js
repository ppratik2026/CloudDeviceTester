'use strict';
const path = require('path');
const { getOtp, sleep } = require('./otp');
const { waf, settings: wafSettings } = require('./waf');
const { NET_BUFFER } = require('./browser');
const { liteSettings, applyCap, maybeRaise } = require('./lite');

// Injected into every page before the site's own scripts run: the page always
// believes it is visible and focused, so players never auto-pause in background.
const KEEP_VISIBLE_SCRIPT = `
(() => {
  try {
    Object.defineProperty(Document.prototype, 'hidden', { get() { return false; }, configurable: true });
    Object.defineProperty(Document.prototype, 'visibilityState', { get() { return 'visible'; }, configurable: true });
    Object.defineProperty(Document.prototype, 'webkitHidden', { get() { return false; }, configurable: true });
    Object.defineProperty(Document.prototype, 'webkitVisibilityState', { get() { return 'visible'; }, configurable: true });
    Document.prototype.hasFocus = function () { return true; };
    const block = e => e.stopImmediatePropagation();
    for (const ev of ['visibilitychange', 'webkitvisibilitychange', 'blur', 'pagehide', 'freeze']) {
      window.addEventListener(ev, block, true);
    }
  } catch (e) {}
})();`;

// Runs inside the frame that holds the <video>. Returns its playback state.
function probeVideo([sel, muted]) {
  const v = document.querySelector(sel);
  if (!v) return null;
  if (!v.__ott) {
    v.__ott = { waiting: 0, stalled: 0, errors: 0 };
    v.addEventListener('waiting', () => v.__ott.waiting++);
    v.addEventListener('stalled', () => v.__ott.stalled++);
    v.addEventListener('error', () => v.__ott.errors++);
  }
  if (muted && !v.muted) v.muted = true;
  let bufferedAhead = 0;
  for (let i = 0; i < v.buffered.length; i++) {
    if (v.buffered.start(i) <= v.currentTime && v.buffered.end(i) >= v.currentTime) {
      bufferedAhead = v.buffered.end(i) - v.currentTime;
    }
  }
  const q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
  return {
    t: v.currentTime,
    d: isFinite(v.duration) ? v.duration : 0,
    paused: v.paused,
    ended: v.ended,
    readyState: v.readyState,
    waiting: v.__ott.waiting,
    mediaError: v.error ? `code ${v.error.code} ${v.error.message || ''}`.trim() : null,
    bufferedAhead,
    width: v.videoWidth,
    height: v.videoHeight,
    dropped: q ? q.droppedVideoFrames : 0,
    encrypted: !!v.mediaKeys,
  };
}

function playVideo([sel, muted, seekTo]) {
  const v = document.querySelector(sel);
  if (!v) return false;
  if (muted) v.muted = true;
  if (seekTo != null && seekTo > 0 && Math.abs(v.currentTime - seekTo) > 5) {
    try { v.currentTime = seekTo; } catch (e) {}
  }
  const p = v.play();
  if (p && p.catch) p.catch(() => {});
  return true;
}

class Session {
  constructor(id, account, cfg, ctx) {
    this.id = id;
    this.account = account;
    this.cfg = cfg;
    this.ctx = ctx; // { log(msg), runDir }
    this.stopped = false;
    this.context = null;
    this.page = null;
    this.state = {
      id, email: account.email, movieUrl: account.movieUrl,
      status: 'queued', message: '', browserNo: null,
      currentTime: 0, duration: 0, bufferedAhead: 0, resolution: '',
      bufferEvents: 0, pauseResumes: 0, recoveries: 0, droppedFrames: 0, drm: false,
      bytes: 0, loginMs: null, startupMs: null,
      wafHits: 0, wafLast: '', wafLastAt: null, kbps: 0,
      startedAt: null, endedAt: null, lastError: '', screenshot: '',
    };
  }

  set(status, message = '') {
    this.state.status = status;
    this.state.message = message;
  }

  log(msg) { this.ctx.log(`[#${this.id} ${this.account.email}] ${msg}`); }

  async run(browser, browserNo) {
    this.state.browserNo = browserNo;
    this.state.startedAt = Date.now();
    try {
      await this.openContext(browser);
      await this.login();
      await this.openMovie();
      await this.monitor();
    } catch (e) {
      if (this.stopped) {
        this.set('stopped');
      } else {
        this.state.lastError = shortErr(e);
        this.set('error', this.state.lastError);
        this.log(`ERROR: ${this.state.lastError}`);
        await this.screenshot('error');
      }
    } finally {
      this.state.endedAt = Date.now();
      await this.close();
    }
  }

  async openContext(browser) {
    this.set('launching', 'opening isolated browser session');
    const b = this.cfg.browser || {};
    this.context = await browser.newContext({
      viewport: { width: b.windowWidth || 640, height: b.windowHeight || 360 },
      ignoreHTTPSErrors: true,
    });
    await this.context.addInitScript(KEEP_VISIBLE_SCRIPT);
    waf.attach(this.context, this.state, `auto #${this.id} ${this.account.email}`);
    if (b.blockImages || (liteSettings(this.cfg).enabled && liteSettings(this.cfg).blockImagesInAuto)) {
      await this.context.route('**/*', route =>
        route.request().resourceType() === 'image' ? route.abort() : route.continue());
    }
    await this.newPage();
  }

  async newPage() {
    if (this.page) await this.page.close().catch(() => {});
    this.page = await this.context.newPage();
    this.crashed = false;
    this.page.on('crash', () => { this.crashed = true; this.log('browser tab crashed'); });
    this.page.setDefaultTimeout(((this.cfg.login && this.cfg.login.timeoutSec) || 60) * 1000);
    await this.trackBytes(this.page);
  }

  // Counts every byte the tab downloads (video segments, licences, pages), via DevTools.
  async trackBytes(page) {
    try {
      const cdp = await this.context.newCDPSession(page);
      const ls = liteSettings(this.cfg);
      if (ls.enabled && !ls.exactByteCount) {
        // v2.2 Lite: add each response's size instead of an event per piece of video.
        page.on('response', r => { this.state.bytes += Number(r.headers()['content-length']) || 0; });
        await this.applyLiteCap(cdp, ls);
        return;
      }
      const seen = new Map();
      cdp.on('Network.dataReceived', e => {
        this.state.bytes += e.encodedDataLength || 0;
        seen.set(e.requestId, (seen.get(e.requestId) || 0) + (e.encodedDataLength || 0));
      });
      cdp.on('Network.loadingFinished', e => {
        const got = seen.get(e.requestId) || 0;
        if (e.encodedDataLength > got) this.state.bytes += e.encodedDataLength - got;
        seen.delete(e.requestId);
      });
      cdp.on('Network.loadingFailed', e => seen.delete(e.requestId));
      await cdp.send('Network.enable', NET_BUFFER);
      await this.applyLiteCap(cdp, ls);
    } catch (e) { /* not a Chromium browser: no byte counting */ }
  }

  // Lite mode: cap the tab's download speed so the player picks a low quality.
  // A reloaded tab keeps the cap it had reached.
  async applyLiteCap(cdp, ls) {
    if (!ls.enabled || !(ls.maxVideoKbps > 0)) return;
    const kbps = this.lite ? this.lite.kbps : ls.maxVideoKbps;
    if (kbps > 0) await applyCap(cdp, kbps);
    this.lite = { cdp, kbps, buf: [] };
    this.state.kbps = kbps;
  }

  async login() {
    const L = this.cfg.login;
    const t0 = Date.now();
    this.set('logging_in', 'opening login page');
    await this.page.goto(L.url, { waitUntil: 'domcontentloaded' });
    await this.page.locator(L.emailSelector).first().fill(this.account.email);
    await this.page.locator(L.passwordSelector).first().fill(this.account.password);
    await this.page.locator(L.submitSelector).first().click();

    if (L.otp && L.otp.enabled) {
      this.set('logging_in', 'waiting for OTP screen');
      const otpInput = this.page.locator(L.otp.inputSelector);
      await otpInput.first().waitFor({ state: 'visible' });
      const otp = await getOtp({
        otpCfg: L.otp, account: this.account, sessionId: this.id,
        onWaitManual: () => { this.set('waiting_otp', 'enter OTP in dashboard'); this.log('waiting for manual OTP'); },
      });
      if (this.stopped) throw new Error('Stopped');
      this.set('logging_in', 'submitting OTP');
      const boxes = await otpInput.count();
      if (boxes > 1) {
        for (let i = 0; i < Math.min(boxes, otp.length); i++) await otpInput.nth(i).fill(otp[i]);
      } else {
        await otpInput.first().fill(otp);
      }
      if (L.otp.submitSelector) {
        const btn = this.page.locator(L.otp.submitSelector).first();
        if (await btn.isVisible().catch(() => false)) await btn.click();
      }
    }

    this.set('logging_in', 'waiting for login success');
    await this.waitForLoginSuccess();
    this.state.loginMs = Date.now() - t0;
    this.log(`logged in (${this.state.loginMs} ms)`);
  }

  async waitForLoginSuccess() {
    const L = this.cfg.login;
    const waits = [];
    if (L.successSelector) waits.push(this.page.locator(L.successSelector).first().waitFor({ state: 'visible' }));
    if (L.successUrlContains) waits.push(this.page.waitForURL(u => u.href.includes(L.successUrlContains)));
    if (!waits.length) { await this.page.waitForLoadState('networkidle').catch(() => {}); return; }
    try {
      await Promise.any(waits);
    } catch (e) {
      throw new Error('Login failed: success page/selector not seen (wrong password, wrong OTP, or selector changed)');
    }
  }

  async openMovie(resumeAt = null) {
    const P = this.cfg.player;
    const t0 = Date.now();
    this.set('opening_movie', 'loading movie page');
    await this.page.goto(this.account.movieUrl, { waitUntil: 'domcontentloaded' });
    await this.runPreActions();
    this.set('opening_movie', 'waiting for video player');
    const frame = await this.waitForVideoFrame(60000);
    if (!frame) throw new Error(`Video element "${P.videoSelector}" not found on movie page`);
    await frame.evaluate(playVideo, [P.videoSelector, this.muted(), resumeAt]).catch(() => {});
    // Wait for the first frames to play.
    const deadline = Date.now() + 90000;
    while (!this.stopped && Date.now() < deadline) {
      const st = await this.probe();
      if (st && st.t > (resumeAt || 0) + 0.2 && !st.paused) break;
      if (st && st.mediaError) throw new Error(`Player error: ${st.mediaError}`);
      if (st && st.paused) await frame.evaluate(playVideo, [P.videoSelector, this.muted(), null]).catch(() => {});
      await sleep(1000);
    }
    if (this.state.startupMs == null) this.state.startupMs = Date.now() - t0;
    this.set('playing');
    this.log(resumeAt ? `playback resumed at ${fmt(resumeAt)}` : `playback started (${this.state.startupMs} ms)`);
  }

  async runPreActions() {
    for (const a of (this.cfg.player.preActions || [])) {
      if (this.stopped) return;
      try {
        if (a.action === 'wait') { await sleep(a.ms || 1000); continue; }
        const loc = this.page.locator(a.selector).first();
        const timeout = a.timeoutMs || (a.optional ? 8000 : 30000);
        if (a.action === 'click') await loc.click({ timeout });
        else if (a.action === 'fill') await loc.fill(String(a.value ?? ''), { timeout });
        else if (a.action === 'press') await loc.press(a.key || 'Enter', { timeout });
      } catch (e) {
        if (!a.optional) throw new Error(`preAction ${a.action} "${a.selector}" failed: ${shortErr(e)}`);
      }
    }
  }

  muted() { return (this.cfg.browser || {}).muted !== false; }

  async findVideoFrame() {
    const sel = this.cfg.player.videoSelector;
    for (const f of this.page.frames()) {
      try { if (await f.$(sel)) return f; } catch (e) { /* frame detached */ }
    }
    return null;
  }

  async waitForVideoFrame(ms) {
    const end = Date.now() + ms;
    while (!this.stopped && Date.now() < end) {
      const f = await this.findVideoFrame();
      if (f) return f;
      await sleep(1000);
    }
    return null;
  }

  async probe() {
    const f = await this.findVideoFrame();
    if (!f) return null;
    try { return await f.evaluate(probeVideo, [this.cfg.player.videoSelector, this.muted()]); }
    catch (e) { return null; }
  }

  async monitor() {
    const P = this.cfg.player;
    const intervalMs = (P.checkIntervalSec || 10) * 1000;
    const stallMs = (P.stallThresholdSec || 40) * 1000;
    const maxWatchMs = ((this.cfg.run && this.cfg.run.maxWatchMinutes) || 0) * 60000;
    const watchStart = Date.now();
    let lastT = -1;
    let lastProgressAt = Date.now();
    let waitingBase = 0;

    while (!this.stopped) {
      await sleep(intervalMs);
      if (this.stopped) break;
      const st = await this.probe();

      if (!st) {
        this.set('recovering', 'video not found');
        if (Date.now() - lastProgressAt > stallMs) {
          waitingBase = 0;
          await this.tryRecover('video element disappeared', lastT);
          lastProgressAt = Date.now();
        }
        continue;
      }

      const s = this.state;
      s.currentTime = st.t; s.duration = st.d; s.bufferedAhead = st.bufferedAhead;
      s.resolution = st.width ? `${st.width}x${st.height}` : '';
      s.droppedFrames = st.dropped; s.drm = s.drm || st.encrypted;
      s.bufferEvents = waitingBase + st.waiting;

      if (st.ended || (st.d > 0 && st.t >= st.d - 0.5)) {
        this.set('finished', 'movie completed');
        this.log('movie finished');
        return;
      }
      if (maxWatchMs && Date.now() - watchStart >= maxWatchMs) {
        this.set('finished', `watch limit ${this.cfg.run.maxWatchMinutes} min reached`);
        this.log('watch time limit reached');
        return;
      }
      if (st.mediaError) {
        waitingBase = s.bufferEvents;
        await this.tryRecover(`player error ${st.mediaError}`, lastT);
        lastProgressAt = Date.now();
        continue;
      }

      if (st.t > lastT + 0.5) {
        lastT = st.t; lastProgressAt = Date.now();
        if (this.lite) await maybeRaise(this.lite, false, liteSettings(this.cfg));
        this.set('playing');
        continue;
      }

      if (st.paused) {
        this.set('resuming', 'player was paused, pressing play');
        s.pauseResumes++;
        const f = await this.findVideoFrame();
        if (f) await f.evaluate(playVideo, [P.videoSelector, this.muted(), null]).catch(() => {});
      } else if (waf.isBlocked(this.state)) {
        this.set('waf_blocked', `stuck at ${fmt(st.t)}, ${this.state.wafLast}`);
      } else {
        this.set('buffering', `stuck at ${fmt(st.t)}`);
        const raised = await maybeRaise(this.lite, true, liteSettings(this.cfg));
        if (raised != null) {
          this.state.kbps = raised;
          this.log(`kept buffering, speed cap raised to ${raised ? raised + ' kbps' : 'no limit'}`);
          lastProgressAt = Date.now(); // give the higher quality a fair chance before a reload
        }
      }

      if (Date.now() - lastProgressAt > stallMs) {
        waitingBase = s.bufferEvents;
        await this.tryRecover(`no progress for ${Math.round((Date.now() - lastProgressAt) / 1000)}s`, lastT);
        lastProgressAt = Date.now();
      }
    }
  }

  async tryRecover(reason, resumeAt) {
    try {
      await this.recover(reason, resumeAt);
    } catch (e) {
      if (this.stopped || this.state.recoveries > (this.cfg.player.maxRecoveries ?? 5)) throw e;
      this.log(`recovery attempt failed: ${shortErr(e)} (will retry)`);
      this.set('recovering', `retry pending: ${shortErr(e)}`);
    }
  }

  async recover(reason, resumeAt) {
    this.state.recoveries++;
    const max = this.cfg.player.maxRecoveries ?? 5;
    this.log(`recovery ${this.state.recoveries}/${max}: ${reason}`);
    this.state.lastError = reason;
    await this.screenshot(`recovery${this.state.recoveries}`);
    if (this.state.recoveries > max) throw new Error(`Gave up after ${max} recoveries. Last: ${reason}`);
    // Reloading while the WAF is blocking only sends more requests: wait first.
    const backoff = wafSettings().retryBackoffSec;
    if (backoff > 0 && waf.isBlocked(this.state)) {
      this.set('waf_blocked', `WAF is blocking (${this.state.wafLast}), waiting ${backoff}s before retry`);
      this.log(`WAF block seen, waiting ${backoff}s before reload`);
      const until = Date.now() + backoff * 1000;
      while (!this.stopped && Date.now() < until) await sleep(1000);
      if (this.stopped) throw new Error('Stopped');
    }
    this.set('recovering', reason);

    if (this.crashed || this.page.isClosed()) await this.newPage();
    // If the site logged us out, log in again before reopening the movie.
    await this.page.goto(this.account.movieUrl, { waitUntil: 'domcontentloaded' }).catch(() => {});
    const L = this.cfg.login;
    const onLogin = this.page.url().startsWith(L.url) ||
      await this.page.locator(L.emailSelector).first().isVisible().catch(() => false);
    if (onLogin) {
      this.log('session was logged out, logging in again');
      await this.login();
    }
    await this.openMovie(resumeAt > 0 ? resumeAt : null);
  }

  async screenshot(tag) {
    if (!this.page || !(this.cfg.player.screenshotOnError ?? true)) return;
    try {
      const name = `s${String(this.id).padStart(3, '0')}-${tag}-${Date.now()}.png`;
      await this.page.screenshot({ path: path.join(this.ctx.runDir, 'screenshots', name), timeout: 10000 });
      this.state.screenshot = name;
    } catch (e) { /* ignore */ }
  }

  async stop() {
    this.stopped = true;
    if (!['finished', 'error'].includes(this.state.status)) this.set('stopped');
    await this.close();
  }

  async close() {
    const c = this.context;
    this.context = null;
    if (c) await c.close().catch(() => {});
  }
}

function shortErr(e) {
  return String((e && e.message) || e).split('\n')[0].slice(0, 300);
}

function fmt(sec) {
  sec = Math.floor(sec || 0);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

module.exports = { Session, fmt, KEEP_VISIBLE_SCRIPT };
