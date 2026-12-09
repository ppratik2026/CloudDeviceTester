'use strict';
// v1.3 launcher: installs missing packages, starts the dashboard, and starts it
// again when it exits with code 42 (after a software update or rollback).
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const RESTART_CODE = 42;
const win = process.platform === 'win32';

function ensureDeps() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const stamp = path.join(ROOT, 'node_modules', '.ott-deps');
  const want = JSON.stringify(pkg.dependencies || {});
  const have = fs.existsSync(stamp) ? fs.readFileSync(stamp, 'utf8') : '';
  if (have === want) return;
  console.log('Installing packages (first start or after an update)...');
  const r = spawnSync(win ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund'], { cwd: ROOT, stdio: 'inherit', shell: win });
  if (r.status !== 0) { console.error('npm install failed'); process.exit(1); }
  fs.writeFileSync(stamp, want);
}

function run() {
  ensureDeps();
  const child = spawn(process.execPath, [path.join(ROOT, 'src', 'server.js')], {
    cwd: ROOT, stdio: 'inherit', env: { ...process.env, OTT_LAUNCHER: '1' },
  });
  const forward = sig => child.kill(sig);
  process.on('SIGINT', forward);
  process.on('SIGTERM', forward);
  child.on('exit', code => {
    process.removeListener('SIGINT', forward);
    process.removeListener('SIGTERM', forward);
    if (code === RESTART_CODE) {
      console.log('Restarting with the new version...');
      setTimeout(run, 1000);
    } else {
      process.exit(code || 0);
    }
  });
}

run();
