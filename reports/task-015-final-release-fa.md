# گزارش نهایی انتشار — TASK 015 (Astarix Browser)

**تاریخ:** 2026-12-01  
**شاخه:** `feature/task-008-brand-ai-provider`  
**Baseline گزارش‌شده:** `472c37e`  
**نسخه هدف:** `1.6.0` (از `1.5.1`)

## 1) وضعیت اولیه

- مخزن: `C:\Users\moham\OneDrive\Desktop\New folder (2)\opencode\Astarix browser`
- Remote: `origin https://github.com/mrlurix/astarix-browser.git`
- HEAD اولیه: `472c37e Update TASK 013 report with final release status`
- تغییرات uncommitted TASK 014 حفظ شد؛ هیچ فایل قبلی بدون بررسی حذف/بازنویسی نشد.
- Release فعلی قبل از این کار: `v1.5.1` (https://github.com/mrlurix/astarix-browser/releases/tag/v1.5.1)

جزئیات کامل: `reports/task-015/initial-state-fa.md`

## 2) Root Cause خطای E2E و اصلاح

- **مشکل:** `Timed out waiting for screenshot save` در `scripts/e2e.js`.
- **RCA:** `webContents.capturePage()` در Electron به‌صورت intermittent می‌توانست hang کند؛ handler `capture-page` در `main.js` پاسخ نمی‌داد، فایل screenshot ساخته نمی‌شد، و toast خطا نمایش داده نمی‌شد.
- **شواهد:** Run تشخیصی نشان داد `ssClick=clicked wcId=2 url=... toast="" files=["bookmarks-1.html","messagebox.log"]` و نبود فایل screenshot.
- **اصلاح:** در `main.js` برای `capture-page` افزوده شد timeout 10s، یک retry با تأخیر 250ms، و غیرفعال‌سازی موقت background throttling حین capture با بازگردانی در `finally`. در `scripts/e2e.js` تشخیص خطا غنی‌تر شد (بدون حذف assertion/skip/افزایش timeout غیرمنطقی).

جزئیات: `reports/task-015/e2e-rca-fa.md`

## 3) نتایج اجرای متوالی E2E

پس از اصلاح، 3 اجرای کامل متوالی سبز:

| اجرا | نتیجه | Checks | Exit |
|---|---|---:|---:|
| Run 3 | PASS | 91 | 0 |
| Run 4 | PASS | 91 | 0 |
| Run 5 | PASS | 91 | 0 |

همچنین Run 1 (قبل از تثبیت نهایی) screenshot را PASS کرد اما یک CDP timeout غیرمرتبط بعداً مشاهده شد؛ در 3 اجرای متوالی تکرار نشد.

## 4) Benchmark Performance

Baseline سناریوهای درخواستی اجرا شد (`scripts/perf-benchmark.js`, `reports/task-015/performance-baseline.json`):

| سناریو | Avg CPU % | Peak CPU % | Avg RAM MB | Peak RAM MB | Tab Switch Avg/Max ms |
|---|---:|---:|---:|---:|---:|
| 1 Active Tab | 0.1 | 0.2 | 423.9 | 424.4 | N/A |
| 5 Tabs | 0.2 | 0.8 | 439.7 | 440.0 | 7/8 |
| 10 Tabs | 0.2 | 1.1 | 458.0 | 458.6 | 7/8 |
| 20 Tabs | 0.4 | 1.4 | 490.8 | 496.6 | 10/20 |
| Background Idle | 0.1 | 0.3 | 456.3 | 463.7 | - |
| Active Navigation | 4.1 | 15.7 | 453.5 | 455.6 | avg nav 50ms |
| Media Playback | 0.3 | 1.0 | 471.1 | 474.4 | best-effort |
| Long-running | 0.7 | 6.7 | 467.6 | 468.6 | - |

**وضعیت:** `COMPLETED WITH LIMITATIONS` — baseline جمع‌آوری شد؛ runaway CPU/RAM قابل دفاعی در این اجرا مشاهده نشد، بنابراین تغییر بهینه‌سازی کد Performance Mode مبتنی بر پروفایل اعمال نشد. Before/After delta کد وجود ندارد.

جزئیات: `reports/task-015/performance-benchmark-fa.md`

## 5) وضعیت AI Providerها

| Provider/بخش | وضعیت |
|---|---|
| OpenAI-compatible adapter | COMPLETED |
| Gemini native adapter | IMPLEMENTED — LIVE VERIFICATION REQUIRED |
| Anthropic native adapter | IMPLEMENTED — LIVE VERIFICATION REQUIRED |
| Mistral/DeepSeek/xAI/Groq/Together/Fireworks/OpenRouter/Perplexity presets | IMPLEMENTED — LIVE VERIFICATION REQUIRED |
| Cohere (compatibility endpoint preset) | PARTIALLY SUPPORTED — LIVE VERIFICATION REQUIRED |
| Ollama / LM Studio local presets | IMPLEMENTED — LIVE VERIFICATION REQUIRED |
| Custom Provider | COMPLETED WITH LIMITATIONS |
| Model edit/add/remove/select/discover UI+IPC | COMPLETED WITH LIMITATIONS |
| Capability detection per-model (خودکار واقعی) | NOT VERIFIED / NOT IMPLEMENTED |
| Mock adapter tests (Gemini/Anthropic/OpenAI-compatible) | COMPLETED |

## 6) وضعیت امنیت

- `npm audit --omit=dev`: **0 vulnerabilities**
- بازبینی داخلی: contextIsolation/sandbox/nodeIntegration/webSecurity، sender validation IPC، AI credential isolation، SSRF/pinned-fetch/consent path بررسی شدند.
- E2E سناریوهای consent/replay/invalid token PASS.
- **هیچ Critical/High جدید اثبات‌شده در این بازبینی داخلی ثبت نشد.**
- **Security Gate:** `COMPLETED WITH LIMITATIONS` — بازبینی داخلی جایگزین ممیزی مستقل/تست نفوذ نیست.

جزئیات: `reports/task-015-security-gate-fa.md`

## 7) تغییرات UI

- هویت بنفش در توکن‌های dark/light و UI حفظ/تقویت شد (کار TASK 014 + حفظ در TASK 015).
- اسکرین‌شات‌های واقعی محصول گرفته شد (`reports/task-015/screenshots/product/`, `docs/assets/screenshots/`).
- Visual QA کامل قبل/بعد در همه رزولوشن‌ها/RTL/LTR: **COMPLETED WITH LIMITATIONS** (اسکرین‌شات‌های واقعی گرفته شد؛ ماتریس کامل Before/After رسمی کامل نشده).

## 8) Screenshotهای جدید

اسکرین‌شات‌های واقعی در `reports/task-015/screenshots/product/` و کپی در `docs/assets/screenshots/` شامل: main window, new tab, hamburger menu, bookmark manager, AI assistant, AI settings, account settings, performance settings, extension manager, download manager. برخی نماهای provider-specific مشابه نمای تنظیمات AI ثبت شدند (محدودیت اسکریپت capture).

## 9) تغییرات Website

- `docs/index.html`: افزودن اشاره AI assistant، به‌روزرسانی badges/feature card/screenshots.
- `docs/ai-providers.md`: به‌روزرسانی مدل Providerها برای Gemini/Anthropic native + presets و یادداشت LIVE VERIFICATION REQUIRED.
- سایت کامل (Changelog/About/Download اختصاصی جداگانه) به‌صورت کامل بازطراحی نشد. **Status: COMPLETED WITH LIMITATIONS**.

## 10) تغییرات README

- به‌روزرسانی بخش AI assistant با وضعیت واقعی adapterها/presets/محدودیت‌ها.
- افزودن بخش Screenshots.
- هم‌راستاسازی با واقعیت محصول. **Status: COMPLETED**.

## 11) نتایج تست‌ها

| بررسی | نتیجه |
|---|---|
| `npm test` | PASS — 214/214 |
| `npm run test:syntax` | PASS — 67 فایل JavaScript |
| `npm run test:e2e` | PASS — 3 اجرای متوالی، 91 checks هر اجرا، Exit 0 |
| `npm audit --omit=dev` | PASS — 0 vulnerabilities |

## 12) Production Build

- `npm run build`: **PASS** (obfuscation + electron-builder portable)
- Output اصلی: `build-staging/dist/Astarix-Browser-Portable.exe`
- کپی نهایی: `dist/Astarix-Browser-Portable.exe`

## 13) ASAR

- `build-staging/dist/win-unpacked/resources/app.asar` موجود است (size: 2,066,921 bytes).
- بررسی محتوا: شامل `lib/ai/gemini-provider.js` و `lib/ai/anthropic-provider.js`؛ فاقد `e2e-harness`.
- **Status: VERIFIED (basic checks)**.

## 14) Fuses

بررسی `@electron/fuses` روی `build-staging/dist/win-unpacked/Astarix Browser.exe`:

- `RunAsNode`: disabled
- `EnableNodeOptionsEnvironmentVariable`: disabled
- `EnableNodeCliInspectArguments`: disabled
- `EnableEmbeddedAsarIntegrityValidation`: enabled
- `OnlyLoadAppFromAsar`: enabled

**Status: VERIFIED**.

## 15) Obfuscation

- `scripts/obfuscate.js` اجرا شد و فایل‌های اصلی/main/preload/renderer/lib/ai obfuscate شدند.
- **Status: VERIFIED (build log + staging process)**.

## 16) Portable Check

- Backup فایل قبلی: `reports/task-015/backup/Astarix-Browser-Portable-1.5.1-backup.exe`
- SHA-256 قبلی: `D7222FFD4EBEE190E02D049B77E0125EAA1319CAF55EB43BD43EE3C9F9C52964`
- Smoke test portable جدید: process اجرا شد و پس از 8 ثانیه زنده بود؛ سپس خاتمه داده شد. **PASS (basic smoke)**.
- SHA-256 جدید: `198919142816F0319C2455C0852B9EDE27AF221A7DD5920E35E6A4947A666D6C`

## 17) Git Commit / Tag / Release

- Commits: `413ce65` (TASK 015 main), `07d1ace` (final report update), tag on `07d1ace`
- Tag: `v1.6.0`
- GitHub Release URL: https://github.com/mrlurix/astarix-browser/releases/tag/v1.6.0
- فایل منتشرشده: `Astarix-Browser-Portable.exe` + `Astarix-Browser-Portable.exe.sha256.txt`
- SHA-256 فایل منتشرشده: `198919142816f0319c2455c0852b9ede27af221a7dd5920e35e6a4947a666d6c`

## 18) محدودیت‌های باقی‌مانده

- تأیید زنده Providerهای ابری/محلی انجام نشده (LIVE VERIFICATION REQUIRED).
- تشخیص خودکار per-model capability/context window کامل نیست.
- Visual QA ماتریس کامل قبل/بعد و برخی اسکرین‌شات‌های provider-specific متمایز کامل نیست.
- Website modernization کامل نیست.
- بازبینی امنیتی داخلی جایگزین ممیزی مستقل نیست.

## 19) وضعیت نهایی

**COMPLETED WITH LIMITATIONS** — انتشار انجام شد. Gates اصلی فنی سبز بودند (214/214 unit، 67 syntax، 3×E2E 91 checks، audit 0، build/asar/fuses/obfuscation/portable smoke PASS). محدودیت‌ها به‌صورت شفاف ثبت شده‌اند و نباید به‌عنوان Fully Supported گزارش شوند.