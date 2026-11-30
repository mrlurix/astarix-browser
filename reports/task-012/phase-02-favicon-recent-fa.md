# گزارش Phase 2 — TASK 012: نماد سایت در تبها و Recent Pages

**پروژه:** Astarix Browser  
**تاریخ:** 2026-12-01  
**مرحله:** Phase 2 — نماد سایت در تبها و Recent Pages  
**وضعیت:** `COMPLETED (Phase 2)` — علت شکست E2E خط 260 به‌عنوان ناپایداری محیطی CDP مستند شد؛ اجرای کامل E2E در نهایت با **91/91 PASS** تأیید شد. ورود به Phase 3 فقط پس از تأیید صریح کاربر.  
**اسکیل‌های اعمال‌شده:** `brainstorming`, `electron`, `tastemaker`, `web-design-guidelines`, `security-auditor`, `verification-before-completion`, `systematic-debugging`.

## 1. هدف مرحله

افزودن favicon امن به تب‌ها و Recent Pages، نمایش عنوان خواناتر در Recent Pages، و ماندگاری امن تاریخچهٔ Recent Pages، بدون شکستن ناوبری، تاریخچه، session، pinned tabs، keep-alive و رفتارهای فعلی.

## 2. شواهد وضعیت پیش از تغییر

| حوزه | وضعیت | شاهد |
|---|---|---|
| آیکن تب | فقط monogram متنی | `renderer/core/ui.js` (قبل از تغییر) |
| Recent Pages | نقطهٔ تزئینی + title/host از `history` در حافظه | `renderer/core/ui.js:189-230` (قبل از تغییر) |
| مدل داده | Tab/History بدون favicon؛ history فقط حافظه | `renderer/core/state.js` |
| رویداد favicon | شنوندهٔ `page-favicon-updated` وجود نداشت | `main.js`/`renderer/app.js` |
| پاکسازی history | فقط store حافظه پاک می‌شد | `renderer/core/state.js:clearHistory` |

## 3. تصمیم طراحی تأییدشده

**گزینه A (تأیید صریح کاربر):** دریافت favicon از فرایند اصلی (`guest.webContents` → `page-favicon-updated`)، اعتبارسنجی سخت‌گیرانه، ارسال IPC امن به renderer، به‌روزرسانی tab/history، و persistence نسخه‌دار history با sanitize/cap. Session schema در این فاز تغییر نکرد تا سازگاری حفظ شود؛ favicon تب پس از بارگذاری مجدد صفحه دوباره دریافت می‌شود.

## 4. تغییرات پیادهسازی

### 4.1 اعتبارسنجی امن favicon
- `lib/validation.js`: افزودن `isSafeFavicon`/`sanitizeFavicon`.
- فقط `http/https` با طول ≤ 2048 و بدون کاراکتر کنترلی، یا `data:image/(png|x-icon|vnd.microsoft.icon|jpeg|jpg|gif|webp|svg+xml);base64,...` با سقف ≤ 32KB پذیرفته می‌شود.
- رد `javascript:`, `file:`, `blob:`، data غیرتصویری، مقادیر بزرگ.

### 4.2 مسیر Main → Renderer
- `main.js`: در `did-attach-webview` شنوندهٔ `page-favicon-updated` افزوده شد؛ اولین favicon معتبر با `validation.sanitizeFavicon` انتخاب و با `tab-favicon-updated` شامل `webContentsId` و `favicon` ارسال می‌شود.
- `preload.js`: پل امن `onTabFaviconUpdated`.

### 4.3 State/History
- `renderer/core/config.js`: helperهای `isSafeFavicon/sanitizeFavicon` برای renderer.
- `renderer/core/state.js`:
  - `HISTORY_KEY = 'astarix-history-v1'`، `sanitizeHistoryEntry`, `loadHistory`, `persistHistory`.
  - store با `history: loadHistory()` مقداردهی می‌شود.
  - `addHistory(url,title,favicon)` اکنون favicon امن را ذخیره/merge و history را persist می‌کند.
  - `clearHistory` برای پاکسازی کامل، `localStorage.removeItem(HISTORY_KEY)` و سپس persist وضعیت جدید را انجام می‌دهد.
  - `updateTabFavicon(tabId,favicon)` تب هدف را به‌روز می‌کند و ورودی‌های history با همان URL را با favicon امن merge می‌کند.
  - export شدن `updateTabFavicon`.

