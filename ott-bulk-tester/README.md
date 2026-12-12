# OTT Bulk Tester (v2.2)

Aapki OTT website ko test karne ka tool. Isme **2 modes** hain:

- **🖐 Manual Mode (v1.1 mein naya):** dashboard mein link daalkar **➕** dabayein. Har click par ek nayi alag window khulti hai. Login, OTP aur movie, sab aap khud karte hain. Tool sirf dhyan rakhta hai ki Play dabane ke baad movie kabhi hold na ho, aur movie khatam hote hi window band ho jaaye.
- **⚙ Auto Mode (bulk):** tool khud 100 tak sessions mein login karke movie chalata hai (neeche details).

**v2.2: ⚡ Smooth Mode.** Zyada tabs par bhi tabs smooth chalein, normal Chrome ki tarah (neeche **"⚡ Smooth Mode (v2.2)"**).

**v2.1: 🪶 Lite Mode aur Auto Update.** 8 GB RAM wale PC par ab bahut zyada windows/tabs chalte hain (neeche **"🪶 Lite Mode (v2.1)"**). Naya version ab khud install hota hai, jab koi test na chal raha ho.

**v2.0: ab yeh ek proper desktop software hai (OTT Tester).** Setup.exe chalaiye, Start Menu / Desktop icon se kholiye. Terminal, `npm` ya browser mein `localhost` kholne ki zaroorat nahi. Naye **👤 Accounts** aur **🛠 Settings** tabs se `accounts.csv` aur `config.json` ab app ke andar hi edit hote hain (Excel `.xlsx` import bhi). Details neeche **"💻 Desktop app (v2.0)"** section mein.

v1.3 mein **⬆ Update** tab joda gaya hai: naya version GitHub se ek click mein install hota hai (neeche section dekhein).

v1.2 mein dono modes ke liye **🚫 WAF Blocked alert** aur Auto Mode mein **🔍 Safe Limit Finder** jode gaye hain (neeche section dekhein).

## ⚡ Smooth Mode (v2.2): zyada tabs, kam CPU

Lite mode ke andar yeh naya hai (Settings → Lite mode mein har ek ka switch hai):
1. **Chhupi windows drawing nahi karti:** jo window doosri windows ke peeche chhupi hai, woh normal Chrome ki tarah screen par draw nahi hoti. Movie chalti rehti hai (time aage badhta hai, data aata rehta hai). Window saamne laao to picture dikhne lagti hai. Kisi site par movie ruk jaaye to `hideCoveredWindows` off kar dijiye.
2. **GPU ka use:** pages aur video graphics card draw karta hai, CPU nahi.
3. **Tool khud halka:** har window ka har chhota download ginna band (MB column response size se banta hai), aur window check 3 sec mein ek baar hota hai.
4. **Dashboard halka:** jo value nahi badli, woh dobara nahi banti.
5. **Default quality kam:** speed cap 800 kbps (lagbhag 240p). Buffering par cap khud badhta hai. (v2.1 se update karne walon ka cap 1500 rehta hai. Settings mein 800 kar sakte hain.)

Test (Linux, 10 windows): Chrome CPU 77% se 56%, tool ka CPU 7.7% se 3.7%. Windows par chhupi windows wala fayda iske upar milta hai.

**Aur smooth chalane ke tips:**
- Windows mein **Power mode "Best performance"** rakhiye (Settings → System → Power). Laptop charger par lagaiye.
- Saari windows ek ke upar ek rakhiye (Play ke baad chhoti ho kar line mein lagti hain, unhe ek jagah stack kar dijiye). Jo dikhti nahi, woh CPU nahi khaati.
- Dusre programs (dusra Chrome, antivirus scan) band rakhiye.

## 🪶 Lite Mode (v2.1): 8 GB RAM par 10–15 tabs

**Kya badla:**
1. **RAM leak fix (hamesha on):** pehle tool har tab ka download kiya hua video data RAM mein jama karta tha (har tab mein ~200–400 MB faltu). Ab nahi karta. Test mein 10 streaming windows ki RAM **~7.3 GB se ~3.3 GB** ho gayi.
2. **Video speed cap:** har tab ki download speed 1500 kbps par limit hoti hai, isliye player kam quality (lagbhag 360p) chunta hai. Kam quality = kam RAM, kam CPU, kam internet.
3. **Cap apne aap badhta hai:** koi tab pichhle 1 minute mein 20 sec se zyada buffer kare to uska cap 1.5 guna ho jaata hai (8000 kbps ke baad koi limit nahi). Matlab movie hamesha chalti rahegi.
4. **Halka Chrome:** kam processes, extensions/translate band, 100% scaling.
5. **Manual Mode:** Play ke baad window chhoti (480x300) hokar line se lag jaati hai. **Show** dabane par wapas badi ho jaati hai.
6. **Auto Mode:** posters/photos load nahi hote (video, login aur DRM par asar nahi).
7. **RAM guard:** 600 MB se kam RAM khali ho to naya window nahi khulta (saaf message aata hai). Auto Mode mein agla tab RAM khali hone tak rukta hai.
8. **Dashboard:** minimize hone par refresh band, isliye CPU nahi khata.

