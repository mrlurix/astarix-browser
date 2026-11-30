# طرح پیادهسازی Task 009: قابلیتاعتماد ارائهدهندهها

> **برای عاملهای خودکار:** برای اجرای گامبهگام از `subagent-driven-development` یا `executing-plans` استفاده شود. گامها با checkbox دنبال میشوند.

**هدف:** رفع مشکلات اثباتشده R-01 تا R-08 با حفظ کامل امنیت و پوشش تست Task 008.

**معماری:** اصلاح در همان ماژولهای `lib/ai/` و رابط موجود؛ بدون وابستگی جدید و بدون فایل اجرایی جدید.

**فناوری:** Node.js، Electron 43، `node:test`، HTTP محلی.

**طرح:** `docs/superpowers/specs/2026-11-29-ai-provider-reliability-design.md`

## محدودیتهای سراسری

- `version` در `package.json` برابر `1.4.0` باقی بماند.
- تغییرات commit، merge، tag، release و PR نشوند.
- `dist\Astarix-Browser-Portable.exe` بازنویسی نشود.
- هیچ API Key واقعی در کد، تست یا مستند قرار نگیرد.
- تمام تستها از Mock Server محلی استفاده کنند.

## تمرکز بررسی

- پاسخ ۲۰۰ با بدنه خالی یا غیر JSON نباید موفق ثبت شود → تست در Task 1.
- خطای TLS و HTTP 408 نباید به خطای عمومی تبدیل شوند → تست در Task 2.
- درخواست تکراری نباید کنترلر لغو را بازنویسی کند → تست در Task 4.
- حذف ارائهدهنده فعال بدون جایگزین نباید مجاز باشد → تست در Task 5.

---

### Task 1: اعتبارسنجی پاسخ اتصال و مکالمه

**فایلها:** `lib/ai/provider-base.js`، `lib/ai/openai-compatible-provider.js`، `lib/ai/streaming-handler.js`
**تست:** `tests/ai-reliability.test.js`

- [ ] **گام ۱:** تست RED بنویسد: پاسخ خالی، HTML و JSON بدون `choices` 모두 `invalid-response` شوند؛ `readSingle` روی چنین پاسخی خطا بدهد.
- [ ] **گام ۲:** اجرا و مشاهده شکست.
- [ ] **گام ۳:** `ProviderBase.isCompletionPayload()` و `ProviderBase.isCompletionText()` اضافه شود؛ `testConnection` و `readSingle` از آنها استفاده کنند؛ `readSingle` در صورت SSE معتبر به `readStream` ارجاع شود.
- [ ] **گام ۴:** اجرا و مشاهده موفقیت.

### Task 2: طبقهبندی خطا و retry محدود

**فایلها:** `lib/ai/connection-tester.js`، `lib/ai/ai-manager.js`
**تست:** `tests/ai-reliability.test.js`

- [ ] **گام ۱:** تست RED: TLS → `tls-error`، 408 → `timeout`، 5xx → `server-error`؛ retry حداکثر یک بار و فقط برای خطاهای موقت.
- [ ] **گام ۲:** اجرا و مشاهده شکست.
- [ ] **گام ۳:** کدهای new نتیجه و `ConnectionTester.isRetryable()` اضافه شود؛ `testProvider` حداکثر ۲ تلاش با تأخیر محدود درون timeout انجام دهد؛ مکالمه retry نشود.
- [ ] **گام ۴:** اجرا و مشاهده موفقیت.

### Task 3: سازگاری آدرس و جریان

**فایلها:** `lib/ai/openai-compatible-provider.js`، `lib/ai/streaming-handler.js`
**تست:** `tests/ai-reliability.test.js`

- [ ] **گام ۱:** تست RED: query در endpoint حفظ شود؛ قطع وسط جریان و فلش نهایی decoder پوشش داده شوند.
- [ ] **گام ۲:** اجرا و مشاهده شکست.
- [ ] **گام ۳:** `completionUrl` براساس `URL` بازنویسی شود؛ `decoder.decode()` نهایی اضافه شود.
- [ ] **گام ۴:** اجرا و مشاهده موفقیت.

### Task 4: جلوگیری از برخورد درخواست و آزادسازی منابع

**فایلها:** `lib/ai/ai-manager.js`
**تست:** `tests/ai-reliability.test.js`

- [ ] **گام ۱:** تست RED: شناسه تکراری هنگام اجرا رد شود؛ پس از لغو و پایان، نقشه کنترلرها خالی باشد.
- [ ] **گام ۲:** اجرا و مشاهده شکست.
- [ ] **گام ۳:** محافظ شناسه در اجرای همزمان و پاکسازی مطمئن اضافه شود.
- [ ] **گام ۴:** اجرا و مشاهده موفقیت.

### Task 5: حذف ایمن و مدل معتبر

**فایلها:** `lib/ai/provider-config-manager.js`، `renderer/core/ai-settings.js`
**تست:** `tests/ai-reliability.test.js`

- [ ] **گام ۱:** تست RED: حذف ارائهدهنده فعال و پیشفرض رد شود؛ تنظیم مدل خارج از فهرست رد شود.
- [ ] **گام ۲:** اجرا و مشاهده شکست.
- [ ] **گام ۳:** قوانین جایگزینی در `remove` و بررسی مدل در `update` اضافه شود؛ رابط هنگام حذف، جایگزین را در تأییدیه نام ببرد.
- [ ] **گام ۴:** اجرا و مشاهده موفقیت.

### Task 6: تست، بنچمارک و تأیید نهایی

**فایلها:** `tests/ai-reliability.test.js`، `scripts/ai-benchmark.js`، `reports/task-009-ai-reliability-fa.md`

- [ ] **گام ۱:** تمام تستها، syntax، E2E، audit، بیلد مرحلهای، Fuses، ASAR و پوشانش کد اجرا شوند.
- [ ] **گام ۲:** نتایج با Task 008 مقایسه و دلیل تغییر تعداد تستها مستند شود.
- [ ] **گام ۳:** حسابرسی امنیتی مستقل مجدداً وضعیت V-04 تا R-08 را بررسی کند.
- [ ] **گام ۴:** گزارش فارسی با شواهد کامل نوشته شود.