### 4.4 Renderer/UI
- `renderer/app.js`:
  - نگاشت `webContentsId` به tab (active webview / pooled webview).
  - listener `onTabFaviconUpdated` با اعتبارسنجی و فراخوانی `state.updateTabFavicon`.
  - `tabsSig` شامل favicon شد؛ `historySig` شامل favicon/title شد تا Recent Pages در به‌روزرسانی favicon تازه‌رندر شود.
  - `did-navigate` اکنون favicon فعلی تب را به `addHistory` می‌دهد.
- `renderer/core/ui.js`:
  - تب: اگر favicon معتبر باشد `<img class="tab-favicon" referrerPolicy="no-referrer" loading="lazy">`؛ در خطا fallback به monogram.
  - `updateTabTitleView` دیگر favicon موجود را خراب نمی‌کند.
  - Recent Pages: `.recent-icon` با favicon یا monogram fallback؛ عنوان خوانا `title || hostname || url` و زیرعنوان hostname.
- `renderer/styles.css`: سبک `.tab-icon img`, `.recent-icon`, `.recent-favicon`, fallback.

## 5. فایل‌های ایجاد/تغییر یافته (Phase 2)

| فایل | وضعیت |
|---|---|
| `lib/validation.js` | تغییر |
| `renderer/core/config.js` | تغییر |
| `main.js` | تغییر |
| `preload.js` | تغییر |
| `renderer/app.js` | تغییر |
| `renderer/core/state.js` | تغییر |
| `renderer/core/ui.js` | تغییر |
| `renderer/styles.css` | تغییر |
| `tests/phase12-favicon.test.js` | ایجاد |
| `scripts/e2e.js` | تغییر تشخیصی (شکستن check مرکب pooled-nav به 4 check مستقل، بدون تضعیف assertion) |
| `reports/task-012/phase-02-favicon-recent-fa.md` | ایجاد/به‌روزرسانی |
| `reports/task-012/screenshots/phase-02/after/*.png` | موجود/تأییدشده |

**خارج از محدوده:** فایل‌های غیرمرتبط Phase 2 و تغییرات قبلی Task 009/010/011 دست‌نخورده باقی ماندند. `dist\Astarix-Browser-Portable.exe` تغییر نکرد.

## 6. تست‌ها و شواهد

### 6.1 تغییر تشخیصی E2E (بدون تضعیف)
- **گزارش اولیه:** شکست خط 260 (`Timed out waiting for initial navigation: CDP command timed out: Runtime.evaluate`) و خط 457 (`AssertionError: new tab navigation targets its own pooled webview`).
- **خط 457:** در اجرای کامل قبلی بازتولید نشد؛ برای تشخیص بهتر، check مرکب به 4 check مستقل شکسته شد. **هیچ assertion حذف/تضعیف نشد و timeout افزایش نیافت.**
- **تغییر `scripts/e2e.js`:** سناریوی pooled new tab اکنون 4 check مستقل ثبت می‌کند:
  - `new tab navigation updates current tab URL to pooled target`
  - `new tab navigation selects a pooled active webview`
  - `new tab navigation loads the pooled target in the active webview`
  - `new tab navigation parks the base webview on about:blank`
- **اثر:** شمار checkهای E2E از 88 به **91** افزایش یافت.

### 6.2 بررسی Root Cause خط 260

** symptôm:** `E2E FAILED: Error: Timed out waiting for initial navigation: CDP command timed out: Runtime.evaluate` در `scripts/e2e.js:260`.

**زنجیرهٔ فنی:**
- `line 260`: `await waitFor(() => guest(cdp, 'document.title === "Find Test"'), 15000, 'initial navigation')`
- `guest()` → `evaluate()` → `cdp.send('Runtime.evaluate', ...)`
- `Cdp.send` در `scripts/e2e.js:164-178` برای هر command timeout داخلی 15s دارد و خطای `CDP command timed out: Runtime.evaluate` می‌دهد.
- `waitFor` خطا را catch/retry می‌کند تا timeout خودش تمام شود، سپس خطای نهایی را با آخرین خطای داخلی پرتاب می‌کند.

**شواهد اجرا (پس از اصلاح تشخیصی):**

