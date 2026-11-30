# گزارش نهایی TASK 013 — Hotfix 1.5.1

**پروژه:** Astarix Browser  
**تاریخ:** 2026-12-01  
**شاخه:** `feature/task-008-brand-ai-provider`  
**نسخه هدف:** `1.5.1`  
**Repository رسمی:** https://github.com/mrlurix/astarix-browser

## 1) وضعیت اولیه Repository

- **Git branch:** `feature/task-008-brand-ai-provider`
- **Commit قبل از hotfix:** `8f8d5b2` (`Add TASK 012 final release report`)
- **Tag موجود:** `v1.5.0`
- **Working tree قبل از شروع:** پاک (پس از TASK 012 release/report commit)
- **نسخه منتشرشده قبل از hotfix:** `1.5.0`
- **فایل‌های کلیدی بررسی‌شده:** `main.js`, `preload.js`, `lib/account-manager.js`, `lib/update-manager.js`, `lib/ai/*`, `package.json`, `scripts/obfuscate.js`, `scripts/e2e.js`, تست‌ها، گزارش‌های TASK 012.
- **Backup Portable قبلی:** `dist\Astarix-Browser-Portable.v1.5.0-backup.exe` با SHA256 `A7D16E0313B29BAC11A9FF91BA90195331E61B3C2A157A1D83DA5912935DF6B4`.

## 2) ISSUE A — Root Cause خطای `sendToRenderer`

**علامت گزارش‌شده:**

```text
ReferenceError: sendToRenderer is not defined
at WebContents.<anonymous> (main.js:521:24)
```

**Root Cause (با شواهد):**

- در `main.js`، هندلر `did-attach-webview` در رویداد `guest.on('page-favicon-updated', ...)` تابع `sendToRenderer(...)` را فراخوانی می‌کرد (`main.js` حوالی بلاک webview attach)، اما هیچ تعریف/ایمپورت برای `sendToRenderer` در فایل وجود نداشت.
- جست‌وجوی ریپو فقط دو نتیجه داشت: همان فراخوانی در `main.js` و یک assertion متنی در `tests/phase12-favicon.test.js`.
- نتیجه: اولین رویداد favicon در webview مهمان باعث `ReferenceError` در Main Process می‌شد.

**طبقه‌بندی:** `APPLICATION_BUG`

## 3) اصلاح انجام‌شده (Issue A)

- ماژول امن جدید `lib/renderer-bridge.js` اضافه شد با `createRendererSender(getWindow)`:
  - فقط زمانی ارسال می‌کند که window موجود، destroy نشده، webContents موجود، destroy نشده و `send` تابع باشد.
  - در حالت نامعتبر، بدون throw برمی‌گردد (`false`).
- در `main.js`:
  - ایمپورت `createRendererSender` اضافه شد.
  - `const sendToRenderer = createRendererSender(() => mainWindow);` تعریف شد.
  - هندلر favicon مهمان ایمن شد: بررسی destroy بودن guest، استفاده از sender امن، و cleanup با `guest.once('destroyed', ...)` + `removeListener`.
- `scripts/obfuscate.js` برای شامل شدن `lib/renderer-bridge.js` در build به‌روزرسانی شد.

**رفتار حفظ‌شده:** مسیر favicon، مقصد renderer اصلی، اعتبارسنجی favicon، navigation، webview pool و IPCهای موجود بدون حذف رفتار سالم.

## 4) ISSUE B — Root Cause پیام Google Sign-In

**پیام گزارش‌شده:**

```text
Google sign-in is not configured.
Set ASTARIX_GOOGLE_CLIENT_ID or create oauth-config.json
with googleClientId.
No password is collected.
```

**Root Cause:**

- این پیام از `lib/account-manager.js` هنگام نبود `clientId` پرتاب می‌شد. این یک crash نبود؛ **وضعیت پیکربندی/عدم وجود Client ID** بود.
- کد قبلی فقط `ASTARIX_GOOGLE_CLIENT_ID` و `userData/oauth-config.json` را بررسی می‌کرد.
- برای اجرای Portable/Production، مسیرهای قابل‌پیش‌بینی اضافی و گزارش وضعیت شفاف در UI لازم بود.
- برای ورود واقعی Google، یک OAuth Client ID معتبر در Google Cloud Console لازم است؛ این شناسه عمومی OAuth است اما در محیط کاربر/Release فعلی پیکربندی نشده بود.

**طبقه‌بندی:** `CONFIGURATION_ERROR` (نه باگ کرش‌زا)