**Kaise use karein:** Manual Mode mein **+** ke neeche hara **🪶 Lite mode** box hai. Ismein on/off switch, Free RAM, ek window kitni RAM le rahi hai, aur **"About N more windows can open"** dikhta hai. Switch badalne ke baad naye windows par lagta hai (purane band karke kholein). Baaki settings: **🛠 Settings → Lite mode**.

**Dhyan dein:**
- 8 GB PC par kitne tab chalenge, yeh aapki site ke player aur PC par depend karta hai. Pehle 5 kholiye, "About N more windows" dekhiye, phir badhaiye.
- Agar aapki site ka player quality kam nahi karta (fixed quality), to speed cap se buffering hogi. Tab cap apne aap badhega. Phir bhi buffering ho to Settings mein `maxVideoKbps` badhaiye ya 0 kar dijiye.
- Dusre bhaari programs (dusra Chrome, games) band rakhiye.

## 🔄 Auto Update (v2.1)

- App har start par aur har 6 ghante mein GitHub par naya version dekhta hai. Naya version mile aur **koi test/window na chal raha ho**, to woh **khud install** hota hai aur app khud restart hota hai.
- Test chal raha ho to wait karta hai. Update tab mein dikhta hai: "installs automatically as soon as all tests and windows are closed".
- **Windows (setup.exe):** bina koi screen dikhaye install hota hai aur app khud khulta hai. **Linux AppImage:** file khud badal jaati hai. **Zip version:** jab `start-windows.bat` se chala ho.
- **Mac aur Linux .deb:** wahan auto install possible nahi hai. Update tab mein **Install** ek baar dabana hoga.
- Private repo ke liye GitHub token ek baar Update tab mein save karna zaroori hai (pehle jaisa).
- Band karna ho to: Settings → Software update → "Install new versions automatically" off.
- **v2.0 se v2.1:** v2.0 mein auto-install nahi tha, isliye yeh ek update Update tab se **Install** dabakar karna hoga. Uske baad ke updates apne aap honge.

## 💻 Desktop app (v2.0)

### Install
| System | File | Kaise |
|---|---|---|
| Windows 10/11 | `OTT-Tester-Setup-2.0.0.exe` | Double-click, Next → Install. Desktop aur Start Menu par **OTT Tester** icon ban jaata hai. |
| Mac (Intel) | `OTT-Tester-2.0.0-x64.dmg` | dmg kholiye, **OTT Tester** ko **Applications** mein drag kijiye. |
| Mac (M1/M2/M3/M4) | `OTT-Tester-2.0.0-arm64.dmg` | Upar jaisa hi. |
| Linux (Ubuntu/Debian) | `OTT-Tester-2.0.0.deb` | `sudo apt install ./OTT-Tester-2.0.0.deb` |
| Linux (koi bhi) | `OTT-Tester-2.0.0.AppImage` | `chmod +x OTT-Tester-2.0.0.AppImage` phir double-click. |

**Zaroori:** computer mein **Google Chrome** install hona chahiye (DRM/Widevine movies ke liye). Windows par Chrome na ho to app khud **Microsoft Edge** use karta hai.

**Pehli baar warning aaye to (app signed nahi hai, isliye normal hai):**
- Windows: "Windows protected your PC" → **More info** → **Run anyway**.
- Mac: "cannot be opened" → app par **right-click → Open → Open**. Phir bhi na khule to Terminal mein: `xattr -dr com.apple.quarantine "/Applications/OTT Tester.app"`