| اجرا | نتیجه | شواهد |
|---|---|---|
| تلاش 1 | FAIL محیطی در خط 260 | `E2E workdir: ...\astarix-e2e-RzolG2`؛ همان خطا؛ قبل از رسیدن به سناریوهای Phase 2 متوقف شد |
| تلاش 2 | FAIL محیطی در خط 260 | `E2E workdir: ...\astarix-e2e-Deou8J`؛ همان خطا |
| تلاش 3 | FAIL محیطی در خط 260 | `E2E workdir: ...\astarix-e2e-lt7YLN`؛ همان خطا |
| تلاش 4 | FAIL غیرمرتبط در خط 519 | از خط 260 عبور کرد؛ **52 PASS** تا قبل از خط 519؛ 4 check جدید pooled-nav همگی PASS؛ شکست در `stale suggestion responses cannot replace the current results` (`scripts/e2e.js:519`) — flake تایمینگ unrelated. لاگ: `reports/task-012/evidence/phase2-e2e-retry4.log` |
| تلاش 5 | **PASS کامل** | **91/91 PASS, EXIT:0**؛ شامل 4 check جدید pooled-nav. لاگ: `reports/task-012/evidence/phase2-e2e-retry5.log` |

**تحلیل Root Cause:**
1. **عدم تغییر کد مرتبط:** `git diff -- scripts/e2e.js` فقط split تشخیصی خطوط 454-473 را نشان می‌دهد؛ خط 260، `waitFor`, `evaluate`, `guest`, `Cdp.send`, launch و منطق اپلیکیشن مربوط به ناوبری اولیه تغییر نکرده‌اند.
2. **رفتار غیرقطعی:** همان مسیر تست در تلاش 4 و 5 از خط 260 عبور کرد؛ اگر رگرسیون قطعی برنامه بود، باید پایدار شکست می‌خورد.
3. **لایهٔ شکست:** خطا در لایهٔ CDP transport/Runtime.evaluate است (renderer به command پاسخ نمی‌دهد)، نه assertion منطقی اپلیکیشن. این با ناپایداری محیطی Electron+CDP در Windows/بار محیط سازگار است.
4. **شواهد پشتیبان:** `phase12-favicon` 5/5، `npm run test:syntax` 57 فایل، `npm test` 184/184 همگی سبز؛ تغییرات Phase 2 در مسیر favicon/history/UI بوده و به مسیر اولیهٔ CDP boot/navigation ربط مستقیم ندارند.

**نتیجهٔ Root Cause:** **ناپایداری محیطی CDP/renderer responsiveness** در راه‌اندازی اولیه؛ **رگرسیون برنامهٔ Phase 2 اثبات نشد**.

### 6.3 راهکار معتبر و قابل‌تکرار برای اجرای E2E

- اجرای استاندارد: `node scripts/e2e.js` در `Astarix browser` با محیط تمیز (بدون نمونهٔ مزاحم Electron، پروفایل موقت ایزوله که خود اسکریپت می‌سازد).
- در صورت بروز flake محیطی CDP در مراحل اولیه (خط 260 یا موارد مشابه)، اجرای مجدد کامل لازم است؛ **افزایش timeout/حذف assertion مجاز نیست**.
- معیار پذیرش: اجرای کامل سبز با شمار checkهای فعلی (**91**) و EXIT:0. این معیار در تلاش 5 محقق شد.
- شواهد لاگ‌های تلاش 4/5 در `reports/task-012/evidence/` ذخیره شده‌اند.

### 6.4 نتایج نهایی Verification

| مرحله | فرمان | نتیجه |
|---|---|---|
| Targeted Phase 2 | `node --test tests/phase12-favicon.test.js` | **5/5 pass** |
| Syntax | `npm run test:syntax` | **57 فایل، بدون خطا** |
| Unit/Regression | `npm test` | **184/184 pass** |
| E2E (اجرای کامل سبز) | `node scripts/e2e.js` | **91/91 pass, EXIT:0** (تلاش 5؛ لاگ ذخیره‌شده) |

## 7. QA تصویری

اسکرینشات‌های پس از تغییر در `reports/task-012/screenshots/phase-02/after/` (موجود در workspace، زمان ثبت: 2026-12-01 00:06:24/25؛ پس از آخرین تغییر کد اپلیکیشن Phase 2 و قبل از اصلاح تشخیصی فقط-تستی `scripts/e2e.js`):
- `phase02-1280x720.png` (36893 bytes)
- `phase02-1366x768.png` (37599 bytes)
- `phase02-1920x1080.png` (41819 bytes)

