# گزارش Task 010: رضایت صفحه تحت مالکیت فرایند اصلی

**پروژه:** Astarix Browser
**تاریخ:** ۲۰۲۶-۱۱-۳۰
**شاخه:** `feature/task-008-brand-ai-provider` (بدون commit، merge، tag یا release)
**اسکیلهای مورد استفاده:** `brainstorming`، `writing-plans`، `systematic-debugging`، `test-driven-development`، `security-auditor`، `verification-before-completion`

---

## ۱. وضعیت اولیه و ریشهٔ V-04

| مورد | مقدار |
|---|---|
| شاخه | `feature/task-008-brand-ai-provider` |
| Commit | `ae071bae12a0a4235e45faaa83924ff82e3c2d60` |
| وضعیت working tree قبل از تغییرات | حاوی تغییرات تأییدنشدهٔ Task 009 |
| نسخه | `1.4.0` |
| وضعیت V-04 قبل از Task 010 | unresolved / بدون پیشرفت از Task 008 |

**ریشهٔ مشکل:** کادر رضایت `ai-consent` یک عنصر DOM در Renderer و تابع `requestConsent` در `renderer/core/ai-panel.js` بود. کلیک «Send» کاملاً در Renderer_handle میشد و سپس Renderer با `api.aiConsent({text,url})` از Main توکن میخواست. Main هیچ شاهد مستقلی مبنی بر نمایش کادر یا تأیید کاربر نداشت؛ بنابراین هر اسکریپت آلوده در Renderer میتوانست بدون دخالت کاربر توکن بگیرد. علاوه بر آن، توکن فقط به `text` و `url` بسته بود و تغییر Provider، Model، پیامها، requestId یا تب، آن را بیاعتبار نمیکرد.

---

## ۲. طراحی امنیتی انتخابشده

سه گزینه بررسی شد: نگه داشتن کادر DOM و اضافه کردن صرفاً یک پرچم (رد شد، همان نقص باقی میماند)، پنجرهٔ modal جداگانه با preload اختصاصی (رد شد، سطح حمله و تغییرات تازهای)، و `dialog.showMessageBox` بومی در Main (انتخابشد).

عناصر اصلی طراحی:

- ماشین حالت خالص `ConsentManager` در `lib/ai/consent-manager.js` با متدهای `begin`، `approve`، `cancel`، `clearTab`، `clear` و `consume`.
- اثرانگشت طولپیشوندی روی `{requestId, mode, messages, page:{text,url}, providerId, model, tabId}`.
- IPC تازهٔ `ai-consent-request` و حذف کامل `ai-consent` و `aiConsent`.
- استخراج محتوای صفحه توسط Main از تب فعال؛ Renderer نمیتواند متن یا آدرس صفحه را تعیین کند.
- نمایشdialog بومی مدال به پنجرهٔ اصلی و صدور توکن **تنها** وقتی پاسخ کاربر برابر `0` باشد.
- استخراج مجدد صفحه هنگام چت تا تغییر محتوا پس از تأیید، رضایت را بیاعتبار کند.
- توکن تکبارمصرف با اعتبار ۶۰ ثانیه و پاکسازی در لغو، بستهشدن تب، بستهشدن پنجره و تعویض تب.

**قوانین غیرقابلچشمپوشی حفظشده:** کلید فقط در Main و `safeStorage`، عدم بازگشت کلید به Renderer، سرایندهای ممنوعه، اعتبارسنجی sender/payload، محافظت SSRF IPv4/IPv6 و DNS rebinding، HTTPS پیشفرض، loopback صریح، و خروجی متن خام بدون اجرای کد.

---

## ۳. فایلهای تغییرکرده

**جدید:** `lib/ai/consent-manager.js`، `tests/consent-security.test.js`، `docs/superpowers/specs/2026-11-29-main-process-consent-design.md`، `docs/superpowers/plans/2026-11-29-main-process-consent.md`، `reports/task-010-consent-security-fa.md`.

**اصلاحشده:** `main.js`، `preload.js`، `renderer/core/ai-panel.js`، `lib/ai/ai-manager.js`، `scripts/e2e-harness.js`، `scripts/e2e.js`، و سه تست موجود `tests/ai.test.js`، `tests/ai-providers.test.js`، `tests/ai-reliability.test.js` (فقط بهروزرسانی نحوهٔ صدور توکن در تستهای رضیت، بدون حذف تست).

---

## ۴. جزئیات اصلاحات

