'use strict';
// Copies the tester (../ott-bulk-tester) into app-core/ so the desktop app ships
// exactly the same code as the zip version. Run before every build.
const fs = require('fs');
const path = require('path');

const DESK = path.resolve(__dirname, '..');
const CORE = path.resolve(DESK, '..', 'ott-bulk-tester');
const OUT = path.join(DESK, 'app-core');
const ITEMS = ['src', 'public', 'mock-site', 'config.json', 'accounts.csv', 'README.md'];

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
for (const item of ITEMS) fs.cpSync(path.join(CORE, item), path.join(OUT, item), { recursive: true });

// The core reads its version from its own package.json: use the desktop version.
const desk = JSON.parse(fs.readFileSync(path.join(DESK, 'package.json'), 'utf8'));
const core = JSON.parse(fs.readFileSync(path.join(CORE, 'package.json'), 'utf8'));
if (core.version !== desk.version) {
  console.warn(`Note: ott-bulk-tester is v${core.version}, desktop is v${desk.version}. The desktop version is used.`);
}
fs.writeFileSync(path.join(OUT, 'package.json'), JSON.stringify({
  name: 'ott-bulk-tester', version: desk.version, private: true, dependencies: core.dependencies,
}, null, 2));
console.log(`app-core ready (v${desk.version})`);
