# گزارش ممیزی اولیه — Task 005

**پروژه:** Astarix Browser
**مسیر:** `C:\Users\moham\OneDrive\Desktop\New folder (2)\opencode\Astarix browser`
**تاریخ:** ۲۰۲۶-۱۱-۲۸
**شاخهٔ فعال:** `feature/task-004-browser-completion`
**HEAD:** `7ecded0` (همان آخرین commit شناختهشده و محل تگ `v1.3.1` در remote)
**هدف نسخه:** `v1.4.0`

## ۱. قوانین و روششناسی ممیزی

اسکیل `security-auditor` قبل از هرگونه تغییری بارگذاری و روششناسی آن اعمال شد:

- ممیزی بهصورت **فقطخواندنی** تا زمانی که کاربر صریحاً اصلاح را مجاز کند؛ اجازهٔ اصلاح در متن Task 005 (بخشهای ۵، ۶، ۷ و ۱۲) صریحاً وجود دارد، بنابراین اصلاحات تحت همین مجوز و با همان معیار شواهد انجام میشوند.
- هر یافته فقط در صورتی ثبت میشود که **مسیر فایل + شماره خط + جریان دادهٔ قابلردیابی** داشته باشد؛ موارد نامطمئن به پیوست «نیازمند بررسی» منتقل میشوند.
- هیچ سری بهطور کامل چاپ یا در URL/log قرار نخواهد گرفت؛ در صورت کشف، فقط نوع و محل آن ثبت و مقدار ماسک میشود.
- تستها محلی، غیرمخرب و با دادهٔ ساختگی هستند؛ از `git reset --hard`، `git clean -fd` و حذف تغییرات کاربر استفاده نشده است.
- تمام گزارشها و پیامها به فارسی، مستندات عمومی و Release Notes به انگلیسی.

## ۲. موجودی و ساختار

| شاخص | مقدار |
|---|---:|
| فایلهای قابل ممیزی (js/html/css/json، بدون node_modules/dist/build-staging) | ۴۳ |
| فایلهای JavaScript | ۳۲ |
| فایلهای tracked تغییریافته | ۲۱ |
| ورودیهای untracked/new | ۱۲ گروه (`tests/`, `reports/`, `scripts/`, ماژولهای new lib/renderer, `CHANGELOG.md`) |
| جمع تغییرات tracked | +۲۲۱۲ / −۳۳۲ خط |

**ماژولهای new Task 004:** `lib/adblock.js`, `lib/bookmarks.js`, `lib/session-store.js`, `lib/updater.js`, `lib/validation.js`, `renderer/core/bookmark-io.js`, `renderer/core/reader.js`, `renderer/core/tabpool.js`, `renderer/core/translation.js`, `scripts/check-syntax.js`, `scripts/e2e-harness.js`, `scripts/e2e.js`.

**نقاط ورود و سطوح حمله:** `main.js` (IPC، ناوبری، دانلود، extension، session، screenshot، update)، `preload.js` (پل محدود renderer)، `renderer/app.js` + `renderer/core/*` (DOM، webview، state)، `lib/crx.js` + `lib/store-client.js` + `lib/extension-guard.js` (نصب افزونه)، شبکه (EasyList، Google Store، GitHub release، Google Translate)، فایلسیستم (`userData`، دانلود، bookmark، session/CRX).

## ۳. وضعیت تستها قبل از اصلاحات Task 005

| بررسی | نتیجه |
|---|---|
| `npm test` | در ابتدا ۸۹/۹۱؛ دو شکست ناشی از ویرایش ناقص مرحلهٔ قبل: (۱) `*.example.com` بهغلط broad تشخیص داده میشد، (۲) canonicalization عمدی URL با `/` پایانی در تست قدیمی لحاظ نشده بود. هر دو با اصلاح منطق و تقویت assertionها برطرف شدند؛ اکنون **۹۱/۹۱ موفق**. |
| `npm run test:syntax` | **۳۲ فایل** بدون خطا. |
| `npm audit --omit=dev --json` | **۰ آسیبپذیری** production (۱ وابستگی prod، ۳۸۱ dev). |
| محیط | Node `v26.13.1`، Electron `43.3.0`، `package.json` = `1.4.0`. |
| E2E (RUN قبلی) | ۳۱ بررسی Pass تا تست PDF؛ سپس فرایند متوقف شد. CDP دارای timeout شد و خروج صریح از PDF اضافه گردید؛ **بازاجرا همچنان لازم است**. |
| Build | `build-staging` و `dist/Astarix-Browser-Portable.exe` از نسخهٔ تأییدشدهٔ قبلی موجود است؛ جایگزینی تنها پس از تأیید Artifact جدید. |