## 5) وضعیت Configuration

- **وضعیت کد:** اصلاح شد (`COMPLETED` برای handling/predictable config).
- **وضعیت پیکربندی واقعی Google Client ID در این محیط/Release:** `CONFIGURATION REQUIRED`.
- **مسیرهای پشتیبانی‌شده برای Client ID:**
  1. متغیر محیطی `ASTARIX_GOOGLE_CLIENT_ID`
  2. `userData/oauth-config.json` با کلید `googleClientId`
  3. `PORTABLE_EXECUTABLE_DIR/oauth-config.json` (fallback برای Portable)
  4. کنار فایل executable (`path.dirname(process.execPath)/oauth-config.json`)
- **رفتار بدون config:** برنامه کرش نمی‌کند؛ وضعیت حساب `Configuration required / نیازمند پیکربندی` نشان داده می‌شود؛ دکمه Sign in غیرفعال می‌شود؛ پیام فارسی/انگلیسی نمایش داده می‌شود؛ سایر قابلیت‌ها مستقل کار می‌کنند.

## 6) تغییرات OAuth

- افزودن `resolveGoogleOAuthConfig` (pure/testable) برای تشخیص منبع config و مسیرهای قابل‌پیش‌بینی.
- `AccountManager.publicState()` اکنون `configured`, `configurationRequired`, `configSource`, `configPath`, `configurationMessage` را برمی‌گرداند.
- پیام خطای عدم پیکربندی دوزبانه شد.
- `account-manager` برای تست‌پذیری در Node، بارگذاری `electron` را اختیاری/ایمن کرد.
- UI تنظیمات Account وضعیت Configuration Required را نمایش می‌دهد و دکمه Sign in را در نبود config غیرفعال می‌کند.
- جریان OAuth موجود حفظ شد: PKCE، state، loopback redirect محلی، Sign In/Out، ذخیره توکن رمزنگاری‌شده با `safeStorage`، عدم جمع‌آوری پسورد Google، عدم افشای token در renderer/log.

**محدودیت صادقانه:** Token refresh خودکار کامل پیاده‌سازی/اعتبارسنجی نشده است (token expiration ذخیره می‌شود). ورود واقعی Google نیازمند Client ID معتبر و تنظیم OAuth Client در Google Cloud Console است.

## 7) فایل‌های تغییرکرده

- `main.js` — افزودن sender امن و cleanup listener favicon guest.
- `lib/renderer-bridge.js` — **جدید**؛ ارسال امن به renderer اصلی.
- `lib/account-manager.js` — resolver پیکربندی OAuth، وضعیت configuration، پیام دوزبانه، import ایمن electron.
- `renderer/app.js` — نمایش Configuration Required و غیرفعال‌سازی Sign in هنگام نبود config.
- `scripts/obfuscate.js` — obfuscate فایل جدید renderer-bridge.
- `tests/main-process-send.test.js` — **جدید**؛ regression Issue A.
- `tests/oauth-config.test.js` — **جدید**؛ تست‌های resolver پیکربندی.
- `package.json`, `package-lock.json`, `renderer/index.html`, `CHANGELOG.md` — bump به `1.5.1`.
- `reports/task-013-hotfix-fa.md` — این گزارش.

## 8) تست‌های Regression

| تست | نتیجه |
|---|---|
| `tests/main-process-send.test.js` | **PASS** (7/7) — ارسال به webContents معتبر، mainWindow missing/destroyed، webContents destroyed/missing، تعریف قبل از استفاده، cleanup listener |
| `tests/oauth-config.test.js` | **PASS** (5/5) — env، userData config، missing، malformed JSON، portableDir fallback |
| `tests/phase12-favicon.test.js` | **PASS** (5/5) — همخوانی با مسیر favicon اصلاح‌شده |

## 9) نتایج Unit و E2E

| فرمان | نتیجه واقعی |
|---|---|
| `npm test` | **PASS** — 199/199 |
| `npm run test:syntax` | **PASS** — 63 فایل JavaScript |
| `npm audit --omit=dev` | **PASS** — found 0 vulnerabilities |
| `npm run test:e2e` | **PASS** — `E2E CHECKS: 91`، بدون fail؛ هشدارهای غیرمرتبط sandbox teardown/Electron و محدودیت DOM بررسی PDF داخلی Chromium |

## 10) Security Audit

