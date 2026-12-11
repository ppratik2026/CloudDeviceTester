'use strict';
// v1.3 Software Update: checks the GitHub repository's Releases for a newer
// version, downloads its zip, backs up the current version, installs the new
// one while keeping config.json (merged), accounts.csv and results, then
// restarts. Rollback restores the latest backup.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { ROOT, DATA, loadConfig } = require('./config');

const TOKEN_FILE = path.join(DATA, '.update-token');
const BACKUP_DIR = path.join(ROOT, 'backups');
const WORK_DIR = path.join(ROOT, 'updates');
// Never replaced by an update, never copied into a backup.
const KEEP = new Set(['config.json', 'accounts.csv', 'results', 'backups', 'updates', 'node_modules', '.update-token']);
const RESTART_CODE = 42;
// v2.0 desktop app: updates come as installers, opened by the app itself.
const IS_DESKTOP = process.env.OTT_DESKTOP === '1';
let desktopInstaller = null; // (filePath) => Promise, set by the desktop app
function setDesktopInstaller(fn) { desktopInstaller = fn; }

// Which release file fits this computer.
function pickAsset(assets, s) {
  const zips = assets.filter(a => a.name.startsWith(s.assetPrefix) && a.name.endsWith('.zip'));
  if (!IS_DESKTOP) return zips[0];
  const by = re => assets.filter(a => re.test(a.name));
  if (process.platform === 'win32') return by(/setup.*\.exe$/i)[0] || by(/\.exe$/i)[0];
  if (process.platform === 'darwin') {
    const dmgs = by(/\.dmg$/i);
    return dmgs.find(a => a.name.includes(process.arch)) || dmgs.find(a => /universal/i.test(a.name)) || dmgs[0];
  }
  if (process.env.APPIMAGE) return by(/\.AppImage$/i)[0];
  return by(/\.deb$/i)[0] || by(/\.AppImage$/i)[0];
}

function currentVersion() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
}

function settings() {
  let u = {};
  try { u = loadConfig().update || {}; } catch (e) { /* defaults */ }
  return {
    githubRepo: u.githubRepo || '',
    apiBase: (u.apiBase || 'https://api.github.com').replace(/\/$/, ''),
    assetPrefix: u.assetPrefix || 'ott-bulk-tester-v',
    checkOnStart: u.checkOnStart !== false,
    checkEveryHours: u.checkEveryHours ?? 6,
    autoInstall: u.autoInstall !== false,
  };
}

// Can this copy install an update with nobody clicking anything?
// Zip version: only when started by the start scripts (they restart it).
// Desktop: Windows (silent setup) and Linux AppImage. Mac (.dmg) and .deb need the user.
function canAutoInstall() {
  if (!IS_DESKTOP) return process.env.OTT_LAUNCHER === '1';
  if (process.platform === 'win32') return true;
  if (process.platform === 'linux') return !!process.env.APPIMAGE;
  return false;
}

