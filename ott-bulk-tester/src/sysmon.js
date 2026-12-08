'use strict';
const os = require('os');

let prev = cpuTimes();

function cpuTimes() {
  let idle = 0, total = 0;
  for (const c of os.cpus()) {
    for (const k of Object.keys(c.times)) total += c.times[k];
    idle += c.times.idle;
  }
  return { idle, total };
}

let last = null, lastAt = 0;

// System-wide CPU % (averaged over at least 1 s), plus RAM. Safe to call from several places.
function sample() {
  if (last && Date.now() - lastAt < 1000) return last;
  last = measure(); lastAt = Date.now();
  return last;
}

function measure() {
  const now = cpuTimes();
  const dTotal = now.total - prev.total;
  const dIdle = now.idle - prev.idle;
  prev = now;
  const cpu = dTotal > 0 ? Math.round((1 - dIdle / dTotal) * 100) : 0;
  const total = os.totalmem();
  const free = os.freemem();
  return {
    cpuPercent: cpu,
    cpuCores: os.cpus().length,
    cpuModel: (os.cpus()[0] || {}).model || '',
    ramTotalGB: +(total / 1073741824).toFixed(1),
    ramUsedGB: +((total - free) / 1073741824).toFixed(1),
    ramPercent: Math.round(((total - free) / total) * 100),
    platform: `${os.platform()} ${os.release()}`,
    hostname: os.hostname(),
  };
}

module.exports = { sample };