### ۴.۱ `lib/ai/consent-manager.js`
ماشین حالت تازه، بدون Electron و قابل تست واحد. `begin` از requestId تکراری جلوگیری میکند؛ `approve` بدون `begin` موجود شکست میخورد و فقط توسط Main بعد ازdialog فراخوانده میشود؛ `consume` رکورد را حتی در صورت عدم تطابق حذف میکند تا حدس دوباره ممکن نباشد؛ `cancel` علاوه بر درخواست درانتظار، رکوردهای صادرشده با همان requestId را هم پاک میکند؛ `clearTab` و `clear` برای بستهشدن تب و پنجرهاند.

### ۴.۲ `lib/ai/ai-manager.js`
`this.consents` اکنون نمونهٔ `ConsentManager` است. متدهای `consentContext`، `beginConsent`، `approveConsent`، `cancelConsent`، `clearConsentTab`، `clearConsents` و `activePublicInfo` اضافه شدند. `chat(payload, handlers, binding)` توکن را با زمینهٔ کامل مصرف میکند و محتوای صفحه را **از رکورد رضایت** میگیرد، نه از آنچه Renderer فرستاده است. `issueConsent` و `consentDigest` فقط برای سازگاری با تستها باقی ماندند و هیچ IPC آنها در معرض Renderer قرار نمیدهد. `cancel` و `cancelAll` رضایتهای مربوط را هم پاک میکنند.

### ۴.۳ `main.js`
Import جداگانهٔ `aiValidation = require('./lib/ai/ai-validation')` برای اعتبارسنجی رضایت (اشتباه مهمی که در حین debugging کشف و اصلاح شد، بند ۶). تابع `extractActivePage` محتوای صفحه را از تب فعال میخواند و توسط `ai-extract-page`، `ai-consent-request` و `ai-chat` استفاده میشود. IPC قدیمی `ai-consent` حذف و IPC تازهٔ `ai-consent-request` اضافه شد. `capAiPayload` و `capAiChat` متن و آدرس ارسالی Renderer را با رشتهٔ خالی جایگزین میکنند.dialog بومی شامل نام ارائهدهنده، میزبان پاکسازیشده، آدرس بدون اطلاعات حساس و پیشنمایش ۴۰۰ نویسهای از متن صفحه است. پاکسازی رضایت در `destroyed` webview، `closed` پنجره و تعویض تب اضافه شد.

### ۴.۴ `preload.js`
`aiConsent` حذف و `aiConsentRequest` اضافه شد که فقط `requestId`، `mode` و `messages` را محدود میکند و فاقد هرگونه توانایی تأیید یا ارسال محتوای صفحه است.

### ۴.۵ `renderer/core/ai-panel.js`
کادر DOM اختصاصی Renderer حذف شد. پنل هنگام درخواست صفحه پیام «در انتظار تأیید در کادر سامانه» نشان میدهد، سپس `api.aiConsentRequest(request)` را فراخوانی میکند و تنها توکن برگشتی را در `request.consentToken` ذخیره میکند. ارسال `pageContext` توسط Renderer متوقف شد و تنها نشانهٔ `consent: true` باقی ماند.

### ۴.۶ Harness و E2E
`scripts/e2e-harness.js` پاسخdialog رضایت را از فایل کنترل محلی میخواند (پیشفرض: لغو) و جزئیاتdialog را ثبت میکند؛ این فایل فقط در توسعه وجود دارد و وارد بیلد نمیشود. `scripts/e2e.js` شش بررسی امنیتی تازه اضافه کرد.

---

## ۵. تستهای RED و GREEN

نخست `tests/consent-security.test.js` با ۲۰ تست نوشته شد. اجرای RED: **۱۹ شکست و ۱ موفقیت**؛ شکستها به دلیل نبود ماژول `ConsentManager` و نبود رفتار تازه در `AIManager` بودند. سپس `ConsentManager` و تغییرات `AIManager` پیادهسازی شدند و تمام ۲۰ تست سبز شدند.

در جریان حسابرسی مستقل دو نقص و سپس سه علت برای یک نقص کشف شد و هرکدام با تست RED اختصاصی رفع شد:

