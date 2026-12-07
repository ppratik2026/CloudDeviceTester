'use strict';
// OTP providers: fixed (from CSV), manual (typed in dashboard), api (test/staging endpoint).

const pendingManual = new Map(); // sessionId -> { resolve, reject, timer }

async function getOtp({ otpCfg, account, sessionId, onWaitManual }) {
  const mode = (otpCfg.mode || 'fixed').toLowerCase();

  if (mode === 'fixed') {
    if (!account.otp) throw new Error('OTP mode is "fixed" but the otp column is empty for this account');
    return account.otp;
  }

  if (mode === 'api') {
    await sleep(otpCfg.waitBeforeFetchMs || 0);
    const url = String(otpCfg.apiUrl || '')
      .replace(/\{email\}/g, encodeURIComponent(account.email));
    if (!url) throw new Error('OTP mode is "api" but login.otp.apiUrl is empty');
    let lastErr;
    for (let attempt = 1; attempt <= 5; attempt++) {
      try {
        const res = await fetch(url, { headers: otpCfg.apiHeaders || {} });
        if (!res.ok) throw new Error(`OTP API HTTP ${res.status}`);
        const text = (await res.text()).trim();
        let otp = text;
        if (otpCfg.apiJsonField) {
          const json = JSON.parse(text);
          otp = String(otpCfg.apiJsonField.split('.').reduce((o, k) => (o == null ? o : o[k]), json) ?? '');
        }
        if (otp) return otp;
        throw new Error('OTP API returned an empty OTP');
      } catch (e) {
        lastErr = e;
        await sleep(2000);
      }
    }
    throw lastErr;
  }

  if (mode === 'manual') {
    onWaitManual && onWaitManual();
    const timeoutMs = (otpCfg.manualTimeoutSec || 300) * 1000;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingManual.delete(sessionId);
        reject(new Error('Manual OTP not entered in time'));
      }, timeoutMs);
      pendingManual.set(sessionId, { resolve, reject, timer });
    });
  }

  throw new Error(`Unknown OTP mode "${mode}" (use fixed, manual or api)`);
}

function submitManualOtp(sessionId, otp) {
  const p = pendingManual.get(sessionId);
  if (!p) return false;
  clearTimeout(p.timer);
  pendingManual.delete(sessionId);
  p.resolve(String(otp).trim());
  return true;
}

function cancelAllManual() {
  for (const [id, p] of pendingManual) {
    clearTimeout(p.timer);
    p.reject(new Error('Stopped'));
    pendingManual.delete(id);
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

module.exports = { getOtp, submitManualOtp, cancelAllManual, sleep };