### Use
- App kholte hi wahi dashboard dikhta hai: **🖐 Manual Mode, ⚙ Auto Mode, 👤 Accounts, 🛠 Settings, ⬆ Update**.
- **👤 Accounts:** table mein email / password / OTP / movie link likhiye, **+ Add row**, **Save**. **Import** se `.xlsx` (Excel) ya `.csv` file laaiye (Replace ya Add choose kar sakte hain). **Export** se CSV download. Auto Mode chalte waqt accounts save nahi hote.
- **🛠 Settings:** login selectors, OTP, player, run, WAF, finder sab form mein. Har field ke neeche note hai. Galat value par Save nahi hota. Purani file `config.json.bak` mein rehti hai. **Start demo website** button se demo site (localhost:3000) chal jaati hai.
- **Menu → File → Open reports folder / Open data folder**: reports (CSV, screenshots) aur aapki settings yahan hain:
  - Windows: `%APPDATA%\OTT Tester\data`
  - Mac: `~/Library/Application Support/OTT Tester/data`
  - Linux: `~/.config/OTT Tester/data`
- App band karte waqt koi test chal raha ho to poochta hai: **Stop tests and quit** ya **Cancel**.
- Update aane par app ke **⬆ Update** tab se setup file download hokar khud chalti hai. Aapke accounts, settings aur reports data folder mein hain, isliye update mein safe rehte hain.

### Zip version abhi bhi hai
`ott-bulk-tester-v2.0.zip` (purana tarika, `scripts\start-windows.bat`) bhi milta hai. Dono mein code ek hi hai. Servers/RDP par bina installer chalana ho to zip use karein.

### Naya desktop version banana (developer ke liye)
1. `ott-bulk-tester/package.json` aur `desktop/package.json` dono mein version badhaiye.
2. Branch push karte hi GitHub Actions (**Build OTT Tester desktop app**) Windows, Mac aur Linux teeno ke installers banata hai. Actions → run → **Artifacts** se download kijiye.
3. **Release apne aap banta hai:** build ke baad workflow khud GitHub Release `vX.Y.Z` publish karta hai, jisme saare installers aur `releases/ott-bulk-tester-vX.Y.zip` hote hain. Us version ka Release pehle se ho to kuch nahi badalta. Installed apps isi Release se update hote hain.

## 🖐 Manual Mode: kaise use karein

1. Tool chalayein: `scripts\start-windows.bat` (ya `npm start`), phir **http://localhost:8080** kholein. Dashboard **🖐 Manual Mode** tab par hi khulta hai.
2. Upar ke box mein apni website ka link daalein (jaise `https://yoursite.com/login`).
3. **➕** dabayein. Ek nayi Chrome window khulegi.
   - Har ➕ ek **alag window** hai, jiski apni alag cookies aur alag login hain.
   - Jitne users chahiye, utni baar ➕ dabayein.
4. Us window mein **khud** email, password aur OTP daalein. Website normally use karein: menu, search, profile, sab kuch check karein.
5. Movie kholkar **ek baar Play** dabayein. Uske baad:
   - Movie **kabhi hold nahi hogi**. Window peeche chali jaaye ya koi aur window upar aa jaaye, movie chalti rahegi. Pause ho jaaye to tool khud Play dabata hai.
   - Movie **khatam hote hi window apne aap band** ho jaayegi.
6. Dashboard par har window ki ek row dikhegi. Usmein:
   - **Label:** yaad rakhne ke liye wahan email ya note likh sakte hain.
   - Abhi khula page aur status (open, playing, buffering, finished, closed).
   - Movie progress, kitni baar auto-resume hua, buffering, quality, DRM 🔒.
   - **Errors:** website ki gadbad, jaise JavaScript errors, 404/500 pages, failed requests aur player errors. Number par click karke poori list dekhein.
   - **Show** se wo window saamne aa jaati hai, **Close** se band hoti hai.
7. **⬇ Manual report CSV** se poori report download karein. Ye `results/manual-<date-time>/` mein bhi save hoti hai.

Manual Mode ki settings `config.json` ke `manual` section mein hain:

| Setting | Default | Matlab |
|---|---|---|
| `defaultUrl` | – | Link box mein pehle se bhara link |
| `autoResume` | true | Play dabane ke baad movie kabhi pause na rahe |
| `closeOnEnd` | true | Movie khatam hone par window band ho |
| `minDurationToCloseSec` | 50 | Sirf itne second se lambi video khatam hone par window band ho. Agar home page par trailers khud chalte hain to `300` kar dein, taaki trailer khatam hone par window band na ho. |
| `muteAudio` | true | Sab windows ki awaaz band. Awaaz sunni ho to `false` karein. |
| `windowWidth` / `windowHeight` | 1000 / 650 | Window ka size |

> Manual Mode ke liye screen chahiye, kyunki windows aapko dikhni chahiye. Isliye ise apne Windows PC par chalayein.