| نقص | تست RED | نتیجه قبل از اصلاح | نتیجه بعد |
|---|---|---|---|
| ماژول اعتبارسنجی اشتباه در `main.js` | بررسی استاتیک + E2E | `TypeError: validation.validateChatPayload is not a function` | رفع |
| `pageContext` بدون `text` در handler | بررسی استاتیک + آزمون مستقیم اعتبارسنجی | `prepared.ok === false` وdialog اجرا نمیشد | رفع |
| همان نقص در مسیر چت | بررسی استاتیک + E2E | اعتبارسنجی `aiChat` شکست میخورد | رفع |
| لغو، توکن صادرشده را باطل نمیکرد | `cancelling after approval invalidates an already issued token` | شکست (`false !== true`) | رفع |

تعداد نهایی تستهای پروندهٔ تازه: **۲۵ تست**، تمام سبز.

---

## ۶. شواهد و debugging

سه اجرای نخست E2E با خطای «Timed out waiting for main-process consent dialog» شکست خوردند. بهجای اصلاح سطحی، ابزار تشخیص اضافه شد و مشخص گردید فراخوانی مستقیم IPC چنین خطایی میدهد:

`Error invoking remote method 'ai-consent-request': TypeError: validation.validateChatPayload is not a function`

علت: `main.js` ماژول `lib/validation` را وارد میکرد که فاقد `validateChatPayload` و `stripSensitiveUrl` است. post fixing آن، خطای دوم آشکار شد: `validateChatPayload` متن `undefined` را میپذیرفت ولی عبارت `pageContext: { consent: true }` فاقد `text` بود و اعتبارسنجی شکست میخورد. هر دو علت همراه با همان الگو در مسیر چت اصلاح شدند.

حسابرسی مستقل سه بار (اولیه، پس از رفع جزئی و نهایی) انجام شد و در نهایت تمام علل تأییدشده رفعشده اعلام شدند.

---

## ۷. نتایج تستها

| فرمان | Task 009 | Task 010 |
|---|---|---|
| `npm test` | ۱۵۰/۱۵۰ | **۱۷۵/۱۷۵** |
| `npm run test:syntax` | ۵۳ فایل | **۵۵ فایل** |
| `npm run test:e2e` | ۸۳/۸۳ | **۸۸/۸۸** |
| `npm audit --omit=dev` | ۰ آسیبپذیری | **۰ آسیبپذیری** |
| حسابرسی امنیتی مستقل | ۹۷/۱۰۰ | **۱۰۰/۱۰۰** |

هیچ تستی حذف یا پنهان نشد. سه تست موجود تنها در نحوهٔ صدور توکن بهروز شدند تا از زمینهٔ کامل رضایت استفاده کنند.

---

## ۸. نتایج E2E

تمام ۸۸ بررسی موفق بودند، ازجمله موارد امنیتی تازه:

- حذف API قدیمی تحت مالکیت Renderer و وجود `aiConsentRequest`.
- نمایشdialog افشا توسط فرایند اصلی و وجود نام ارائهدهنده و متن صفحه در جزئیات آن.
- لغو پیش از هر درخواست.
- رد درخواست جعلی Renderer هنگامی کهdialog تأیید نشده است.
- صدور توکن ۴۸ نویسهای تنها پس از تأییدdialog.
- عدم امکان replay توکن.
- بیاعتبار شدن توکن پس از تغییر صفحه.

حافظهٔ پنج تب ۷۰۵ مگابایت و حالت keep-alive ۷۲۲ مگابایت گزارش شد که با Task 009 قابل مقایسه است. هشدارها مربوط به Shadow UI کرومیوم و پیامهای تخریب sandbox الکتروناند و ارتباطی با کد برنامه ندارند.

---

## ۹. نتیجهٔ حسابرسی امنیتی مستقل

حسابرسی فقطخواندنی مستقل در سه مرحله انجام شد. یافتههای تأییدشدهٔ میانی:

| شناسه | عنوان | شدت | وضعیت نهایی |
|---|---|---|---|
| V04-01 |dialog رضایت بهعلت ارجاع اشتباه ماژول وپیکربندی ناقص اجرا نمیشد | High | رفعشده |
| V04-02 | لغو، توکن صادرشده را باطل نمیکرد | Low | رفعشده |

محاسبهٔ امتیاز: ۱۰۰ − ۱۵ (یافتهٔ High در بازبینی اول) − ۳ (یافتهٔ Low) = ۸۲؛ سپس ۸۵ پس از رفع V04-02؛ سپس **۱۰۰** پس از رفع کامل V04-01. درجه **A (قوی)**. هیچ یافتهٔ تأییدشدهٔ باقی نماند. امتیاز یک عکس لحظهای هوریرستیک است و جایگزین تست نفوذ حرفهای نمیشود.

---

## ۱۰. وضعیت V-04