function cmpVersion(a, b) {
  const pa = String(a).replace(/^v/i, '').split(/[.-]/).map(n => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/i, '').split(/[.-]/).map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

class Updater {
  constructor(log) {
    this.log = log;
    this.state = { checking: false, installing: false, lastCheckAt: null, latest: null, error: '', progress: [], restartNeeded: false };
    this.timer = null;
  }

  hasToken() { return fs.existsSync(TOKEN_FILE) && fs.readFileSync(TOKEN_FILE, 'utf8').trim().length > 0; }
  token() { return this.hasToken() ? fs.readFileSync(TOKEN_FILE, 'utf8').trim() : ''; }

  saveToken(t) {
    t = String(t || '').trim();
    if (!t) { if (fs.existsSync(TOKEN_FILE)) fs.unlinkSync(TOKEN_FILE); return; }
    if (!/^[A-Za-z0-9_]{20,255}$/.test(t)) throw new Error('This does not look like a GitHub token');
    fs.writeFileSync(TOKEN_FILE, t, { mode: 0o600 });
  }

  headers(extra = {}) {
    const h = { 'User-Agent': 'ott-bulk-tester-updater', 'X-GitHub-Api-Version': '2022-11-28', ...extra };
    const t = this.token();
    if (t) h.Authorization = `Bearer ${t}`;
    return h;
  }

  step(msg) {
    this.state.progress.push(`${new Date().toLocaleTimeString()} ${msg}`);
    this.log(`[update] ${msg}`);
  }

  // busy(): returns a reason string while tests or windows are running.
  startAutoCheck(busy = () => '') {
    const s = settings();
    if (!s.githubRepo) return;
    this.busy = busy;
    const run = () => this.check().then(() => this.autoStep()).catch(() => {});
    if (s.checkOnStart) setTimeout(run, 5000);
    if (s.checkEveryHours > 0) this.timer = setInterval(run, s.checkEveryHours * 3600000);
    // While an update waits for tests to finish, look every 30 s.
    this.autoTimer = setInterval(() => { if (this.state.autoPending) this.autoStep(); }, 30000);
  }

  // v2.1 auto update: a newer version is installed by itself as soon as nothing is running.
  async autoStep() {
    const s = settings();
    const l = this.state.latest;
    this.state.autoPending = false;
    if (!s.autoInstall || !l || !l.newer || !l.assetUrl || this.state.installing) return;
    if (!canAutoInstall()) return; // the Update tab shows the "Install" button instead
    if (this.autoFailed === l.version) return; // failed once: the user installs it from the Update tab
    const why = this.busy ? this.busy() : '';
    if (why) {
      if (!this.state.autoWaitLogged) this.log(`[update] v${l.version} will install by itself when tests finish (${why})`);
      this.state.autoWaitLogged = true;
      this.state.autoPending = true;
      return;
    }
    this.log(`[update] Installing v${l.version} automatically`);
    try { await this.install(this.busy || (() => '')); } catch (e) {
      this.autoFailed = l.version;
      this.log(`[update] Automatic update failed: ${String(e.message || e).split('\n')[0]}. Use the Update tab to try again.`);
    }
  }

  async check() {
    const s = settings();
    if (!s.githubRepo) throw new Error('Set update.githubRepo in config.json (owner/repository)');
    this.state.checking = true; this.state.error = '';
    try {
      const res = await fetch(`${s.apiBase}/repos/${s.githubRepo}/releases/latest`, { headers: this.headers({ Accept: 'application/vnd.github+json' }) });
      if (res.status === 404) throw new Error(this.hasToken() ? 'No release found, or the token cannot read this repository' : 'Repository is private: save a GitHub token first');
      if (res.status === 401) throw new Error('GitHub token is wrong or expired');
      if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status}`);
      const rel = await res.json();
      const version = String(rel.tag_name || '').replace(/^v/i, '');
      const asset = pickAsset(rel.assets || [], s);
      this.state.latest = {
        version, name: rel.name || rel.tag_name, notes: String(rel.body || '').slice(0, 4000),
        publishedAt: rel.published_at, assetName: asset ? asset.name : '', assetUrl: asset ? asset.url : '',
        assetSize: asset ? asset.size : 0,
        newer: cmpVersion(version, currentVersion()) > 0,
      };
      this.state.lastCheckAt = Date.now();
      if (this.state.latest.newer) this.log(`[update] New version available: v${version} (you have v${currentVersion()})`);
      return this.state.latest;
    } catch (e) {
      this.state.error = String(e.message || e).split('\n')[0];
      throw e;
    } finally {
      this.state.checking = false;
    }
  }

  // busy(): returns a reason string when tests or windows are running.
  async install(busy) {
    if (this.state.installing) throw new Error('An update is already running');
    const why = busy();
    if (why) throw new Error(why);
    const latest = this.state.latest || await this.check();
    if (!latest.newer) throw new Error(`You already have the latest version (v${currentVersion()})`);
    if (!latest.assetUrl) {
      throw new Error(IS_DESKTOP
        ? `Release v${latest.version} has no installer for this computer (${process.platform})`
        : `Release v${latest.version} has no ${settings().assetPrefix}*.zip file attached`);
    }
    this.state.installing = true; this.state.progress = []; this.state.error = '';
    try {
      const work = IS_DESKTOP ? path.join(DATA, 'updates') : WORK_DIR;
      fs.mkdirSync(work, { recursive: true });
      const zipFile = path.join(work, latest.assetName);
      this.step(`Downloading ${latest.assetName}...`);
      // GitHub answers with a redirect to its file server: follow it without the token.
      let res = await fetch(latest.assetUrl, { headers: this.headers({ Accept: 'application/octet-stream' }), redirect: 'manual' });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        res = await fetch(res.headers.get('location'), { headers: { 'User-Agent': 'ott-bulk-tester-updater' } });
      }
      if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
      fs.writeFileSync(zipFile, Buffer.from(await res.arrayBuffer()));
      this.step(`Downloaded ${(fs.statSync(zipFile).size / 1048576).toFixed(1)} MB`);
      if (IS_DESKTOP) {
        if (!desktopInstaller) throw new Error('The desktop app cannot open installers');
        this.step('Opening the installer. The app closes so the new version can be installed...');
        await desktopInstaller(zipFile, { silent: canAutoInstall() });
        return;
      }
      await this.applyZip(zipFile, latest.version);
      fs.rmSync(zipFile, { force: true });
      this.state.restartNeeded = true;
      this.step(`Installed v${latest.version}. Restarting...`);
      this.restart();
    } catch (e) {
      this.state.error = String(e.message || e).split('\n')[0];
      this.step(`FAILED: ${this.state.error}`);
      throw e;
    } finally {
      this.state.installing = false;
    }
  }

  async applyZip(zipFile, expectVersion) {
    const AdmZip = require('adm-zip');
    const zip = new AdmZip(zipFile);
    const stage = path.join(WORK_DIR, `stage-${Date.now()}`);
    this.step('Checking the zip...');
    zip.extractAllTo(stage, true);
    // The zip holds one top folder (ott-bulk-tester/), or the files directly.
    let src = stage;
    if (!fs.existsSync(path.join(src, 'package.json'))) {
      const dirs = fs.readdirSync(stage).filter(d => fs.statSync(path.join(stage, d)).isDirectory());
      if (dirs.length === 1) src = path.join(stage, dirs[0]);
    }
    const pkgFile = path.join(src, 'package.json');
    if (!fs.existsSync(pkgFile)) throw new Error('The zip is not an OTT Bulk Tester package (no package.json)');
    const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
    if (pkg.name !== 'ott-bulk-tester') throw new Error(`The zip holds "${pkg.name}", not ott-bulk-tester`);
    if (expectVersion && pkg.version !== expectVersion) throw new Error(`The zip holds v${pkg.version} but the release says v${expectVersion}`);
    if (!fs.existsSync(path.join(src, 'src', 'server.js'))) throw new Error('The zip is missing src/server.js');

    const oldVersion = currentVersion();
    const oldDeps = JSON.stringify(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).dependencies || {});
    const backup = this.backup(oldVersion);
    this.step(`Backed up v${oldVersion} to ${path.relative(ROOT, backup)}`);

    try {
      // Copy the new files over the app, keeping user data.
      for (const name of fs.readdirSync(src)) {
        if (KEEP.has(name)) continue;
        fs.cpSync(path.join(src, name), path.join(ROOT, name), { recursive: true, force: true });
      }
      // Files the new version no longer has.
      const fresh = new Set(listFiles(src));
      for (const rel of listFiles(backup)) {
        if (!fresh.has(rel) && !KEEP.has(rel.split(/[\\/]/)[0])) fs.rmSync(path.join(ROOT, rel), { force: true });
      }
      this.mergeConfig(path.join(src, 'config.json'));
      if (!fs.existsSync(path.join(ROOT, 'accounts.csv')) && fs.existsSync(path.join(src, 'accounts.csv'))) {
        fs.copyFileSync(path.join(src, 'accounts.csv'), path.join(ROOT, 'accounts.csv'));
      }
      const newDeps = JSON.stringify(pkg.dependencies || {});
      if (newDeps !== oldDeps) {
        this.step('Installing new packages (npm install)...');
        await npmInstall();
      }
    } catch (e) {
      this.step(`Install failed (${String(e.message || e).split('\n')[0]}), restoring v${oldVersion}...`);
      this.restoreFiles(backup);
      throw e;
    } finally {
      fs.rmSync(stage, { recursive: true, force: true });
    }
  }

  backup(version) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const dir = path.join(BACKUP_DIR, `v${version}-${stamp}`);
    fs.mkdirSync(dir, { recursive: true });
    for (const name of fs.readdirSync(ROOT)) {
      if (KEEP.has(name) && name !== 'config.json') continue;
      fs.cpSync(path.join(ROOT, name), path.join(dir, name), { recursive: true });
    }
    return dir;
  }

  restoreFiles(dir) {
    for (const name of fs.readdirSync(dir)) {
      if (name === 'config.json') continue; // keep the user's current settings
      fs.cpSync(path.join(dir, name), path.join(ROOT, name), { recursive: true, force: true });
    }
    const had = new Set(listFiles(dir));
    for (const rel of listFiles(ROOT)) {
      if (!had.has(rel) && !KEEP.has(rel.split(/[\\/]/)[0])) fs.rmSync(path.join(ROOT, rel), { force: true });
    }
  }

  // New config = new version's file, with every value the user had kept.
  // "_..." keys are notes, so they come from the new version.
  mergeConfig(newFile) {
    if (!fs.existsSync(newFile)) return;
    const fresh = JSON.parse(fs.readFileSync(newFile, 'utf8'));
    let mine = {};
    try { mine = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8')); } catch (e) { /* none */ }
    const merge = (base, user) => {
      if (!isObj(base) || !isObj(user)) return user === undefined ? base : user;
      const out = { ...base };
      for (const k of Object.keys(user)) {
        if (k.startsWith('_') && k in base) continue;
        out[k] = k in base ? merge(base[k], user[k]) : user[k];
      }
      return out;
    };
    fs.writeFileSync(path.join(ROOT, 'config.json'), JSON.stringify(merge(fresh, mine), null, 2) + '\n');
    this.step('Kept your config.json settings (new settings were added)');
  }

  backups() {
    if (!fs.existsSync(BACKUP_DIR)) return [];
    return fs.readdirSync(BACKUP_DIR).filter(d => fs.statSync(path.join(BACKUP_DIR, d)).isDirectory()).sort().reverse()
      .map(d => {
        let version = '';
        try { version = JSON.parse(fs.readFileSync(path.join(BACKUP_DIR, d, 'package.json'), 'utf8')).version; } catch (e) { /* ignore */ }
        return { name: d, version };
      });
  }

  async rollback(name, busy) {
    if (IS_DESKTOP) throw new Error('In the desktop app, install an older version by running its installer');
    if (this.state.installing) throw new Error('An update is already running');
    const why = busy();
    if (why) throw new Error(why);
    const b = this.backups().find(x => x.name === name) || this.backups()[0];
    if (!b) throw new Error('No backup to roll back to');
    this.state.installing = true; this.state.progress = []; this.state.error = '';
    try {
      const dir = path.join(BACKUP_DIR, b.name);
      const oldDeps = JSON.stringify(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).dependencies || {});
      this.step(`Rolling back from v${currentVersion()} to v${b.version}...`);
      this.backup(currentVersion());
      this.restoreFiles(dir);
      const newDeps = JSON.stringify(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).dependencies || {});
      if (newDeps !== oldDeps) { this.step('Installing packages (npm install)...'); await npmInstall(); }
      this.state.restartNeeded = true;
      this.state.latest = null;
      this.step(`Rolled back to v${b.version}. Restarting...`);
      this.restart();
    } catch (e) {
      this.state.error = String(e.message || e).split('\n')[0];
      this.step(`FAILED: ${this.state.error}`);
      throw e;
    } finally {
      this.state.installing = false;
    }
  }

  // The start scripts start the tool again when it exits with RESTART_CODE.
  restart() {
    setTimeout(() => process.exit(RESTART_CODE), 1500);
  }

  snapshot() {
    const s = settings();
    return {
      currentVersion: currentVersion(),
      repo: s.githubRepo,
      tokenSet: this.hasToken(),
      launchedByScript: process.env.OTT_LAUNCHER === '1' || IS_DESKTOP,
      desktop: IS_DESKTOP,
      autoInstall: s.autoInstall,
      canAutoInstall: canAutoInstall(),
      ...this.state,
      progress: this.state.progress.slice(-30),
      backups: this.backups().slice(0, 10),
    };
  }
}

function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }

function listFiles(dir, base = dir) {
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const rel = path.relative(base, p);
    if (base === dir && KEEP.has(name) && name !== 'config.json' && name !== 'accounts.csv') continue;
    if (fs.statSync(p).isDirectory()) out.push(...listFiles(p, base));
    else out.push(rel);
  }
  return out;
}

function npmInstall() {
  return new Promise((resolve, reject) => {
    const p = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund'],
      { cwd: ROOT, shell: process.platform === 'win32', stdio: 'ignore' });
    p.on('error', reject);
    p.on('exit', code => (code === 0 ? resolve() : reject(new Error(`npm install failed (code ${code})`))));
  });
}

module.exports = { Updater, cmpVersion, RESTART_CODE, setDesktopInstaller };
