# RCA خطای E2E Screenshot — TASK 015

## 1) صورت مسئله

خطای گزارش‌شده در TASK 014:

- `E2E FAILED: Error: Timed out waiting for screenshot save`
- محل: `scripts/e2e.js` (waitFor در خط ~134، فراخوانی در بلوک screenshot حدود خط ~393)

## 2) شواهد جمع‌آوری‌شده

### اجرای مرجع/تشخیصی

1. **اجرای پس‌زمینه TASK 014 (قبل از این نشست):** شکست در همان نقطه screenshot؛ خروجی نشان داد بسیاری از PASSهای قبلی و سپس timeout.
2. **بررسی workdir باقی‌مانده** (`astarix-e2e-D40oAw/output`): فقط `bookmarks-1.html` و `messagebox.log` وجود داشت؛ **هیچ فایل `screenshot-*.png` تولید نشده بود**. این یعنی شکست در ذخیره فایل نبود، بلکه در تکمیل جریان capture/save بود.
3. **اجرای تشخیصی جداگانه (اسکریپت موقت با همان e2e-harness):** screenshot در سناریوی ایزوله موفق شد و `screenshot-1.png` ایجاد شد. یعنی مسیر پایه harness/dialog mock سالم است.
4. **اجرای E2E با instrumentation اضافه‌شده (Run A این نشست):** از screenshot عبور کرد (`PASS page screenshot is a valid PNG`) اما بعداً در نقطه دیگری با `CDP command timed out: Runtime.evaluate` شکست خورد. این نشان داد رفتار screenshot حداقل به‌صورت intermittent است.
5. **اجرای E2E با instrumentation تشخیصی (Run B):** شکست مجدد در screenshot با شواهد:
   - `ssClick=clicked`
   - `wcId=2`
   - `url=http://127.0.0.1:61764/article`
   - `toast=""`
   - `files=["bookmarks-1.html","messagebox.log"]`

## 3) Root Cause

**علت ریشه‌ای محتمل/مشاهده‌شده:** `webContents.capturePage()` در Electron گاهی به‌صورت intermittent هنگ می‌کند. در این حالت handler اصلی `ipcMain.handle('capture-page', ...)` در `main.js` روی `await guest.capturePage()` منتظر می‌ماند، هرگز به `dialog.showSaveDialog`/ذخیره فایل نمی‌رسد، و IPC پاسخی به renderer برنمی‌گرداند. در نتیجه renderer toast خطا نشان نمی‌دهد و E2E منتظر فایل screenshot می‌ماند تا timeout شود.

این با شواهد Run B هم‌خوان است: کلیک انجام شده، webview معتبر بوده، URL صفحه درست بوده، اما هیچ toast و هیچ فایل screenshot ثبت نشده است.

## 4) اصلاح اعمال‌شده

### `main.js` — handler `capture-page`
- اضافه شدن `captureWithTimeout` با timeout 10 ثانیه برای `capturePage()`.
- غیرفعال‌سازی موقت `backgroundThrottling` برای guest حین capture و بازگردانی در `finally`.
- یک بار retry با تأخیر کوتاه (250ms) در صورت خطای اول.
- در صورت شکست، خطای شفاف برگردانده می‌شود (`Screenshot capture timed out` یا پیام خطای اصلی)؛ renderer همان خطا را به‌صورت toast نشان می‌دهد.

### `scripts/e2e.js` — بهبود تشخیص (بدون حذف assertion)
- در بلوک screenshot، در صورت timeout، اطلاعات تشخیصی (click result, wcId, url, toast, files) به پیام خطا اضافه شد.
- پیام timeout CDP evaluate شامل خلاصه کوتاه expression شد تا RCA آینده سریع‌تر باشد.
- هیچ assertion حذف/skip نشد؛ timeoutهای اصلی به‌صورت غیرمنطقی افزایش نیافته‌اند.

## 5) نتایج اجرا پس از اصلاح

| اجرا | نتیجه | جزئیات |
|---|---|---|
| Run A (قبل از fix capture timeout، با instrumentation) | FAIL (غیرمرتبط با screenshot) | `PASS page screenshot is a valid PNG`؛ سپس `CDP command timed out: Runtime.evaluate` پس از "restart after unexpected shutdown restores session" |
| Run B (قبل از fix capture timeout، با instrumentation) | FAIL | `Timed out waiting for screenshot save` با شواهد hang/no-toast/no-file |
| Run 3 (پس از fix) | **PASS** | **91 checks PASS**, Exit 0، شامل `PASS page screenshot is a valid PNG` |
| Run 4 (پس از fix) | **PASS** | **91 checks PASS**, Exit 0، شامل `PASS page screenshot is a valid PNG` |
| Run 5 (پس از fix) | **PASS** | **91 checks PASS**, Exit 0، شامل `PASS page screenshot is a valid PNG` |

## 6) وضعیت معیار پذیرش Phase 1

- RCA با شواهد: **انجام شد**. شواهد نشان داد `capturePage()` گاهی hang می‌کند؛ در شکست Run B کلیک screenshot انجام شده، webContents معتبر بوده، اما toast خالی و هیچ فایل screenshot ساخته نشده بود.
- اصلاح علت اصلی: **انجام شد** در `main.js` (`capture-page`) با timeout 10s، یک retry، و کنترل موقت `backgroundThrottling`؛ بهبود تشخیص خطا در `scripts/e2e.js` بدون حذف assertion.
- 3 اجرای کامل متوالی سبز: **برآورده شد** (Run 3، Run 4، Run 5 — هرکدام 91 check PASS، Exit 0).

## 7) ریسک/ملاحظه

- یک شکست intermittent دیگر در Run A دیده شد (`CDP command timed out: Runtime.evaluate`) که در 3 اجرای متوالی پس از fix تکرار نشد؛ با این حال پیام timeout CDP برای تشخیص بهتر غنی‌تر شد. این مورد به‌عنوان flakiness محیطی مشاهده‌شده ثبت می‌شود، نه دلیل عبور از Gate بدون شواهد.