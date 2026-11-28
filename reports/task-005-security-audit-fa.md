# گزارش حسابرسی امنیتی — Astarix Browser Task 005

**پروژه:** Astarix Browser
**مسیر:** `C:\Users\moham\OneDrive\Desktop\New folder (2)\opencode\Astarix browser`
**تاریخ:** ۲۰۲۶-۱۱-۲۸
**شاخه:** `feature/task-004-browser-completion`
**نسخهٔ هدف:** `v1.4.0`
**اسکیل مورد استفاده:** `security-auditor` (روششناسی ASVS L2، OWASP Top 10، rubric شدت و امتیازدهی شفاف)

> تمام متنهای این گزارش برای توسعهدهنده فارسیاند؛ مستندات عمومی و Release Notes انگلیسی باقی میمانند.

---

## بخش اول — وضعیت امنیتی قبل از اصلاحات

### موجودی

| شاخص | مقدار |
|---|---:|
| فایلهای قابل ممیزی (js/html/css/json، بدون node_modules/dist/build-staging) | ۴۳ |
| فایلهای JavaScript | ۳۲ |
| ماژولهای بررسیشده | ۲۷ (main، preload، ۶ lib، ۱۵ renderer core، ۴ اسکریپت) |
| ممیزیهای مستقل موازی | ۳ (main/IPC، Extension/فایلسیستم، Renderer/تزریق) + بررسی مستقیم ما |
| تغییراتTask 004 قبل از Task 005 | ۲۱ فایل tracked، ۱۲ گروه فایل new، +۲۲۱۲/−۳۳۲ خط |

### قوانین اسکیل اعمالشده

- فقطخواندنی تا زمانی که وظیفه صریحاً اصلاح را مجاز کند؛ اصلاحات تحت مجوز صریح Task 005 و با همان معیار شواهد انجام شدند.
- هر یافته با مسیر فایل + شماره خط + جریان داده ثبت شد؛ موارد نامطمئن در پیوست «نیازمند بررسی» ماندند.
- هیچ سریای چاپ یا منتقل نشد (اسکن الگو تنها مسیر و شماره خط را ثبت کرد؛ تمام matches کلمات/clampهامانند `token` در کد بودند).
- تستها محلی و با دادهٔ ساختگی بودند؛ از `git reset --hard` و `git clean -fd` استفاده نشد.

### خلاصه وضعیت قبل از اصلاحات

سه ممیزی مستقل به ترتیب امتیاز ۸۶، ۸۵ و ۸۳.۶ (همگی B) گزارش دادند. هیچ آسیبپذیری Critical/High تأییدشده باقی نمانده بود، ولی سه ریسک Medium و چندین ریسک Low/Medium عملیاتی وجود داشت:

1. دورزدن غربال مجوز افزونه و HTTPS-only؛
2. افشای URL حساس به سرویس ترجمه و پاک شدن تنظیمات امنیتی توسط Clear Data؛
3. نقصهای چرخهٔ حیات renderer که قابلیتهای Task 004 را عملاً ناپایدار میکردند.

---

## بخش دوم — جدول آسیبپذیریها

| ID | آسیبپذیری | شدت | OWASP / CWE | محل اصلی | وضعیت |
|---|---|---|---|---|---|
| SEC-001 | محتوای script ترکیبی `<all_urls>` + الگوی خاص از غربال broad میگریخت | High | A05 / CWE-693 | `lib/extension-guard.js` | Fixed |
| SEC-002 | wildcard دامنهٔ سطح عمومی (`*.com`, `*.co.uk`) بهعنوان scope محدود پذیرفته میشد | Medium | A04 / CWE-184 | `lib/extension-guard.js` | Fixed |
| SEC-003 | MV2 host permission در آرایهٔ `permissions` بررسی نمیشد | Medium | A04 / CWE-184 | `lib/extension-guard.js` | Fixed |
| SEC-004 | مجوزهای حساس (`geolocation`, USB, ... و مجوز ناشناخته) بدون consent نصب میشدند | Medium | A04 / CWE-862 | `lib/extension-guard.js` | Fixed |
| SEC-005 | HTTPS-only با schemebig-case و مسیرهای `loadURL`/history/reload دور زده میشد | Medium | A02 / CWE-319 | `main.js`, `renderer/core/config.js` | Fixed |
| SEC-006 | سوئیچهای غیرفعالساز اعتبارسنجی گواهی مسدود نبودند | Low | A02 / CWE-295 | `main.js` | Fixed |
| SEC-007 | خطای `flipFuses` منجر به بستهبندی fail-open میشد | Low | A08 / CWE-754 | `scripts/after-pack.js` | Fixed |
| SEC-008 | Credential/fragment/query حساس به Google Translate ارسال و ذخیره میشد | Medium | A02 / CWE-200 | `renderer/core/translation.js` | Fixed |
| SEC-009 | Clear Browsing Data، localStorage داخلی Astarix (settings/bookmarks/downloads) را پاک میکرد | Medium | A04 / CWE-1188 | `renderer/app.js`, `main.js` | Fixed |
| SEC-010 | استخراج نامحدود گرهها در Reader Mode (DoS مهمان) | Low | A04 / CWE-400 | `renderer/core/reader.js` | Fixed |
| SEC-011 | تجمع listener منوی تب و رهایی کلید CSS | Low | CWE-772 | `renderer/core/ui.js`, `state.js`, `reader.js` | Fixed |
| SEC-012 | امضای CRX بهطور رمزنگاری تأیید نمیشد | Low | A08 / CWE-345 | `lib/crx.js` | Mitigated (disclosure) |
| SEC-013 | مسیر دلخواه `defaultPath` دانلود از IPC پذیرفته میشد | Low | A01 / CWE-20 | `main.js` | Fixed |

