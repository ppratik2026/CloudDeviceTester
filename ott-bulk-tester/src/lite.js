'use strict';
// v2.1 Lite Mode: lets a small PC (8 GB RAM) run many more tabs.
// v2.2 Smooth mode (part of Lite): covered windows stop drawing, GPU is used,
// and the tool's own per-window work is lighter.
//  - lighter Chrome switches (see browser.js withLiteArgs)
//  - a download speed cap per tab, so adaptive players pick a low quality
//    (smaller video buffers and decoders = much less RAM and CPU)
//  - when a tab keeps buffering under the cap, the cap is raised by itself
//  - in Manual Mode the window shrinks once the movie plays
//  - a RAM guard: no new tab when the PC is nearly out of memory
const os = require('os');

function liteSettings(cfg) {
  const l = (cfg && cfg.lite) || {};
  return {
    enabled: l.enabled !== false,
    maxVideoKbps: Math.max(0, Number(l.maxVideoKbps ?? 800) || 0),
    autoRaise: l.autoRaise !== false,
    raiseAfterSec: Math.max(5, Number(l.raiseAfterSec ?? 20) || 20),
    maxRaiseKbps: Math.max(0, Number(l.maxRaiseKbps ?? 8000) || 0),
    shrinkWindowAfterPlay: l.shrinkWindowAfterPlay !== false,
    smallWindowWidth: Math.max(200, Number(l.smallWindowWidth ?? 480) || 480),
    smallWindowHeight: Math.max(150, Number(l.smallWindowHeight ?? 300) || 300),
    blockImagesInAuto: l.blockImagesInAuto !== false,
    minFreeRamMB: Math.max(0, Number(l.minFreeRamMB ?? 600) || 0),
    // v2.2 Smooth mode
    hideCoveredWindows: l.hideCoveredWindows !== false,
    useGpu: l.useGpu !== false,
    exactByteCount: l.exactByteCount === true,
  };
}

// Caps the download speed of one tab (DevTools session with Network enabled).
// kbps 0 = no cap.
async function applyCap(cdp, kbps) {
  const bytesPerSec = kbps > 0 ? Math.round(kbps * 1000 / 8) : -1;
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false, latency: 0, downloadThroughput: bytesPerSec, uploadThroughput: -1,
  });
}

// Raises the cap of a tab that keeps buffering. `t` holds { kbps, cdp, buf } and
// is updated on every check. The cap goes up when the tab spent raiseAfterSec
// or more buffering within the last minute (steady or stop-and-go buffering).
// Returns the new kbps when it was raised, else null.
async function maybeRaise(t, buffering, ls) {
  if (!ls.enabled || !ls.autoRaise || !t || !t.cdp || !(t.kbps > 0)) return null;
  const now = Date.now();
  const since = t.lastAt || now;
  t.lastAt = now;
  t.buf = (t.buf || []).filter(x => now - x.at < 60000);
  if (buffering) t.buf.push({ at: now, ms: Math.min(now - since, 15000) });
  const total = t.buf.reduce((a, x) => a + x.ms, 0);
  if (total < ls.raiseAfterSec * 1000) return null;
  const limit = ls.maxRaiseKbps || 0;
  let next = Math.round(t.kbps * 1.5);
  if (limit && next >= limit) next = 0; // last step: no cap at all
  t.kbps = next;
  t.buf = [];
  try { await applyCap(t.cdp, next); } catch (e) { return null; }
  return next;
}

function freeRamMB() {
  return Math.round(os.freemem() / 1048576);
}

// Rough RAM per open tab, from how much the PC's used RAM grew since the first
// tab was opened. Good enough to tell how many more tabs will fit.
class RamEstimator {
  constructor() { this.baseUsed = null; }
  usedMB() { return Math.round((os.totalmem() - os.freemem()) / 1048576); }
  markStart() { if (this.baseUsed == null) this.baseUsed = this.usedMB(); }
  reset() { this.baseUsed = null; }
  estimate(openTabs, minFreeMB) {
    const free = freeRamMB();
    if (this.baseUsed == null || openTabs <= 0) return { freeMB: free, perTabMB: null, moreTabs: null };
    const per = Math.max(60, Math.round((this.usedMB() - this.baseUsed) / openTabs));
    return { freeMB: free, perTabMB: per, moreTabs: Math.max(0, Math.floor((free - minFreeMB) / per)) };
  }
}

module.exports = { liteSettings, applyCap, maybeRaise, freeRamMB, RamEstimator };