---

## 🚫 WAF Blocked alert (v1.2)

Aapki website par AWS WAF rate limit laga hai. Ek internet connection se bahut saare tabs chalenge, to WAF us IP ko block kar sakta hai. Tool ab ye apne aap pakadta hai, **Auto aur Manual dono modes mein**:

- Dashboard ke upar **laal alert:** "WAF is blocking this internet connection: X tabs blocked". Block khatam hone ke baad ye peela ho jaata hai: "WAF blocked earlier".
- Har tab ki row par laal **WAF** badge, aur kis URL par block hua.
- **"WAF blocked"** tile, aur System card mein **"Requests/min (this IP)"**, jo batata hai ki aapka internet connection website par kitni requests bhej raha hai.
- **Public IP → Show** button: aapka public IP dikhata hai, jo team ko whitelist ke liye bhejna hota hai.
- Auto Mode mein WAF block hone par tool turant reload nahi karta (usse block lamba hota hai), balki `retryBackoffSec` (60 sec) ruk kar retry karta hai.
- Report CSV mein `wafHits` aur `wafLast` columns.

**Kya WAF block maana jaata hai:**
- HTTP **403** (block), **405** (CAPTCHA), **429** (rate limit)
- AWS ka `x-amzn-waf-action` header (CAPTCHA/Challenge)

Agar aapka DRM license server normal 403 deta hai aur galat alert aata hai, to `config.json` mein `waf.hosts` mein sirf apni website ke domains likh dein, jaise `["yoursite.com", "api.yoursite.com"]`.

## 🔍 Safe Limit Finder (v1.2)

Ye batata hai ki **aapke internet connection par kitne tabs safe hain**, WAF block hone se pehle.

1. `accounts.csv` mein kaafi accounts rakhein (jaise 70).
2. Dashboard mein **⚙ Auto Mode** tab kholein.
3. **Add [5] tabs per step** aur **Watch each step [300] sec** set karke **🔍 Find safe limit** dabayein.
4. Tool har step mein 5 tabs jodta hai aur 5 minute dekhta hai: WAF block hua ya nahi, CPU/RAM kitna gaya.
5. Pehla WAF block aate hi tool ruk jaata hai, saare tabs band karta hai (taaki block jaldi hat jaaye), aur result dikhata hai, jaise:
   > 🚫 WAF started blocking at about 35 tabs. Safe limit on this internet connection: about 30 tabs (~1,200 requests/min from this IP).
6. Har step ki table (tabs, requests/min, WAF blocks, CPU, RAM) `results/run-…/safe-limit.csv` mein bhi save hoti hai.

**Time:** AWS WAF lagbhag pichhle 5 minute ki requests ginta hai, isliye har step 5 minute ka rakha hai. 70 tabs tak 5-5 karke jaane mein lagbhag 70 minute lagenge. Jaldi andaaza chahiye to step 10 aur wait 180 sec rakh sakte hain, lekin tab result thoda kam pakka hoga.

**Result ka use:**
- Safe limit 70 se kam aaye, to ya to team se apne public IP ko WAF mein whitelist karwayein,
- ya tabs ko alag internet connections (office WiFi + mobile hotspot) par baant dein: har connection par safe limit tak.

Settings `config.json` ke `waf` aur `finder` sections mein hain.

Demo site par try karne ke liye nakli WAF ke saath chalayein:
- Linux/Mac: `MOCK_WAF_LIMIT=100 npm run mock`
- Windows: `set MOCK_WAF_LIMIT=100 && npm run mock`

Isse demo site 30 sec mein 100 se zyada requests par 403 deti hai.

---

## ⬆ Software Update (v1.3)

Dashboard ke **⬆ Update** tab se naya version ek click mein install hota hai. Updates aapki GitHub repository ke **Releases** se aate hain.

### Ek baar ka setup: GitHub token

Repository private hai, isliye tool ko ek **read-only token** chahiye:

1. GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**
2. **Repository access:** *Only select repositories* → apni repository chunein
3. **Permissions → Repository permissions → Contents:** **Read-only**. Baaki sab "No access" rehne dein.
4. Expiry apni marzi se rakhein (jaise 1 saal), aur token copy karein.
5. Dashboard → **⬆ Update** tab → token paste karein → **Save token**.

Token sirf aapke computer par `.update-token` file mein rehta hai. Ye zip, backup ya report mein kabhi nahi jaata.

### Update kaise karein

