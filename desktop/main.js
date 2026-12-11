'use strict';
// OTT Tester desktop app (v2.0). Runs the same tester as the zip version inside
// its own window. User data (settings, accounts, reports, update token) lives in
// the user's app-data folder, so updates and reinstalls never touch it.
const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');

const CORE = path.join(__dirname, 'app-core');
let win = null;
let core = null;
let quitting = false;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(start).catch(e => {
    dialog.showErrorBox('OTT Tester could not start', String(e && e.stack || e));
    app.exit(1);
  });
}

function dataDir() {
  const dir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(path.join(dir, 'results'), { recursive: true });
  // First start: copy the default settings and example accounts.
  for (const f of ['config.json', 'accounts.csv']) {
    if (!fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(CORE, f), path.join(dir, f));
  }
  mergeNewSettings(path.join(CORE, 'config.json'), path.join(dir, 'config.json'));
  return dir;
}

// After an update: add the settings that are new in this version to the user's
// config.json. Every value the user already has is kept; notes ("_" keys) are refreshed.
function mergeNewSettings(defaultsFile, userFile) {
  try {
    const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
    const fresh = JSON.parse(fs.readFileSync(defaultsFile, 'utf8'));
    const before = fs.readFileSync(userFile, 'utf8');
    const mine = JSON.parse(before);
    const merge = (base, user) => {
      if (!isObj(base) || !isObj(user)) return user === undefined ? base : user;
      const out = { ...base };
      for (const k of Object.keys(user)) {
        if (k.startsWith('_') && k in base) continue;
        out[k] = k in base ? merge(base[k], user[k]) : user[k];
      }
      return out;
    };
    const after = JSON.stringify(merge(fresh, mine), null, 2) + '\n';
    if (after !== before) {
      fs.writeFileSync(userFile + '.bak', before);
      fs.writeFileSync(userFile, after);
    }
  } catch (e) { /* a broken config.json is reported by the dashboard */ }
}

function portFree(port) {
  return new Promise(resolve => {
    const s = net.createServer().once('error', () => resolve(false)).once('listening', () => s.close(() => resolve(true)));
    s.listen(port, '127.0.0.1');
  });
}

async function start() {
  const data = dataDir();
  process.env.OTT_DATA_DIR = data;
  process.env.OTT_DESKTOP = '1';
  process.env.HOST = '127.0.0.1';
  process.env.PORT = (await portFree(8080)) ? '8080' : '0';

  core = require(path.join(CORE, 'src', 'server.js'));
  const { port } = await core.ready;
  require(path.join(CORE, 'src', 'updater.js')).setDesktopInstaller(openInstaller);

  buildMenu(data);
  win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 1000, minHeight: 650,
    title: `OTT Tester v${app.getVersion()}`,
    backgroundColor: '#0f1115',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.on('page-title-updated', e => e.preventDefault());
  // Links to other websites open in the normal browser; screenshots and reports open in the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(`http://127.0.0.1:${port}/`)) return { action: 'allow' };
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.on('close', async e => {
    if (quitting) return;
    e.preventDefault();
    const busy = core.runner.running || core.manual.snapshot().totals.open > 0;
    if (busy) {
      const r = await dialog.showMessageBox(win, {
        type: 'question', buttons: ['Stop tests and quit', 'Cancel'], defaultId: 1, cancelId: 1,
        title: 'Tests are running', message: 'Tests or windows are still open. Stop everything and quit OTT Tester?',
      });
      if (r.response !== 0) return;
    }
    await quitAll();
  });
  await win.loadURL(`http://127.0.0.1:${port}/`);
}

async function quitAll() {
  quitting = true;
  try { if (core) await Promise.race([core.closeAll(), new Promise(r => setTimeout(r, 15000))]); } catch (e) { /* closing anyway */ }
  app.exit(0);
}

// Opens a downloaded installer of a newer version, then closes the app.
// silent (v2.1 auto update): Windows installs with no screens and starts the
// new version by itself; a Linux AppImage replaces itself and starts again.
async function openInstaller(file, { silent = false } = {}) {
  if (process.platform === 'win32') {
    const args = silent ? ['/S', '--updated', '--force-run'] : [];
    spawn(file, args, { detached: true, stdio: 'ignore' }).unref();
  } else if (process.env.APPIMAGE && file.endsWith('.AppImage') && silent) {
    // Replace the running AppImage file (allowed on Linux), then start it again
    // once this copy has quit (only one copy may run at a time).
    const target = process.env.APPIMAGE;
    const tmp = target + '.new';
    fs.copyFileSync(file, tmp);
    fs.chmodSync(tmp, 0o755);
    fs.renameSync(tmp, target);
    spawn('/bin/sh', ['-c', 'sleep 4; exec "$0"', target], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    await shell.openPath(file);
    await dialog.showMessageBox(win, { message: 'The new version is opening.', detail: 'Drag "OTT Tester" into Applications and choose Replace, then open it again.' });
  } else if (process.env.APPIMAGE && file.endsWith('.AppImage')) {
    const target = path.join(path.dirname(process.env.APPIMAGE), path.basename(file));
    fs.copyFileSync(file, target);
    fs.chmodSync(target, 0o755);
    spawn(target, [], { detached: true, stdio: 'ignore' }).unref();
    await dialog.showMessageBox(win, { message: 'The new version starts now.', detail: `New file: ${target}\nYou can delete the old one: ${process.env.APPIMAGE}` });
  } else {
    await shell.openPath(file);
    await dialog.showMessageBox(win, { message: 'The installer is opening.', detail: 'Install it, then start OTT Tester again.' });
  }
  setTimeout(quitAll, 1500);
}

function buildMenu(data) {
  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Open reports folder', click: () => shell.openPath(path.join(data, 'results')) },
        { label: 'Open data folder (settings, accounts)', click: () => shell.openPath(data) },
        { type: 'separator' },
        { label: 'Quit', accelerator: 'CmdOrCtrl+Q', click: () => win ? win.close() : app.exit(0) },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [{ role: 'reload' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { type: 'separator' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }],
    },
    {
      label: 'Help',
      submenu: [{
        label: 'About OTT Tester',
        click: () => dialog.showMessageBox(win, {
          title: 'About', message: `OTT Tester v${app.getVersion()}`,
          detail: `Data folder:\n${data}\n\nElectron ${process.versions.electron} · Node ${process.versions.node}`,
        }),
      }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