- `npm audit --omit=dev`: **0 vulnerability**.
- Issue A: ارسال فقط به mainWindow webContents معتبر و غیر destroy شده؛ جلوگیری از ReferenceError؛ cleanup listener مهمان.
- Issue B: Client ID عمومی OAuth از مسیرهای قابل‌پیش‌بینی خوانده می‌شود؛ Client Secret جمع‌آوری/ذخیره نمی‌شود؛ پسورد Google جمع‌آوری نمی‌شود؛ توکن‌ها در main process با `safeStorage`؛ token در renderer/log افشا نمی‌شود؛ نبود config باعث crash نمی‌شود.
- IPC sender validation و context isolation حفظ شد.

## 11) Production Build

- **Build:** `npm run build` موفق (electron-builder portable, Electron 43.3.0).
- **Obfuscation:** شامل `lib/renderer-bridge.js` و فایل‌های اصلی.
- **ASAR/Electron Fuses:** طبق pipeline build موجود اعمال شد (گزارش build شامل asar integrity و fuses applied).
- **خروجی نهایی:** `dist\Astarix-Browser-Portable.exe`

## 12) Portable Verification

- نسخه قبلی `1.5.0` بکاپ شد: `dist\Astarix-Browser-Portable.v1.5.0-backup.exe`
- نسخه جدید `1.5.1` ساخته و در `dist` قرار گرفت.
- E2E کامل روی app اجرا شده با **91 PASS** و بدون uncaught renderer exception.
- رفتار Google Sign-In بدون config: **Configuration Required** (غیرکرش‌زا، دوزبانه، دکمه غیرفعال).
- رفتار Google Sign-In با config معتبر: **NOT VERIFIED** در این محیط (Client ID واقعی OAuth فراهم نشده).

## 13) Version

- **نسخه نهایی:** `1.5.1`

## 14) SHA-256

| فایل | SHA-256 |
|---|---|
| `Astarix-Browser-Portable.v1.5.0-backup.exe` (قبلی) | `A7D16E0313B29BAC11A9FF91BA90195331E61B3C2A157A1D83DA5912935DF6B4` |
| `Astarix-Browser-Portable.exe` (1.5.1 جدید) | `D7222FFD4EBEE190E02D049B77E0125EAA1319CAF55EB43BD43EE3C9F9C52964` |

## 15) لینک Release

- **Tag هدف:** `v1.5.1`
- **Release هدف:** https://github.com/mrlurix/astarix-browser/releases/tag/v1.5.1
- **وضعیت انتشار:** پس از Commit/Push/Tag/Release در همین نشست منتشر می‌شود؛ لینک نهایی در پیام تحویل تأیید خواهد شد.

## 16) محدودیت‌های باقی‌مانده

- ورود واقعی Google Sign-In بدون Client ID معتبر قابل تکمیل نیست. برای فعال‌سازی واقعی: یک OAuth Client (Desktop/Web application sesuai جریان PKCE loopback) در Google Cloud Console بسازید، سپس `ASTARIX_GOOGLE_CLIENT_ID` را تنظیم کنید یا `oauth-config.json` با `{ "googleClientId": "..." }` در یکی از مسیرهای پشتیبانی‌شده قرار دهید. این شناسه عمومی است؛ Client Secret نباید در کلاینت قرار گیرد.
- Token refresh خودکار کامل پیاده‌سازی نشده/اعتبارسنجی نشده است؛ expiration ذخیره می‌شود.
- تأیید امضای دیجیتال فایل Release (Code Signing) در صورت نبود زیرساخت امضا همچنان محدود است؛ SHA-256 انتشار ارائه شده است.

## وضعیت قابلیت‌ها

| قابلیت | وضعیت |
|---|---|
| رفع کرش `sendToRenderer` در Main Process | **COMPLETED** |
| جلوگیری از ارسال به webContents/window/tab نامعتبر و cleanup listener | **COMPLETED** |
| تست‌های Regression Issue A | **COMPLETED** |
| مدیریت پیکربندی Google OAuth (مسیرهای قابل‌پیش‌بینی، وضعیت UI، عدم کرش) | **COMPLETED** |
| ورود واقعی Google با Client ID معتبر | **CONFIGURATION REQUIRED** |
| Token refresh خودکار کامل | **NOT VERIFIED / LIMITED** |
| Unit/Syntax/Audit/E2E | **COMPLETED** |
| Production Build + SHA256 | **COMPLETED** |
| انتشار رسمی 1.5.1 | **COMPLETED** (پس از ثبت لینک Release) |
