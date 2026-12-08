'use strict';
// v1.2: spots WAF blocks, rate limits and CAPTCHAs in every tab (Auto and Manual
// mode), and counts how many requests this computer's IP sends per minute.
const { loadConfig } = require('./config');

let cache = null, cacheAt = 0;
function settings() {
  if (cache && Date.now() - cacheAt < 5000) return cache;
  cache = readSettings(); cacheAt = Date.now();
  return cache;
}

function readSettings() {
  let w = {};
  try { w = loadConfig().waf || {}; } catch (e) { /* defaults */ }
  return {
    enabled: w.enabled !== false,
    statusCodes: Array.isArray(w.statusCodes) ? w.statusCodes : [403, 405, 429],
    hosts: Array.isArray(w.hosts) ? w.hosts.map(h => String(h).toLowerCase()) : [],
    blockedWindowSec: w.blockedWindowSec || 60,
    retryBackoffSec: w.retryBackoffSec ?? 60,
    publicIpUrl: w.publicIpUrl || 'https://api.ipify.org?format=json',
  };
}

// Decides whether a response looks like a WAF block. Returns null if not.
function classify(resp, s) {
  let h = {};
  try { h = resp.headers(); } catch (e) { /* ignore */ }
  const status = resp.status();
  let host = '', pathName = '';
  try { const u = new URL(resp.url()); host = u.host.toLowerCase(); pathName = u.pathname; } catch (e) { /* ignore */ }
  const where = `${host}${pathName}`.slice(0, 120);
  const action = (h['x-amzn-waf-action'] || '').toLowerCase();
  if (action) {
    const kind = action === 'captcha' ? 'AWS WAF CAPTCHA' : action === 'challenge' ? 'AWS WAF Challenge' : `AWS WAF ${action}`;
    return { kind, status, where, sure: true };
  }
  if (!s.statusCodes.includes(status)) return null;
  if (s.hosts.length && !s.hosts.some(x => host === x || host.endsWith(`.${x}`) || host.split(':')[0] === x)) return null;
  const server = `${h.server || ''} ${h['x-cache'] || ''}`.toLowerCase();
  const aws = /cloudfront|awselb|amazon|aws/.test(server);
  const kind = status === 429 ? 'Rate limited (429)' : status === 405 ? 'CAPTCHA / blocked (405)' : 'Blocked (403)';
  return { kind: aws ? `${kind} by AWS` : kind, status, where, sure: aws || status === 429 };
}

class WafMonitor {
  constructor() {
    this.buckets = new Array(60).fill(0); // requests per second, last 60 s
    this.bucketSec = Math.floor(Date.now() / 1000);
    this.totalRequests = 0;
    this.totalHits = 0;
    this.firstHitAt = null;
    this.lastHitAt = null;
    this.recent = []; // last hits across all tabs
    this.onHit = null; // (record, info, label) => void
    this.publicIp = '';
  }

  countRequest() {
    const sec = Math.floor(Date.now() / 1000);
    this.advance(sec);
    this.buckets[sec % 60]++;
    this.totalRequests++;
  }

  advance(sec) {
    if (sec - this.bucketSec >= 60) this.buckets.fill(0);
    else for (let t = this.bucketSec + 1; t <= sec; t++) this.buckets[t % 60] = 0;
    if (sec > this.bucketSec) this.bucketSec = sec;
  }

  requestsPerMinute() {
    this.advance(Math.floor(Date.now() / 1000));
    return this.buckets.reduce((a, b) => a + b, 0);
  }

  // record: the object shown as one row (Auto session state or Manual window).
  attach(context, record, label) {
    record.wafHits = record.wafHits || 0;
    record.wafLast = record.wafLast || '';
    record.wafLastAt = record.wafLastAt || null;
    context.on('request', () => this.countRequest());
    context.on('response', resp => {
      const s = settings();
      if (!s.enabled) return;
      const info = classify(resp, s);
      if (!info) return;
      const now = Date.now();
      record.wafHits++;
      record.wafLast = `${info.kind}: ${info.where}`;
      record.wafLastAt = now;
      this.totalHits++;
      this.lastHitAt = now;
      if (!this.firstHitAt) this.firstHitAt = now;
      this.recent.push({ at: now, label, ...info });
      if (this.recent.length > 100) this.recent.shift();
      if (this.onHit) this.onHit(record, info, label);
    });
  }

  isBlocked(record) {
    return !!(record && record.wafLastAt && Date.now() - record.wafLastAt < settings().blockedWindowSec * 1000);
  }

  summary() {
    const s = settings();
    const now = Date.now();
    return {
      enabled: s.enabled,
      requestsPerMinute: this.requestsPerMinute(),
      totalRequests: this.totalRequests,
      totalHits: this.totalHits,
      firstHitAt: this.firstHitAt,
      lastHitAt: this.lastHitAt,
      blockedNow: !!(this.lastHitAt && now - this.lastHitAt < s.blockedWindowSec * 1000),
      recent: this.recent.slice(-15),
      publicIp: this.publicIp,
    };
  }

  async fetchPublicIp() {
    const res = await fetch(settings().publicIpUrl);
    const text = (await res.text()).trim();
    try { this.publicIp = JSON.parse(text).ip || text; } catch (e) { this.publicIp = text; }
    return this.publicIp;
  }
}

const waf = new WafMonitor();
module.exports = { waf, settings, classify };
