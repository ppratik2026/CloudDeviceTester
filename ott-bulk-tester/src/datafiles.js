'use strict';
// v2.0: read/write accounts and config for the Accounts and Settings screens,
// and import accounts from CSV or Excel (.xlsx).
const fs = require('fs');
const path = require('path');
const { DATA, loadConfig, parseCsv } = require('./config');

const COLS = ['email', 'password', 'otp', 'movie_url'];

function accountsPath(cfg = loadConfig()) {
  return path.isAbsolute(cfg.accountsFile) ? cfg.accountsFile : path.join(DATA, cfg.accountsFile || 'accounts.csv');
}

// Header names people commonly use, mapped to our columns.
function colFor(h) {
  h = String(h || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (['email', 'emailid', 'mail', 'username', 'user', 'login', 'userid'].includes(h)) return 'email';
  if (['password', 'pass', 'pwd'].includes(h)) return 'password';
  if (['otp', 'code', 'otpcode'].includes(h)) return 'otp';
  if (['movieurl', 'movie', 'url', 'movielink', 'link'].includes(h)) return 'movie_url';
  return null;
}

// rows: array of arrays (first row may be a header) -> [{email,password,otp,movie_url}]
function rowsToAccounts(rows) {
  rows = rows.filter(r => r.some(v => String(v ?? '').trim() !== ''));
  if (!rows.length) return [];
  let map = rows[0].map(colFor);
  let body = rows.slice(1);
  if (!map.includes('email')) { map = COLS.slice(); body = rows; } // no header: email,password,otp,movie_url
  return body.map(r => {
    const a = { email: '', password: '', otp: '', movie_url: '' };
    map.forEach((c, i) => { if (c) a[c] = String(r[i] ?? '').trim(); });
    return a;
  }).filter(a => a.email);
}

function readAccounts() {
  const file = accountsPath();
  if (!fs.existsSync(file)) return [];
  return rowsToAccounts(parseCsv(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')));
}

function writeAccounts(list) {
  if (!Array.isArray(list)) throw new Error('Accounts must be a list');
  const esc = v => { const s = String(v ?? '').trim(); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const clean = list.map(a => ({ email: a.email, password: a.password, otp: a.otp, movie_url: a.movie_url }))
    .filter(a => String(a.email || '').trim());
  const bad = clean.find(a => !String(a.password || '').trim());
  if (bad) throw new Error(`Password is empty for ${bad.email}`);
  const lines = [COLS.join(','), ...clean.map(a => COLS.map(c => esc(a[c])).join(','))];
  fs.writeFileSync(accountsPath(), lines.join('\n') + '\n');
  return clean.length;
}

function exportCsv() {
  return fs.existsSync(accountsPath()) ? fs.readFileSync(accountsPath(), 'utf8') : COLS.join(',') + '\n';
}

// ---- Import ----
function importFile(name, buf) {
  const ext = path.extname(String(name || '')).toLowerCase();
  if (ext === '.xlsx') return rowsToAccounts(readXlsx(buf));
  if (ext === '.csv' || ext === '.txt') return rowsToAccounts(parseCsv(buf.toString('utf8').replace(/^﻿/, '')));
  if (ext === '.xls') throw new Error('Old .xls files are not supported: in Excel use File → Save As → Excel Workbook (.xlsx) or CSV');
  throw new Error('Choose a .xlsx or .csv file');
}

// Reads the first sheet of an .xlsx file into an array of rows.
function readXlsx(buf) {
  const AdmZip = require('adm-zip');
  let zip;
  try { zip = new AdmZip(buf); } catch (e) { throw new Error('This is not a valid .xlsx file'); }
  const text = n => { const e = zip.getEntry(n); return e ? e.getData().toString('utf8') : null; };
  const shared = [];
  const ss = text('xl/sharedStrings.xml');
  if (ss) for (const si of ss.match(/<si>[\s\S]*?<\/si>/g) || []) {
    shared.push((si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || []).map(t => xmlText(t.replace(/<[^>]+>/g, ''))).join(''));
  }
  // First sheet in workbook order.
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = text('xl/workbook.xml'), rels = text('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const first = /<sheet\b[^>]*r:id="([^"]+)"/.exec(wb);
    if (first) {
      const rel = new RegExp(`<Relationship\\b[^>]*Id="${first[1]}"[^>]*Target="([^"]+)"`).exec(rels)
        || new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${first[1]}"`).exec(rels);
      if (rel) sheetPath = rel[1].startsWith('/') ? rel[1].slice(1) : `xl/${rel[1].replace(/^\.\//, '')}`;
    }
  }
  const sheet = text(sheetPath);
  if (!sheet) throw new Error('Could not find the first sheet in this Excel file');
  const rows = [];
  for (const rowXml of sheet.match(/<row\b[\s\S]*?<\/row>/g) || []) {
    const row = [];
    for (const c of rowXml.match(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) || []) {
      const ref = /\br="([A-Z]+)\d+"/.exec(c);
      const col = ref ? colIndex(ref[1]) : row.length;
      const type = (/\bt="([^"]+)"/.exec(c) || [])[1];
      const v = (/<v>([\s\S]*?)<\/v>/.exec(c) || [])[1];
      let val = '';
      if (type === 's') val = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') val = xmlText(((/<t[^>]*>([\s\S]*?)<\/t>/.exec(c) || [])[1]) || '');
      else if (v != null) val = xmlText(v);
      row[col] = val;
    }
    rows.push(Array.from(row, x => x ?? ''));
  }
  return rows;
}

function colIndex(letters) {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function xmlText(s) {
  return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d))).replace(/&amp;/g, '&');
}

// ---- Settings ----
function readConfigRaw() {
  const cfg = loadConfig();
  delete cfg._file;
  return cfg;
}

function writeConfig(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('Settings must be an object');
  for (const k of ['login', 'player', 'run', 'browser']) {
    if (!obj[k] || typeof obj[k] !== 'object') throw new Error(`Settings are missing the "${k}" section`);
  }
  const cfg = loadConfig();
  const file = cfg._file;
  // Keep a copy of the previous settings next to the file.
  try { fs.copyFileSync(file, file + '.bak'); } catch (e) { /* first save */ }
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
}

module.exports = { readAccounts, writeAccounts, exportCsv, importFile, readXlsx, readConfigRaw, writeConfig, rowsToAccounts };