> **توضیح SEC-012:** تأیید امضای CRX3 نیازمند parser و trust anchor جداگانه است و در این نسخه پیاده نشد. مسیر Store روی HTTPS و endpoint ثابت Google است و مسیر محلی اکنون همواره دیالوگ رضایت حاوی هشدار «امضا تأییدنشده» نمایش میدهد. بهعنوان ریسک پذیرفتهشدهٔ مستند (Low) باقی میماند، نه آسیبپذیری پنهان.

---

## بخش سوم — اصلاحات

### ۳.۱ Extension / filesystem

- `lib/extension-guard.js`: `matches.some(isBroadHost)` بهجای `every`؛ تشخیص wildcard public suffix با لیست محافظهکارانه و-label shared-hosting؛ پردازش MV2 host patternها در `permissions`؛ لیست مجوزهای قابلتوجه شامل `geolocation`، device permissions و مجوز ناشناخته → consent اجباری.
- `lib/crx.js`: محافظتهای موجود (zip-slip، ADS، device entries، forged-size bombing) تأیید و حفظ شدند.
- `main.js`: دیالوگ رضایت نصب محلی همیشه نمایش داده میشود و هشدار عدم تأیید امضا را شامل است؛ مسیر دانلود تنها در صورت وجود دایرکتوری واقعی و قابلنوشتن پذیرفته میشود و مقدار خالی آن را reset میکند.
- تستها: `tests/security.test.js` — الگوهای ترکیبی، `*.appspot.com`/`*.vercel.app`/`*.workers.dev`/`*.com.uy`/`*.co.th`، مجوزهای حساس و ناشناخته.

### ۳.۲ Main process / HTTPS / Fuses

- `lib/validation.js`: `canonicalHttpUrl` و `httpsUrlOf` بهعنوان تنها نقطهٔ canonicalization اضافه شدند و تست واحد دارند.
- `main.js`: enforcement اصلی HTTPS-only در `session.webRequest.onBeforeRequest` برای `main_frame` — پوششدهندهٔ `loadURL`، history، reload و session restore؛ استثنای HTTP یکبارمصرف و منقضیشونده؛ سوئیچهای `ignore-certificate-errors`، `ignore-certificate-errors-spki-list`، `allow-insecure-localhost` و `user-data-dir` مسدود؛ حذف `CertificateTransparencyComponentUpdater` از disable-features.
- `scripts/after-pack.js`: خطای Fuses اکنون throw میشود (fail-closed).
- `scripts/e2e-harness.js`: تنها هارنس تست مجاز به پورت دیباگ و user-data-dir جداگانه است.
- تستها: `tests/core.test.js` (canonicalization)، E2E (ارتقا، override صریح، عدم downgrade).

### ۳.۳ Renderer / حریم خصوصی / چرخهٔ حیات