**بسته (Closed) با شواهد کافی.**

دلایل: مسیر جعل قدیمی حذف شده و `issueConsent` از Renderer دسترسپذیر نیست؛ تنها مسیر صدور توکن،dialog بومی Main است و توکن تنها با پاسخ مثبت کاربر صادر میشود؛ اثرانگشت طولپیشوندی تمام زمینهها را گره میزند؛ محتوا هنگام چت مجدداً توسط Main استخراج میشود؛ توکن تکبارمصرف و ۶۰ ثانیهای است و در لغو، بستهشدن تب، بستهشدن پنجره و تعویض تب پاک میشود. E2E نهایی با منبع نهایی ۸۸/۸۸ موفق بود.

---

## ۱۱. مشکلات باقیمانده

- Harness توسعهای پاسخdialog را از فایل محلی میخواند؛ در بیلد تولید وجود ندارد و این موضوع از روی منبع و ساختار بستهبندی تأیید شده است.
- کادر فقط ۴۰۰ نویسهٔ نخست متن صفحه را پیشنمایش میدهد، در حالی که حداکثر ۲۴۰۰۰ نویسه ارسال میشود؛ متن راهنمای کادر صریحاً اینرا بیان میکند.
- پرسش کاربر در کادر افشا نمایش داده نمیشود؛ کادر صرفاً دربارهٔ افشای محتوای صفحه است.
- `endpoint` خام از طریق `ai-state` به Renderer ارسال میشود؛ این رفتار پیشین است و توسط Task 010 ایجاد نشده است.
- Renderer آلوده میتواند با فراخوانی مکرر `aiConsentRequest`،dialogهای بیهوده ایجاد کند؛ این یک مزاحمت محلی است و نمیتواند منجر به صدور توکن یا افشای محتوا شود.
- چند نمایه، امضای CRX و جستجوی وب واقعی همچنان به تعویق افتادهاند.
- تستها و بنچمارکها تنها از Mock Server محلی استفاده کردند و هیچ API Key واقعی بهکار نرفت.

---

## ۱۲. وضعیت Build و Artifact

| بررسی | نتیجه |
|---|---|
| `npm run build` | موفق؛ خروجی در `build-staging` |
| Obfuscation | تمام ماژولهای `lib/ai/` شامل `consent-manager.js`، و همچنین `main.js`، `preload.js` و `renderer/core/ai-panel.js` پوشانده شدند |
| Harness توسعهای | در staging و بستهبندی نهایی وجود ندارد |
| تست مستقل EXE مرحلهای | `PASS portable EXE restored a validated local session and loaded the page` |
| فایل شناختهشده `dist\\Astarix-Browser-Portable.exe` | دستنخورده، هش `E16555CE4CF0CAA0FC1CDD2381A1029D105682E74E1A4A88673FFA93FEA63414` |
| EXE مرحلهای | هش `9E926EAD7DC2AFBF52F9CE8748E6B2C254531B23C9B393E4AB1D490D528AD8AF` |
| خروجی Fuses | `{"0":48,"1":48,"2":48,"3":48,"4":49,"5":49,"6":48,"7":49,"8":49,"version":"1"}` |
| ASAR | ۴۷ ورودی شامل `consent-manager.js` و بدون `e2e-harness.js` |

تلاش نخست برای بیلد نهایی با خطای `EPERM` بر روی `build-staging` مواجه شد، زیرا بیلد قبلی هنوز در حال امضای خروجی بود؛ پس از اتمام آن، بیلد دوباره و با موفقیت اجرا شد.

---

## ۱۳. وضعیت Git و Working Tree

تمام تغییرات در working tree شاخهٔ `feature/task-008-brand-ai-provider` باقی ماندند. آخرین commit همان `ae071ba` است. **هیچ commit، merge، pull request، tag، release، push و تغییر نسخهای انجام نشد.** فایل اجرایی شناختهشده در `dist` بازنویسی نشد و دادهٔ کاربر حذف نگردید.

---

## ۱۴. نتیجه نهایی

Task 010 با تحقق معیارهای پذیرش تکمیل شد: مالکیت رضایت در Main Process است، جعل consent از Renderer ناممکن است، replay و تغییر محتوا کنترل میشوند، تمام تستهای امنیتی و Regression موفقاند، قابلیتهای موجود AI حفظ شدند، وضعیت V-04 با شواهد مستقل مشخص شد، گزارش فارسی کامل تهیه شد و هیچ عملیات Commit، Merge یا Release انجام نگرفت.
