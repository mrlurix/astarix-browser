# گزارش بازطراحی کامل رابط کاربری — Task 006

**پروژه:** Astarix Browser
**تاریخ:** ۲۰۲۶-۱۱-۲۸
**شاخه:** `feature/task-006-complete-ui-redesign`
**اسکیلهای مورد استفاده:** `brainstorming`، `tastemaker`، `web-design-guidelines`، `security-auditor`

---

## ۱. مشکلات طراحی قبلی (بر اساس عکسهای واقعی)

عکسهای قبل از تغییر در `reports/screenshots/before/` ذخیره شدند و تکتک بازرسی شدند.

| مشکل | شواهد بصری |
|---|---|
| هویت بصری وابسته به بنفش اشباعشده، گرادینت و بهویژه «glow» لوگو در صفحهٔ تب جدید | `before/dark-ntp-1366x768.png` |
| اولین حرف عنوان صفحه بهجای favicon، با پسزمینهٔ بنفش، در تبها shortcutها | `before/dark-tabs-article.png` |
| منو از emoji و علائم رنگی مختلف (🧩، 🕐، 📖، ⚙) تشکیل شده و هیچ سیستم آیکون یکپارچهای نداشت | `before/dark-menu.png` |
| تنظیمات یک فهرست طولانی و بدون ناوبری بود؛ برچسبها میشکستند و هیچ سلسلهمراتبی وجود نداشت | `before/dark-settings.png`, `before/light-settings.png` |
| پنلها کل صفحه را با لایهٔ خاکستری تیره میکردند که برخلارفتار مرورگر دسکتاپ است | `before/dark-settings.png` |
| نوار Find از دو فلش تنها و فاصلههای نامتناسب تشکیل شده بود | `before/dark-find.png` |
| Reader Mode از فونت serif و رنگهای بنفش قدیمی استفاده میکرد و در حالت تیره سربرگ سفید داشت | `before/light-settings.png` (پنل_reader در عکس) |

---

## ۲. فلسفه و هویت جدید

- **جهت:** رابط «گرافیت + نیلی ملایم»، نزدیک به Contrast و Variant دسکتاب، بدون تقلید از Chrome/Edge/Arc.
- **اصول:** مهار، ثبات، سلسلهمراتب واضح، حداقل تزئین. هر حرکت و رنگ یک دلیل عملکردی دارد.
- **رنگها:** سطوح خنثی (dark: `#17181c`/`#1d1f24`، light: `#f4f5f7`/`#ffffff`)، رنگ تأکید قابلتنظیم ولی پیشفرض `#5a63c8`، مرزهای باریک، متن ثانویهٔ قابلخواندن.
- **تایپوگرافی:** `Segoe UI Variable Text` با پشتوانهٔ `Segoe UI` و `system-ui`؛ اندازههای ۱۱–۲۰px و وزنهای ۴۰۰/۶۰۰.
- **آیکونها:** مجموعهٔ واحد SVG با stroke ۱.۶ و اندازهٔ ۱۵–۱۷px. تمام آیکونهای منو، نوار ابزار، دانلود، تاریخچه، بوکمارک و افزونه از همان مجموعهاند؛ emoji حذف شد.
- **فاصلهها:** مقیاس ۴/۸/۱۲/۱۶/۲۴px و شعاع ۴–۸px. گرادینت و سایهٔ بزرگ روی chrome حذف شدند.
- **حرکت:** انتقالهای ۱۲۰ms بر روی `background`/`border-color`/`opacity`; `prefers-reduced-motion` و حالت `perf-lite` تمام حرکت را خاموش میکنند.

---

## ۳. فایلهای تغییریافته