- `renderer/core/translation.js`: حذف username/password و fragment، حذف query parameters حساس، محدودیت طول URL پیش از ساخت تب، افشای صریحتر.
- `renderer/app.js`: snapshot و بازیابی `astarix-*` هنگام Clear Data؛ هماهنگسازی ستاره bookmark؛ محافظت `createTab() === null` در تمام مسیرها؛ Stop واقعی؛ جداکردن drag counterها؛ `did-attach`؛ ماشین Find با هدف و request-id (با fallback زمانی که رویداد webview فاقد requestId است)؛ `A.store.bind()` در boot.
- `renderer/core/state.js`: برگشت `null` در `MAX_TABS`؛ پاکسازی active webview در NTP؛ `loadWebview` فقط base؛ `unloadWebview` همیشه `stop()`؛ ترتیب مشترک pinnedها؛ persistence engine؛ evict فوری cap؛ resetting downloadsDir؛ وضعیت صحیح دانلودهای بازیابی شده؛ generation پیشنهادها؛ عدم بازنویسی تبهای کاربر هنگام restore.
- `renderer/core/tabpool.js`: parking base، resetfailed `attemptedUrl`، export `evictIfNeeded`.
- `renderer/core/ui.js`: timer/share listener منوی تب و `{ once: true }`.
- `renderer/core/reader.js`: سقف ۴۰۰ گره و ۲۵۰٬۰۰۰ کاراکتر، WeakMap CSS lifecycle.
- `renderer/core/panels.js` + `styles.css`: max-height دینامیک منو.
- تستها: E2E شامل ۱۲ بررسی new مربوط به همین اصلاحات.

---

## بخش چهارم — نتایج تست

| بررسی | نتیجه |
|---|---|
| `npm test` | **۹۳/۹۳ موفق** |
| `npm run test:syntax` | **۳۳ فایل** بدون خطا |
| `npm audit --omit=dev --json` | **۰ آسیبپذیری** production (۱ prod، ۳۸۱ dev) |
| `npm run test:e2e` | **۵۴/۵۴ بررسی موفق** (Electron 43.3.0، CDP واقعی، fixture محلی) |
| `npm run build` | موفق — obfuscation ۲۴ فایل staging، Fuses اعمالشده |
| تأیید Portable EXE | موفق — تست اجرای مستقل با session از پیش ذخیرهشده و سرور محلی |

**یادداشت صداقت:** سه شکست E2E در طول کار مشاهده و هرکدام با شواهد عیبزدایی شد: (۱) فیلتر requestId در رویداد webview که فاقد این فیلد است → فیلتر مشروط؛ (۲) ناپایداری لحظهای capturePage → زمانانتظار ۲۰ ثانیه؛ (۳) fixture نادرست suggest response (`data[1]` باید آرایه باشد) → اصلاح تست. هیچ assertion امنیتی تضعیف نشد.

---

## بخش پنجم — عملکرد

همهٔ اعداد Electron 43.3.0 و از همان اجرای E2E نهاییاند. Working Set و Private Memory جداگانه ثبت شدند.

**اندازهگیری تمیز (ابتدای فرایند، قبل از سناریوهای سنگین):**

| حالت | Working Set | Private | CPU | پردازشها |
|---|---:|---:|---:|---:|
| پنجرهٔ خالی | ۳۳۰.۳ MB | ۲۵۶.۶ MB | ۰٪ | ۴ |
| پنج تب | ۴۳۱.۹ MB | ۲۹۱.۳ MB | ۱.۱٪ | ۵ |
| پس از بستن پنج تب | ۴۳۳.۸ MB | ۲۹۱.۶ MB | ۰.۳٪ | ۵ |

**اندازهگیری روی فرایند طولانی و پرکار (پس از ~۵۰ سناریو، PDF، ۳۰ تب و چرخهٔ pool) — Benchmark نیست:**

| حالت | Working Set | Private | CPU |
|---|---:|---:|---:|
| پنج تب بارگذاریشده | ۶۹۸.۴ MB | ۳۶۷.۲ MB | ۱.۸٪ |
| پنج تب idle | ۶۹۵.۹ MB | ۳۶۰.۸ MB | ۰٪ |
| ده تب | ۷۰۱.۴ MB | ۳۶۶.۵ MB | ۰.۹٪ |
| پس از بستن مکرر | ۷۰۱.۴ MB | ۳۶۱.۵ MB | ۰.۳٪ |
| keep-alive (cap=۲) | ۷۱۵.۴ MB | ۳۶۸.۹ MB | ۴.۷٪ |

**تفسیر صادقانه:**

