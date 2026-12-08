'use strict';
// Demo OTT site used to try the tester without touching the real website.
// Login: any email + password "Pass@123", OTP "123456".
// Its player pauses when the tab is hidden, like many real OTT players do,
// so it also shows that the tester keeps background tabs playing.
const path = require('path');
const crypto = require('crypto');
const express = require('express');

const app = express();

// Optional fake WAF rate limit, to try the v1.2 WAF alert and Safe Limit Finder.
// MOCK_WAF_LIMIT=150 -> block (403) while more than 150 requests came in the last MOCK_WAF_WINDOW_SEC (default 30).
const WAF_LIMIT = Number(process.env.MOCK_WAF_LIMIT || 0);
const WAF_WINDOW = Number(process.env.MOCK_WAF_WINDOW_SEC || 30) * 1000;
const hits = [];
if (WAF_LIMIT) {
  console.log(`Fake WAF ON: max ${WAF_LIMIT} requests per ${WAF_WINDOW / 1000}s`);
  app.use((req, res, next) => {
    const now = Date.now();
    hits.push(now);
    while (hits.length && hits[0] < now - WAF_WINDOW) hits.shift();
    if (hits.length > WAF_LIMIT) {
      res.set('Server', 'awselb/2.0');
      return res.status(403).send('<html><body><h1>403 Forbidden</h1>Request blocked.</body></html>');
    }
    next();
  });
}

app.use(express.urlencoded({ extended: false }));
const sessions = new Map(); // token -> { email, otpOk }

function cookie(req) {
  const m = /(?:^|;\s*)sid=([^;]+)/.exec(req.headers.cookie || '');
  return m && sessions.get(m[1]);
}
function auth(req, res, next) {
  const s = cookie(req);
  if (!s || !s.otpOk) return res.redirect('/login');
  req.user = s; next();
}
const page = (title, body) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:sans-serif;background:#111;color:#eee;padding:20px}input,button{padding:8px;margin:4px}</style></head><body>${body}</body></html>`;

app.get('/', (req, res) => res.redirect('/login'));
app.get('/login', (req, res) => res.send(page('Login', `<h2>Demo OTT Login</h2>
<form method="post" action="/login"><input id="email" name="email" placeholder="Email"><br>
<input id="password" name="password" type="password" placeholder="Password"><br>
<button id="login-btn" type="submit">Login</button></form>`)));

app.post('/login', (req, res) => {
  if (req.body.password !== 'Pass@123') return res.send(page('Login', '<p id="err">Wrong password</p><a href="/login">Back</a>'));
  const token = crypto.randomBytes(12).toString('hex');
  sessions.set(token, { email: req.body.email, otpOk: false });
  res.setHeader('Set-Cookie', `sid=${token}; Path=/; HttpOnly`);
  res.send(page('OTP', `<h2>Enter OTP sent to ${req.body.email}</h2>
<form method="post" action="/otp"><input id="otp" name="otp" placeholder="6-digit OTP"><button id="otp-btn" type="submit">Verify</button></form>`));
});

app.post('/otp', (req, res) => {
  const s = cookie(req);
  if (!s || req.body.otp !== '123456') return res.send(page('OTP', '<p id="err">Wrong OTP</p><a href="/login">Back</a>'));
  s.otpOk = true;
  res.redirect('/home');
});

// Players of real OTT sites call APIs every few seconds (heartbeat / analytics).
app.get('/api/heartbeat', (req, res) => res.json({ ok: true }));

// Test-only OTP endpoint, the kind a staging server can expose for "api" OTP mode.
app.get('/test-api/otp', (req, res) => res.json({ email: req.query.email, otp: '123456' }));

app.get('/home', auth, (req, res) => res.send(page('Home', `<div id="profile-menu">Hi ${req.user.email}</div>
<p><a href="/movie/1">Movie 1</a> · <a href="/movie/2">Movie 2</a></p>`)));

app.get('/movie/:id', auth, (req, res) => res.send(page(`Movie ${req.params.id}`, `<div id="profile-menu">${req.user.email}</div>
<h3>Movie ${req.params.id}</h3>
<button id="play-btn">Play</button><br>
<video id="player" width="320" height="180" controls preload="auto" src="/media/movie.webm"></video>
<script>
  const v = document.getElementById('player');
  document.getElementById('play-btn').onclick = () => v.play();
  setInterval(() => { if (!v.paused) fetch('/api/heartbeat?t=' + Math.floor(v.currentTime)).catch(() => {}); }, 2000);
  // Like many OTT players: pause when the tab goes to the background.
  document.addEventListener('visibilitychange', () => { if (document.hidden) v.pause(); });
  // Movie 3: simulates a player that pauses by itself every 15 s.
  if (${req.params.id === '3'}) setInterval(() => v.pause(), 15000);
  // Movie 4: simulates a player crash 10 s in (video element removed).
  if (${req.params.id === '4'} && !sessionStorage.crashed) setTimeout(() => { sessionStorage.crashed = 1; v.remove(); }, 10000);
</script>`)));

app.use('/media', auth, express.static(path.join(__dirname, 'media')));

const port = Number(process.env.MOCK_PORT || 3000);
app.listen(port, '127.0.0.1', () => console.log(`Demo OTT site: http://localhost:${port}/login  (password Pass@123, OTP 123456)`));