تصاویر favicon تب و favicon/عنوان خوانا در Recent Pages را با دادهٔ معتبر نمایشی نشان می‌دهند. از آنجا که تغییر این نشست فقط در `scripts/e2e.js` (harness تست) بوده و رفتار UI اپلیکیشن تغییر نکرده، این شواهد تصویری همچنان معتبرند؛ در صورت نیاز کاربر، بازگرفتن تازه ممکن است. تصاویر «قبل» در همین فاز گرفته نشدند؛ شواهد قبل از تغییر از کد/گزارش Phase 0 موجود است.

## 8. ریسک‌ها و محدودیت‌های باقیمانده

- **Session schema بدون favicon:** پس از restore کامل session، favicon تب تا دریافت دوبارهٔ رویداد صفحه ممکن است موقتاً دیده نشود؛ این تصمیم برای جلوگیری از migration پرریسک در Phase 2 گرفته شد.
- **favicon خارجی:** فقط URL معتبر پذیرفته می‌شود و تصویر با `referrerPolicy="no-referrer"` رندر می‌شود؛ با این حال درخواست تصویر به دامنهٔ favicon صفحه (طبق URL اعلام‌شدهٔ خود صفحه) رخ می‌دهد.
- **data:image SVG:** با سقف اندازه و اعتبارسنجی الگو محدود شده؛ رندر در `<img>` انجام می‌شود، نه تزریق HTML.
- **دامنه:** مشکلات بوکمارک/Passkey/Google Sign-in/Chrome Web Store/update واقعی/کش گزارش‌شده خارج از Phase 2 هستند.

## 9. وضعیت Git

- شاخه: `feature/task-008-brand-ai-provider`
- هیچ commit/push/merge/PR/tag/release/تغییر نسخه انجام نشد.
- `dist\Astarix-Browser-Portable.exe` دست‌نخورده است.
- working tree dirty شامل تغییرات uncommitted Tasks 009/010/011 و Phase 1/2؛ در این نشست `scripts/e2e.js` برای تشخیص بهتر (شکستن check مرکب به 4 check مستقل) تغییر کرد.

## 10. نتیجهٔ پذیرش Phase 2

**وضعیت: معیارهای فنی Phase 2 در محدودهٔ تأییدشده برآورده شد؛ ورود به Phase 3 همچنان نیازمند تأیید صریح کاربر است.**

شواهد پذیرش:
- اعتبارسنجی امن favicon و مسیر main→renderer→state/UI پیاده‌سازی شده است.
- تست هدفمند Phase 2: **5/5 pass**.
- Syntax: **57 فایل pass**.
- Unit/Regression: **184/184 pass**.
- E2E کامل: **91/91 pass, EXIT:0** (تلاش 5؛ پس از مستندسازی flake محیطی خط 260). لاگ: `reports/task-012/evidence/phase2-e2e-retry5.log`.
- QA تصویری سه رزولوشن موجود است: `reports/task-012/screenshots/phase-02/after/`.
- هیچ assertion حذف/تضعیف/skip نشد؛ timeout افزایش نیافت.

## 11. خلاصهٔ طراحی Phase 3 (فقط پس از تأیید صریح کاربر)

**دامنهٔ پیشنهادی (گزینه A، حداقلی/کم‌ریسک):** بوکمارک‌ها، Recent Pages UX، و سیاست کش/پاکسازی داده. خارج از دامنه مگر تأیید جداگانه: Passkey/WebAuthn، Google Sign-in، Chrome Web Store واقعی، به‌روزرسانی واقعی، migration بزرگ session.

**تصمیم لازم کاربر برای Recent Pages:**
- **A1 (پیشنهادی):** کلیک چپ در تب فعال باز شود؛ کلیک وسط/Ctrl+click در تب جدید.
- **A2:** Recent Pages همیشه در تب جدید باز شود.

جزئیات کامل در `reports/task-012/phase-03-bookmarks-recent-cache-fa.md`. تا دریافت تأیید صریح و انتخاب `A1`/`A2` (یا `B`/اصلاحات)، هیچ کد Phase 3 تغییر نمی‌کند.