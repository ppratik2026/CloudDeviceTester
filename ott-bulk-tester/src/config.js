'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
// Where config.json, accounts.csv and results live. Same as ROOT for the zip version;
// the desktop app (v2.0) points it at the user's app-data folder.
const DATA = process.env.OTT_DATA_DIR ? path.resolve(process.env.OTT_DATA_DIR) : ROOT;

function loadConfig(file = process.env.OTT_CONFIG || path.join(DATA, 'config.json')) {
  const raw = fs.readFileSync(file, 'utf8');
  const cfg = JSON.parse(raw);
  cfg._file = file;
  return cfg;
}

// Minimal CSV parser: handles quoted fields, commas and quotes inside quotes.
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(v => v.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some(v => v.trim() !== '')) rows.push(row);
  return rows;
}

function loadAccounts(cfg) {
  const file = path.isAbsolute(cfg.accountsFile) ? cfg.accountsFile : path.join(DATA, cfg.accountsFile);
  const rows = parseCsv(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  if (rows.length < 2) throw new Error(`No accounts found in ${file}`);
  const header = rows[0].map(h => h.trim().toLowerCase());
  const idx = name => header.indexOf(name);
  if (idx('email') < 0 || idx('password') < 0) throw new Error('accounts.csv needs at least "email" and "password" columns');
  const movies = (cfg.movies || []).filter(Boolean);
  let accounts = rows.slice(1).map((r, i) => {
    const get = name => (idx(name) >= 0 ? (r[idx(name)] || '').trim() : '');
    return {
      email: get('email'),
      password: get('password'),
      otp: get('otp'),
      movieUrl: get('movie_url') || movies[i % Math.max(movies.length, 1)] || '',
    };
  }).filter(a => a.email);
  const n = Number(cfg.run && cfg.run.sessions) || 0;
  if (n > 0) accounts = accounts.slice(0, n);
  const missing = accounts.filter(a => !a.movieUrl);
  if (missing.length) throw new Error(`No movie URL for ${missing[0].email}: add movie_url in the CSV or "movies" in config.json`);
  return accounts;
}

module.exports = { ROOT, DATA, loadConfig, loadAccounts, parseCsv };
