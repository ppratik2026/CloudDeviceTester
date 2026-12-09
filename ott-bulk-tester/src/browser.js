'use strict';
// v2.0: starts the browser for test tabs. On Windows, when Google Chrome is not
// installed, it falls back to Microsoft Edge (built into Windows 10/11, has DRM).
const { chromium } = require('playwright');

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

module.exports = { launchBrowser };
