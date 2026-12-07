# OTT Bulk Tester (v1.0)

Ek saath bahut saare (jaise 100) browser sessions mein aapki OTT website par movie chalane wala load-testing tool.

- Har session ka **alag login** hota hai (alag cookies, alag account).
- Har session **Email + Password + OTP** se login karta hai.
- Login ke baad session movie kholkar **shuru se aakhir tak** chalata hai.
- Koi tab **hold/pause nahi hota**:
  - Page ko hamesha "visible" dikhaya jaata hai.
  - Pause hote hi tool Play dabata hai.
  - Video atak jaaye ya crash ho jaaye to tool page reload karke **usi jagah se** resume karta hai.
  - Site logout kar de to tool dobara login karta hai.
- **Dashboard** do buttons (Start / Stop) ke saath aata hai. Usmein live dikhta hai:
  - CPU, RAM, RAM per session aur network (Mbps)
  - Har session ka status, progress, buffering, recoveries aur quality
- Test ke baad **CSV report** aur error ke **screenshots** milte hain.

---

## 1. Install (sirf pehli baar)

**Zaroori:** Node.js 18 ya usse naya (https://nodejs.org se LTS version).

**Windows:** `scripts\start-windows.bat` par double-click karein. Ye packages aur Google Chrome install karke dashboard khol dega.

**Linux:**

```bash
./scripts/start-linux.sh
```

**Manual install:**

```bash
npm install
npx playwright install chrome
npm start
```

Uske baad browser mein dashboard kholein: **http://localhost:8080**

> **DRM ke liye asli Google Chrome zaroori hai.** `config.json` mein `"channel": "chrome"` (ya Windows par `"msedge"`) rakhein. Playwright ka bundled Chromium aur "Chrome for Testing" mein Widevine nahi hota. Test shuru hote hi tool khud check karta hai, aur Widevine na mile to dashboard par laal warning dikhata hai.

---

## 2. Pehle demo site par try karein

Tool ke saath ek demo OTT site aati hai. Usmein login, OTP aur video player hain, aur uska player background mein khud pause hota hai, jaise asli OTT players karte hain.

1. Demo site chalayein:

   ```bash
   npm run mock
   ```

   Windows par `scripts\start-demo-site.bat` bhi chala sakte hain.

2. Doosri window mein tool chalayein:

   ```bash
   npm start
   ```

3. http://localhost:8080 kholein aur **Start** dabayein.

Default `config.json` aur `accounts.csv` isi demo site ke liye set hain. Demo site par DRM nahi hai, isliye DRM warning aana normal hai.

Demo site ki movies:

| URL | Kya hota hai |
|---|---|
| `/movie/1`, `/movie/2` | Normal movie (60 sec) |
| `/movie/3` | Player har 15 sec mein khud pause hota hai. Tool use auto-resume karta hai. |
| `/movie/4` | Player 10 sec par crash hota hai. Tool reload karke wahin se resume karta hai. |

---

## 3. Apni website ke liye setup

### 3a. `accounts.csv`: har tab ka login

```csv
email,password,otp,movie_url
user1@yoursite.com,Pass@123,123456,
user2@yoursite.com,Pass@123,123456,https://yoursite.com/watch/movie-abc
```

- 100 tabs ke liye 100 rows likhein. Ise Excel mein bana kar **CSV** format mein save kar sakte hain.
- `movie_url` khaali ho to `config.json` ki `movies` list se movie li jaati hai:
  - List mein **1 movie** ho to sab tabs wahi movie chalayenge.
  - List mein **kai movies** hon to tabs ko baari-baari (round-robin) alag movies milengi.
- Kisi row mein `movie_url` bhara ho to us account ke liye wahi movie chalegi.

### 3b. `config.json`: aapki site ke selectors

Selectors nikalne ka tarika: apni site par login page kholein, kisi element par right-click karke **Inspect** karein, aur us element ka `id` ya `class` dekhein. `#id` ka matlab id hai, `.class` ka matlab class.

| Setting | Matlab |
|---|---|
| `login.url` | Login page ka URL |
| `login.emailSelector`, `passwordSelector`, `submitSelector` | Email box, password box, Login button |
| `login.otp.inputSelector`, `submitSelector` | OTP box aur Verify button. Agar OTP ke 6 alag boxes hain to aisa selector dein jo sab boxes ko pakde (jaise `.otp-box`); tool har box mein ek digit bharega. |
| `login.successSelector` | Login ke baad dikhne wala element (jaise profile icon) |
| `login.successUrlContains` | Ya fir: login ke baad URL mein aane wala text (jaise `/home`) |
| `player.videoSelector` | Normally `video` hi rehta hai |
| `player.preActions` | Movie page khulne ke baad kya click karna hai: Play button, "Skip intro", lowest quality, wagairah. `optional: true` ka matlab hai ki element na mile to step skip ho jaayega. |

### 3c. OTP ke 3 tarike (`login.otp.mode`)

| Mode | Kaise kaam karta hai | Kab use karein |
|---|---|---|
| `fixed` | OTP `accounts.csv` ke `otp` column se aata hai | Staging/test server par test accounts ka fixed OTP ho (sabse aasaan, **100 tabs ke liye best**) |
| `api` | Tool `apiUrl` se OTP fetch karta hai (`{email}` ki jagah us account ka email lag jaata hai) | Aapke backend team ne test-only OTP API banayi ho |
| `manual` | Dashboard mein har row par OTP box aata hai, aap khud type karte hain | Kuch hi tabs ho, ya OTP sach mein phone/email par aata ho |

> 100 tabs ke liye sabse achha tarika: apne staging/test environment mein test accounts ke liye **fixed OTP** (jaise 123456) ya ek **test OTP API** banwa lein. Asli SMS/email OTP se 100 logins manually karna mushkil hai.

### 3d. Run settings (`run`)

| Setting | Default | Matlab |
|---|---|---|
| `sessions` | 0 | 0 matlab CSV ke saare accounts. Dashboard ke "Sessions" box se bhi badal sakte hain. |
| `launchIntervalMs` | 3000 | Har naya tab kitne ms baad khule, taaki login server par ek saath 100 request na girein |
| `sessionsPerBrowser` | 10 | Ek Chrome process mein kitne sessions. Har session alag window aur alag cookies mein hi chalta hai. |
| `maxWatchMinutes` | 0 | 0 matlab poori movie. 10 likhenge to har tab 10 min dekh kar ruk jaayega. |
| `player.stallThresholdSec` | 40 | Itne second video aage na badhe to recovery (reload + resume) |
| `player.maxRecoveries` | 5 | Itni recoveries ke baad bhi na chale to session "error" maana jaayega |

---

## 4. Dashboard

- **▶ Start / ■ Stop:** test shuru ya band karta hai. Stop sab browsers band kar deta hai.
- **Status tiles:** kitne Playing, Buffering, Recovering, Finished aur Error mein hain.
- **System resources:** CPU %, RAM, **RAM per session**, network Mbps aur total download. Isse pata chalta hai ki machine kitne tabs jhel sakti hai.
- **Test setup in use:** kaunsa browser, OTP mode, launch gap, kitni movies.
- **Sessions table:** har tab ka status, movie progress, login time, startup time, buffering count, auto-resume count, recoveries, quality, DRM 🔒, MB downloaded, error aur screenshot link.
- **⬇ Report CSV:** poori report download karta hai. Report `results/run-<date-time>/` mein bhi save hoti hai, har 30 sec mein update hoti hai, aur screenshots bhi wahin milte hain.

---

## 5. Kahan chalayein: costing aur smoothness

Is tool ke test mein (demo site, 360p video, bina DRM) **20 sessions ek saath** 4-core / 16 GB machine par chale. Har session ne lagbhag **90 MB RAM** liya aur CPU ~30% raha. Asli DRM + HD video mein ye kharcha zyada hoga. Isliye pehle chhote se shuru karein aur dashboard par **"RAM per session"** dekhein:

**10 → 25 → 50 → 100 sessions**

Andaaza (asli number aapki site aur video quality par depend karega):

| Sessions | RAM (andaaza) | CPU (andaaza) |
|---|---|---|
| 25 | 6–10 GB | 4–8 cores |
| 50 | 12–20 GB | 8–16 cores |
| 100 | 25–40 GB | 16–32 cores |

**Kharcha kam rakhne ke tips:**

1. `preActions` mein **lowest video quality** select karwayein. Isse CPU, RAM aur bandwidth sabse zyada bachte hain.
2. Ek badi machine ki jagah **2–4 chhoti machines** par tool chalayein, har ek ki apni `accounts.csv` ke saath (jaise 4 × 25 accounts). Cloud mein **spot/preemptible** machines sasti padti hain.
3. `browser.blockImages: true` karne se posters/images load nahi hongi.

**Linux vs Windows (DRM ke liye zaroori):**

- **Linux cloud sabse sasta** hai. Wahan `./scripts/start-linux.sh` chalayein; ye Xvfb (virtual screen) mein asli Chrome chalata hai.
- Lekin Linux Chrome ka Widevine kuch DRM license servers par **reject ya low quality (jaise 720p)** mil sakta hai, kyunki Linux par Chrome ka "verified media path" nahi hota.
- Pehle **Linux par 5 sessions** se check karein ki movie chalti hai ya nahi. Na chale to **Windows VM** (thoda mehenga) use karein.
- **Headless mode** (`"headless": true`) mein DRM aksar nahi chalta. DRM ke liye `false` hi rakhein.

**Cloud par dashboard kholna (safe tarika):** dashboard default `127.0.0.1` par chalta hai. Apne computer se SSH tunnel lagayein:

```bash
ssh -L 8080:localhost:8080 user@server
```

Phir apne browser mein `http://localhost:8080` kholein.

---

## 6. Dhyan dene wali baatein

- Ye tool sirf **apni website aur apne test accounts** par chalayein.
- Agar aapki site "ek account ek device/stream" limit lagati hai, to har tab ka alag account isi wajah se zaroori hai.
- 100 streams ka matlab hai bahut zyada bandwidth (jaise 100 × 2 Mbps = 200 Mbps). Machine ka internet aur aapke CDN ka kharcha dhyan mein rakhein.

---

## Files

```
ott-bulk-tester/
  config.json        settings (site selectors, OTP mode, run settings)
  accounts.csv       logins: email,password,otp,movie_url
  src/server.js      dashboard server
  src/runner.js      launches and stops all sessions, report
  src/session.js     one tab: login → OTP → movie → keep playing → recover
  src/otp.js         fixed / api / manual OTP
  src/sysmon.js      CPU / RAM monitor
  public/index.html  dashboard
  mock-site/         demo OTT site for trying the tool
  scripts/           Windows / Linux start scripts
  results/           reports and screenshots of each run
```

## Version history

- **v1.0**: pehla version. Bulk sessions, alag login, OTP (fixed/api/manual), background-play, auto-resume/recovery, DRM check, dashboard, CSV report.