| فایل | تغییر |
|---|---|
| `renderer/styles.css` | بازنویسی کامل با سیستم توکن، کامپوننتها، حالت light/dark، reduced-motion و واکنش به باریک شدن پنجره |
| `renderer/index.html` | آیکونهای outline، نشانگر امنیت در نوار نشانی، منوی بدون emoji و با role/tabindex، تنظیمات با ناوبری جانبی، labels/aria, img dimensions |
| `renderer/core/ui.js` | مجموعهٔ آیکون SVG امن، monogram از host، آیکونهای دانلود/تاریخچه/بوکمارک/افزونه، aria-live/toast |
| `renderer/core/state.js` | اتصال توکنهای رنگ به تنظیمات accent، `color-scheme`، حفظ legacy vars |
| `renderer/core/config.js` | پالت accents ملایمتر با همان کلیدها (سازگاری تنظیمات ذخیرهشده) |
| `renderer/core/reader.js` | CSS خواندنی و بدون تضاد با CSS صفحه، فونت سیستمی، رنگهای خنثی |
| `renderer/app.js` | ناوبری تنظیمات، نام دسترسیپذیر کنترلها، وضعیت loading تب، نشانگر امنیت، keyboard menu |
| `scripts/ui-shots.js` | هارنس عکسبرداری CDP برای QA بصری (فقط تست، در بیلد نیست) |
| `scripts/e2e.js` | چهار بررسی رگرسیون رابط جدید |

---

## ۴. کامپوننتهای بازطراحیشده

- نوار عنوان و دکمههای پنجرهٔ ویندوز، تبها (فعال/غیرفعال/pinned/loading)، دکمهٔ تب جدید.
- نوار ابزار، نوار نشانی با نشانگر امنیت، پیشنهادات، دکمهٔ بوکمارک و منو.
- نوار Find، نوار بوکمارک، صفحهٔ تب جدید.
- تمام پنلها (تاریخچه، دانلودها، بوکمارکها، افزونهها، درباره، حریم خصوصی، تنظیمات).
- تنظیمات با ناوبری ۸بخش واقعی و تمام کنترلهای متصل به state.
- منوی مرورگر، منوی زمینه، toast، Reader Mode و badge حالت performance.

---

## ۵. بهبودهای UX و دسترسیپذیری

- ناوبری تنظیمات با کلیک روی بخش، اسکرول به همان section و علامت active.
- منو قابل پیمایش با کیبورد (Tab/Enter/Space) و `role="menuitem"`.
- نام دسترسیپذیر (`aria-label`) برای دکمههای تصویری و تمام کنترلهای تنظیمات.
- `:focus-visible` و `:focus-within` مشخص، `aria-live` برای toast و شمارش Find.
- `color-scheme` متناسب با تم برای-scrollbarها و controlهای بومی.
- حذف emoji از رابط، monogram معتبر از hostname (بدون `www.` و بدون رقم IP).
- وضعیت loading روی تب بدون انیمیشن سنگین، و پوشش `prefers-reduced-motion`.

---

## ۶. نتایج تم روشن و تیره

هر دو حالت با عکسهای واقعی بررسی شدند (`after/dark-*` و `after/light-*`). در حالت تیره رابط اصلی و پنلها از همان سطوح خنثیfollow میکنند؛ در حالت روشن متن ثانویه و مرزها به اندازهای تیرهاند که سلسلهمراتب حفظ شود. لوگوی برند بهعنوان دارایی موجود حفظ شد.

---

## ۷. QA بصری مبتنی بر عکس

عکسها در `reports/screenshots/before/` و `reports/screenshots/after/` و در ابعاد ۱۲۸۰×۷۲۰، ۱۳۶۶×۷۶8 و ۱۹۲۰×۱۰۸۰ ذخیرهاند.

| مرحلهٔ QA | نتیجه |
|---|---|
| بررسی اولیه بعد از بازنویسی CSS | ارتفاع webview شکسته و منو در سمت چپ قرار گرفته بود → اصلاح با `body{display:flex}` و `right:8px` |
| بررسی دوم | برچسبهای تنظیمات میشکستند → پنل ۴۸۰px و grid دوبلی (`104px 1fr`) |
| بررسی سوم | نقاشی webview در ناحیهٔ پایین ناقص بود (`display:none`) → جایگزینی با `visibility` همانند رفتار اصلی Electron |
| بررسی نهایی | monogram shortcutها `W` و تبها `1` بود → حذف `www.` و جلوگیری از رقمIP |
| Reader Mode | سربرگ سفید در تم تیره ناشی از CSS صفحهٔ میزبان (`header{background:#fff}`) → reset صریح در CSS Reader |

---

## ۸. نتایج تست عملکردی