## ۴. یافتههای منتقلشده از ممیزیها و بازبینیهای قبلی (وضعیت قبل از Task 005)

منابع: دو ممیزی مستقل فقطخواندنی که پیشتر روی همین درخت کاری انجام شد (امنیتی و چرخهٔ حیات renderer) بههمراه بررسی مستقیم ما.

| شناسه | خلاصه | شدت | وضعیت در ابتدای Task 005 |
|---|---|---|---|
| V-01 | content script ترکیبی `<all_urls>` + الگوی خاص، و wildcard دامنهٔ سطح عمومی (`*.com`) از غربال مجوز میگریخت؛ MV2 host permission در `permissions` بررسی نمیشد | High | الگوی `some(isBroadHost)` و MV2 اعمال شده، ولی الگوریتم `*.example.com` را بهغلط broad میکرد → اصلاح شد |
| V-02 | دورزدن HTTPS-only با scheme بزرگشده و ناوبری `loadURL`/history/reload | Medium | canonicalization در `config.js` اعمال شد؛ **enforcement اصلی `onBeforeRequest` هنوز نیاز به تکمیل و تست دارد** |
| V-03 | ارسال credential و fragment به Google Translate و ذخیرهٔ URL provider | Medium | **در انتظار اصلاح و تست** |
| V-04 | رهایشدن کلید CSS Reader Mode | Low | WeakMap + `reset()` اعمال شد؛ نیاز به تست رگرسیون |
| V-05 | تجمع listener منوی تب | Low | **در انتظار اصلاح** |
| N-01 | سوئیچهای غیرفعالساز اعتبارسنجی گواهی در لیست مسدودشده نیستند | نیازمند بررسی → تأییدشده توسط ما | **در انتظار اصلاح** |
| R-P0-1 | ناوبری New Tab در حالت keep-alive، webview مخفی تب قبل را خراب میکند | P0 | **در انتظار اصلاح** |
| R-P0-2 | Clear Browsing Data، localStorage داخلی Astarix را پاک میکند | P0 | **در انتظار اصلاح** |
| R-P1 | race boot restore، `A.store.bind()`، `did-attach`، ماشین Find، مالکیت base webview، `MAX_TABS`، وضعیت دانلودها | P1 | **در انتظار اصلاح** |
| R-P2/P3 | موتور جستجو، ستاره bookmark، cap keep-alive، suggestion قدیمی، پوشه دانلود، Stop button، ترتیب pinned، منو، drag counter، آستانه performance | P2/P3 | **در انتظار اصلاح** |

## ۵. محدودیتها و مفروضات

- Multi-profile مطابق تصمیم Task 004 حذفشده تلقی میشود و در این تسک پیادهسازی نمیشود.
- عدد ۲۰۰ MB هدف واقعی مصرف نیست؛ baseline پنجرهٔ خالی Electron بالاتر از آن است و نتایج بهصورت صادقانه ثبت میشوند.
- نتایج E2E گرفتهشده در فرایند طولانی/آلوده بهعنوان Benchmark نهایی استفاده نخواهند شد.
- ممیزیهای موازی در حال اجرا (main/IPC، Extension/فایلسیستم، Renderer) مکمل این سند هستند و نتایج آنها در `reports/task-005-security-audit-fa.md` تجمیع میشوند.

## ۶. گام بعدی

تکمیل ممیزی جامع بر اساس روششناسی اسکیل، سپس اصلاح گروهبندیشدهٔ V-01…V-05، N-01 و مسائل renderer بههمراه تست رگرسیون مستقل برای هر گروه، بازاجرای کامل تستها و E2E، اندازهگیری عملکرد پاک، و تنها سپس merge/build/release.