1. **⬆ Update** tab → **🔄 Check for updates**. Tool start hote waqt aur har 6 ghante mein khud bhi check karta hai; naya version ho to tab par hari **new** badge dikhti hai.
2. Naya version ho to uske notes dikhenge. **⬇ Install vX.Y.Z** dabayein.
3. Tool khud:
   - zip download karega aur check karega ki sahi package hai
   - purane version ka **backup** `backups/` mein banayega
   - naya version install karega
   - zaroorat ho to `npm install` chalayega
   - **restart** hoga
4. Page apne aap reload hoga, aur naya version dikhega.

**Aapka data safe rehta hai:**
- `config.json`: aapki saari settings rehti hain, sirf nayi settings jud jaati hain
- `accounts.csv`
- `results/`: purani reports
- GitHub token

**Rules:**
- Update se pehle Auto test **Stop** karein aur Manual windows **Close** karein. Tool khud bhi rok dega.
- Kuch bhi galat hua to tool purana version wapas laga deta hai.

### Rollback (purana version wapas)

**⬆ Update** tab ke neeche **Backups** list mein **↩ Roll back to this** dabayein. Tool wo version wapas lagakar restart ho jaata hai.

> Restart apne aap tabhi hota hai jab tool `start-windows.bat`, `start-linux.sh` ya `npm start` se chalaya gaya ho. Aap `node src/server.js` se chala rahe hain, to update ke baad tool khud dobara start karna hoga.

### Naya version publish karna (developer ke liye)

1. `package.json` mein version badhayein (jaise `1.3.1`).
2. Zip banayein jiska naam `ott-bulk-tester-v1.3.1.zip` ho, aur andar `ott-bulk-tester/` folder ho.
3. GitHub → repository → **Releases → Draft a new release**:
   - Tag: `v1.3.1`
   - Notes: kya badla
   - Zip ko asset ke roop mein attach karein
   - **Publish**

Sabhi PCs par dashboard us version ko "new version available" dikhayega.

---

# ⚙ Auto Mode (bulk)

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
  src/manual.js      Manual Mode: + windows, keep playing, close at end, error capture
  src/waf.js         WAF block detection and requests-per-minute counter (v1.2)
  src/updater.js     software update from GitHub Releases, backup, rollback (v1.3)
  scripts/launch.js  starts the tool and restarts it after an update (v1.3)
  src/otp.js         fixed / api / manual OTP
  src/sysmon.js      CPU / RAM monitor
  public/index.html  dashboard
  mock-site/         demo OTT site for trying the tool
  scripts/           Windows / Linux start scripts
  results/           reports and screenshots of each run
```

## Version history

- **v2.2**: ⚡ Smooth Mode: chhupi windows drawing nahi karti, GPU use, halki MB ginti aur window check, dashboard sirf badla hua update karta hai, default cap 800 kbps. GitHub Release har version par apne aap banta hai. v2.1 ke sab features waise hi hain.
- **v2.1**: 🪶 Lite Mode (RAM leak fix, video speed cap jo khud badhta hai, halka Chrome, Play ke baad chhoti window, Auto mein images block, RAM guard, dashboard minimize par halka). 🔄 Auto Update (test na chal raha ho tab khud install). v2.0 ke sab features waise hi hain.
- **v2.0**: Desktop software (OTT Tester): Windows Setup.exe, Mac dmg, Linux AppImage/deb. Naye 👤 Accounts (Excel/CSV import-export) aur 🛠 Settings tabs. Windows par Chrome na ho to Edge. Desktop app installer se update hota hai. Zip version aur v1.3 ke sab features waise hi hain.
- **v1.3**: Software Update tab: GitHub Releases se check aur install, backup, rollback, settings merge, auto-restart (naya launcher `scripts/launch.js`). v1.2 ke sab features waise hi hain.
- **v1.2**: WAF Blocked alert (Auto + Manual), Requests/min per IP, Public IP button, Auto Mode mein WAF backoff, Safe Limit Finder, demo site mein nakli WAF. v1.1 ke sab features waise hi hain.
- **v1.1**: Manual Mode jodha gaya:
  - link box + ➕ button, har click par nayi alag window
  - login/OTP user khud karta hai
  - Play ke baad movie kabhi hold nahi hoti, khatam hone par window khud band hoti hai
  - website errors pakadna, label, Show/Close buttons, manual report
  - Auto Mode bilkul pehle jaisa hai.
- **v1.0**: pehla version. Bulk sessions, alag login, OTP (fixed/api/manual), background-play, auto-resume/recovery, DRM check, dashboard, CSV report.
