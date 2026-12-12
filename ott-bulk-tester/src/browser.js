'use strict';
// v2.0: starts the browser for test tabs. On Windows, when Google Chrome is not
// installed, it falls back to Microsoft Edge (built into Windows 10/11, has DRM).
//
// v2.1: RAM fix. Playwright turns on Chrome's DevTools network log for every
// tab, and by default Chrome then keeps a copy of every downloaded response
// (up to ~200 MB per tab). For a video tab that is mostly video segments, so
// each tab used a few hundred MB more than in normal Chrome. The hook below
// asks Chrome to keep at most a tiny buffer instead. Nothing in this tool reads
// response bodies, so nothing else changes.
const fs = require('fs');
const path = require('path');
const Module = require('module');

const NET_BUFFER = { maxTotalBufferSize: 2 * 1024 * 1024, maxResourceBufferSize: 1024 * 1024 };
const NET_ENABLE_ARGS = JSON.stringify(NET_BUFFER);
let patchedFiles = 0;

(function hookPlaywright() {
  const sep = path.sep;
  const marker = `${sep}playwright-core${sep}lib${sep}`;
  const orig = Module._extensions['.js'];
  Module._extensions['.js'] = function (mod, filename) {
    if (filename.includes(marker)) {
      let src;
      try { src = fs.readFileSync(filename, 'utf8'); } catch (e) { return orig(mod, filename); }
      if (src.includes('"Network.enable")') || src.includes("'Network.enable')")) {
        src = src.replace(/\.(send|sendMayFail)\((["'])Network\.enable\2\)/g, `.$1("Network.enable", ${NET_ENABLE_ARGS})`);
        patchedFiles++;
        return mod._compile(src, filename);
      }
    }
    return orig(mod, filename);
  };
})();

const { chromium } = require('playwright');

// Extra Chrome switches for Lite mode: fewer processes and less memory per tab.
const LITE_ARGS = [
  '--disable-site-isolation-trials',
  '--disable-extensions',
  '--disable-component-extensions-with-background-pages',
  '--force-device-scale-factor=1',
  '--disable-smooth-scrolling',
  '--disable-gpu-shader-disk-cache',
  '--disk-cache-size=33554432',
  '--media-cache-size=33554432',
];
// Features to switch off in Lite mode (merged into the single --disable-features switch).
const LITE_DISABLED_FEATURES = ['IsolateOrigins', 'site-per-process', 'Translate', 'OptimizationHints', 'MediaRouter',
  'DialMediaRouteProvider', 'BackForwardCache', 'AutofillServerCommunication', 'CertificateTransparencyComponentUpdater'];

// Adds the Lite switches to an argument list. `ls` = liteSettings() (or true/false).
// Chrome reads only the last --disable-features switch, so they are merged into one.
//
// v2.2 Smooth mode: normal Chrome stops drawing a window that other windows
// cover. v1.x switched that off so the video never stops; with
// hideCoveredWindows on, covered windows stop drawing again (much less CPU/GPU)
// while the movie keeps playing: the page still thinks it is visible, timers
// and media are not slowed down, and Chrome may not pause a hidden video.
function withLiteArgs(args, ls) {
  if (typeof ls === 'boolean') ls = { enabled: ls };
  if (!ls || !ls.enabled) return args;
  const out = [];
  const features = new Set(LITE_DISABLED_FEATURES);
  for (const a of args) {
    if (a.startsWith('--disable-features=')) a.slice(19).split(',').filter(Boolean).forEach(f => features.add(f));
    else out.push(a);
  }
  for (const a of LITE_ARGS) if (!out.includes(a)) out.push(a);
  if (ls.hideCoveredWindows) {
    const i = out.indexOf('--disable-backgrounding-occluded-windows');
    if (i >= 0) out.splice(i, 1);
    features.delete('CalculateNativeWinOcclusion');
    features.add('BackgroundVideoPauseOptimization'); // never pause a hidden video
    for (const a of ['--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-background-media-suspend']) {
      if (!out.includes(a)) out.push(a);
    }
  }
  if (ls.useGpu) {
    for (const a of ['--enable-gpu-rasterization', '--enable-zero-copy']) if (!out.includes(a)) out.push(a);
  }
  out.push(`--disable-features=${[...features].join(',')}`);
  return out;
}

async function launchBrowser(opts, log = () => {}) {
  try {
    return await chromium.launch(opts);
  } catch (e) {
    const msg = String(e.message || e);
    const missing = /is not found|Executable doesn't exist|not installed|no such file/i.test(msg);
    if (missing && opts.channel === 'chrome' && process.platform === 'win32') {
      log('Google Chrome was not found, using Microsoft Edge instead');
      return chromium.launch({ ...opts, channel: 'msedge' });
    }
    throw e;
  }
}

module.exports = { launchBrowser, withLiteArgs, NET_BUFFER, netPatchActive: () => patchedFiles > 0 };