| تست | نتیجه |
|---|---|
| `npm test` | ۹۳/۹۳ |
| `npm run test:syntax` | ۳۴ فایل |
| `npm run test:e2e` | **۵۸/۵۸ بررسی موفق** (شامل ۴ بررسی جدید رابط) |
| UX workflowها (تب، URL، بوکمارک، تنظیمات، Find، Reader، منو، session) | توسط E2E پوشش داده شدند |

---

## ۹. تست امنیتی رگرسیون

- اسکیل `security-auditor` روی تغییرات رابط اعمال شد.
- تمام ورودیهای خارجی که در رابط نمایش داده میشوند از `textContent` یاcreator امن DOM میگذرند؛ تنها `innerHTML` باقیمانده یک رشتهٔ ثابت اسکلت shortcut است.
- هیچ تغییری در preload، IPC، fuses، navigation guard، extension screening یا filesystem رخ نداد.
- نتیجهٔ حسابرسی مستقل رابط: **هیچ پسرفت امنیتی تأییدشدهای یافت نشد**. تمام `innerHTML`ها رشتههای ثابتاند و تمام ورودیهای خارجی با `textContent` یا DOM API امن رندر میشوند. CSP، تمامیت IPC، محافظ ناوبری و جداسازی renderer تغییری نکردند. `scripts/ui-shots.js` صرفاً تستی است و توسط `package.json` بستهبندی نمیشود (`files`: `main.js`, `preload.js`, `lib/*.js`, `renderer/**/*`).

---

## ۱۰. عملکرد

| حالت (تمیز، ابتدای فرایند E2E) | قبل از بازطراحی | بعد از بازطراحی |
|---|---:|---:|
| پنجرهٔ خالی Working Set | ۳۳۰.۳ MB | ۳۲۶.۸ MB |
| پنج تب Working Set | ۴۳۱.۹ MB | ۴۳۳.۷ MB |
| پنجرهٔ خالی Private | ۲۵۸.۱ MB | ۱۷۶.۲ MB |
| پنج تب Private | ۲۹۱.۹ MB | ۲۲۲.۹ MB |

هدف: بدون framework جدید، بدون animation loop، بدون blur گسترده و بدون observer اضافی.

---

## ۱۱. Git و بیلد Portable

### Commitها و merge

- `550785b` — design: rebuild visual system with graphite/indigo tokens and components
- `22e63d2` — feat: redesign browser chrome, menus, settings and reader experience
- `c7f245f` — test: add visual QA harness and UI regression checks
- Pull Request: https://github.com/mrlurix/astarix-browser/pull/3 — **MERGED**
- Merge commit: `82f47d9c291d9534490a4aced3a8cc6cd811f2cb`
- درخت commit.merge با درخت شاخهٔ بازطراحی یکسان است (`git diff --quiet HEAD feature/task-006-complete-ui-redesign`).

### تأیید Artifact

| بررسی | نتیجه |
|---|---|
| `npm run build` | موفق — obfuscation ۲۴ فایل، Fuses اعمالشده |
| Fuses | `RunAsNode=DISABLE`، `NodeOptionsEnvironmentVariable=DISABLE`، `NodeCliInspectArguments=DISABLE`، `EmbeddedAsarIntegrityValidation=ENABLE`، `OnlyLoadAppFromAsar=ENABLE` |
| ASAR | ۳۰ ورودی شامل `main.js`، `preload.js`، `renderer/styles.css` |
| Portable EXE | `dist\Astarix-Browser-Portable.exe`، SHA256 `E16555CE4CF0CAA0FC1CDD2381A1029D105682E74E1A4A88673FFA93FEA63414` |
| تست مستقل EXE | `node scripts/portable-check.js`: بازیابی session محلی و بارگذاری صفحه از سرور محلی موفق |

---

## ۱۲. محدودیتها

- فایلهای مرجع اسکیل `tastemaker` (مانند `anti_slop_scan.py`) در محیط نصبشده موجود نبودند؛ بنابراین ممیزی بصری بهصورت مستقیم روی عکسها و با قواعد داخل اسکیل انجام شد.
- favicon واقعی صفحات وب درون webview توسط Electron به renderer ارائه نمیشود؛ از monogram مشتق از hostname استفاده شد.
- Multi-profile و برخی تنظیمات پیشنهادی تسک (مانند dialog مجوز جداگانه) جزو Scope این تسک نبودند.
- کنترلهای داخلی PDF Chromium قابل بازرسی با DOM نیستند.
