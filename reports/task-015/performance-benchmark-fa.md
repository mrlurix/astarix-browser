# گزارش Performance Benchmark — TASK 015

**تاریخ:** 2026-12-01  
**اسکریپت:** `scripts/perf-benchmark.js`  
**داده خام:** `reports/task-015/performance-baseline.json`

## 1) محدوده و روش

بنچمارک با همان اپ Electron (نسخه 43.3.0) و profile موقت اجرا شد. سناریوها طبق الزام TASK 015 اجرا شدند: 1 تب فعال، 5 تب، 10 تب، 20 تب، Background Idle، Active Navigation، Media Playback، Long-running.

متریک‌ها از `window.electronAPI.performanceMetrics()` نمونه‌برداری شدند (CPU% snapshot مجموع پردازه‌ها، RAM MB working set، تعداد پردازه‌ها). Latency جابجایی تب با فعال‌سازی تب و انتظار برای `activeTabId` اندازه‌گیری شد.

## 2) نتایج Baseline (وضعیت فعلی، بدون تغییر کد Performance Mode)

| سناریو | Avg CPU % | Peak CPU % | Avg RAM MB | Peak RAM MB | Tab Switch Avg/Max ms | یادداشت |
|---|---:|---:|---:|---:|---:|---|
| 1 Active Tab | 0.1 | 0.2 | 423.9 | 424.4 | N/A | تک تب |
| 5 Tabs | 0.2 | 0.8 | 439.7 | 440.0 | 7 / 8 | - |
| 10 Tabs | 0.2 | 1.1 | 458.0 | 458.6 | 7 / 8 | - |
| 20 Tabs | 0.4 | 1.4 | 490.8 | 496.6 | 10 / 20 | - |
| Background Idle | 0.1 | 0.3 | 456.3 | 463.7 | - | 8 نمونه با فاصله 1.5s |
| Active Navigation | 4.1 | 15.7 | 453.5 | 455.6 | avg nav 50ms | peak CPU مقطعی هنگام ناوبری |
| Media Playback | 0.3 | 1.0 | 471.1 | 474.4 | - | Best-effort fixture؛ decode واقعی وابسته به codec محیط |
| Long-running | 0.7 | 6.7 | 467.6 | 468.6 | - | 10 نمونه / 20s |

## 3) بررسی ریشه‌ای

موارد بررسی‌شده در کد: `backgroundThrottling` برای webviewهای غیرفعال/blur (`main.js`)، عدم وجود polling/timer تکراری آشکار در renderer/lib، استفاده از event-driven برای بخش‌های اصلی. در baseline این اجرا، runaway CPU یا رشد RAM غیرعادی مشاهده نشد.

## 4) تغییر بهینه‌سازی

**هیچ تغییر کد Performance Mode مبتنی بر شواهد پروفایلینگ در این نشست اعمال نشد** زیرا baseline جمع‌آوری‌شده مشکل CPU/RAM runaway قابل دفاعی نشان نداد. این وضعیت به‌صورت صادقانه ثبت می‌شود.

## 5) معیار پذیرش

- Benchmark سناریوهای درخواستی: **انجام شد**.
- Before/After با تغییر کد: **NOT APPLICABLE / NOT VERIFIED برای delta بهینه‌سازی** (چون تغییر بهینه‌سازی مبتنی بر پروفایل اعمال نشد).
- هدف کاهش CPU Idle/Background: **در baseline مشاهده‌شده CPU پس‌زمینه نزدیک صفر بود؛ نیاز به بهینه‌سازی اضافی اثبات نشد**.

## 6) محدودیت‌ها

- اندازه‌گیری CPU snapshot است، نه پروفایلر کامل per-process در طول زمان.
- سناریوی Media Playback best-effort است و وابسته به codec/محیط.
- اعداد وابسته به ماشین/بار محیط اجرا هستند و باید به‌عنوان baseline همین محیط تفسیر شوند.