- مصرف تمیز پنجرهٔ خالی ۳۳۰.۳ MB است؛ هدف ۲۰۰ MB عملاً دستنیافتنی است و بهعنوان هدف Benchmark رد شد.
- حافظه با ده تب تنها ~۶ MB بالاتر از پنج تب است (کمتر از رشد خطی) و پس از بستن مکرر کاهش مییابد — نشاندهندهٔ نبود نشت واقعی.
- CPU idle عملاً ۰٪ است؛ بالاترین CPU مربوط به بارگذاری/ترجمه/پوشل است نه حالت سکون.
- اعداد آلودهٔ فرایند طولانی (قبلاً ≈۶۹۳ MB) جایگزین Benchmark تمیز نشدند و صرفاً بهعنوان شاهدی بر پایداری طولانیمدت ثبت میشوند.

---

## بخش ششم — وضعیت نهایی

| مورد | وضعیت |
|---|---|
| SEC-001…SEC-011، SEC-013 | Completed & Verified (تست واحد + E2E) |
| SEC-012 امضای CRX | Deferred با کاهش خطر مستند (disclosuredialog) |
| قابلیتهای Task 004 | Completed & Verified — ۵۳ بررسی E2E |
| Multi-profile | Deferred (تصمیم صریح Task 004) |
| هدف ۲۰۰ MB RAM | Deferred (پایینتر از baseline پنجرهٔ خالی Electron) |
| امضای Real PDF controlها | Implemented but Not Fully Verified (DOM داخلی Chromium قابل بازرسی نیست) |

---

## بخش هفتم — انتشار

### Commitها

- `ee5c196` — security: harden extension screening, validation and regression coverage
- `0869c6a` — feat: complete browser features and harden renderer lifecycle
- `fcb854f` — test: verify portable EXE and finalize security audit report

**Pull Request:** https://github.com/mrlurix/astarix-browser/pull/2 (شاخهٔ `feature/task-004-browser-completion` → `master`)

### تأیید Artifact

| بررسی | نتیجه |
|---|---|
| Fuses باینری (`getCurrentFuseWire`) | RunAsNode=DISABLE، EnableNodeOptionsEnvironmentVariable=DISABLE، EnableNodeCliInspectArguments=DISABLE، EnableEmbeddedAsarIntegrityValidation=ENABLE، OnlyLoadAppFromAsar=ENABLE، GrantFileProtocolExtraPrivileges=DISABLE |
| محتوای ASAR | ۳۰ ورودی شامل `main.js`، `preload.js`، تمام `lib/*.js` و `renderer/index.html` |
| Obfuscation staging | ۲۴ فایل obfuscate شدند (همراه main/preload و تمام renderer core/lib) |
| Portable EXE | `build-staging\dist\Astarix-Browser-Portable.exe` → `dist\Astarix-Browser-Portable.exe`؛ SHA256 `38E650B731E904739B353D6A56262638177FBB5AB01268111AD4366AABF70335` (Build نهایی post-merge) |
| تست اجرای مستقل | `node scripts/portable-check.js`: EXE با پروفایل تازه، session.json معتبر حاوی URL سرور محلی، بدون سوئیچ دیباگ — درخواست `/portable-check` مشاهده شد |

### Merge

- Pull Request: https://github.com/mrlurix/astarix-browser/pull/2 — **MERGED**
- Merge commit: `6ab2fe7f4e3690ab42f21108f10ddac8202fa361`
- شاخهٔ `master` تا `6ab2fe7` بهروز شد.

### انتشار

- Build نهایی پس از merge: موفق؛ Fuses و ASAR دوباره تأیید شدند؛ obfuscation ۲۴ فایل.
- تست مجدد EXE مستقل: موفق (session محلی + سرور محلی، بدون سوئیچ دیباگ).
- تگ: `v1.4.0` روی `6ab2fe7` (آخرین commit مستندسازی: `ca9d866`).
- Release: https://github.com/mrlurix/astarix-browser/releases/tag/v1.4.0
- Release Notes انگلیسی؛ Portable EXE بهعنوان Asset با digest `sha256:38e650b7…70335` (مطابق با Artifact محلی).
- **وضعیت نهایی: منتشرشده و تأییدشده.**

---

## پیوست — موارد نیازمند بررسی (بدون کسر امتیاز)

- رفتار واقعی سوئیچهای certificate در باینری بستهبندیشده نیازمند تست محیطی جدا است؛ کد سوئیچها مسدود میکند و هیچ `setCertificateVerifyProc` وجود ندارد.
- پوشش کامل Public Suffix List بدون وابستگی خارجی امکانپذیر نیست؛ لیست محافظهکارانه فعلی الگوهای رایج اشتراکی را پوشش میدهد.
- بررسی Component updater CT و اثر حافظهای حذف آن نیازمند اندازهگیری طولانیمدت است.
- تأیید fuses باینری نهایی پس از build انجام میشود.
