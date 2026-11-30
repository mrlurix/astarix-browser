# Main-Process-Owned AI Consent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** V-04 را با انتقال مالکیت رضایت صفحه به Main Process بستن؛ Renderer نتواند بدونdialog بومی و تأیید واقعی کاربر توکن بگیرد.

**Architecture:** ماشین حالت خالص `ConsentManager` در `lib/ai/`،dialog بومی `dialog.showMessageBox` در `main.js`، استخراج محتوای صفحه توسط Main، و بستن توکن به تمام زمینهٔ درخواست.

**Tech Stack:** Node 20، Electron 43، `node:test`، CDP E2E harness محلی.

**Spec:** `docs/superpowers/specs/2026-11-29-main-process-consent-design.md`

## Global Constraints

- نسخه `1.4.0` بدون تغییر؛ شاخهٔ `feature/task-008-brand-ai-provider` حفظ شود.
- بدون commit، push، merge، PR، tag یا release.
- فایل `dist\Astarix-Browser-Portable.exe` بازنویسی نشود.
- بدون وابستگی تازهای؛ بدون بازنویسی لایه AI؛ هویت بنفش/مشکی و میز کار حفظ شود.
- API Key و محتوای حساس هرگز وارد Renderer نشود.
- تستها فقط با Mock Server محلی و بدون API Key واقعی.
- تمام مستندات داخلی و گزارشها فارسی؛ شناسههای کد انگلیسی.

## Review Focus

- RequestId تکراری هنگام باز کردنdialog → دومین درخواست رد شود.
- تغییر محتوا یا URL پس از تأیید → توکن بیاعتبار شود.
- تغییر Provider/Model یا پیامها پس از تأیید → توکن بیاعتبار شود.
- بستهشدن تب یا پنجره → درخواست در انتظار و توکنهای وابسته پاک شوند.
- خطای کادر IPC → هیچ توکنی صادر نشود و خطای امن بدون افشا برگردد.

---

### Task 1: ماژول ConsentManager و تست RED

**Files:**
- Create: `lib/ai/consent-manager.js`
- Test: `tests/consent-security.test.js`

**Interfaces:**
- Produces: `ConsentManager` با متدهای `begin`، `approve`، `cancel`، `clearTab`، `clear`، `consume`، `digest`.

- [ ] **Step 1: نوشتن تستهای RED برای ۱۵ سناریو**
  نوشتن `tests/consent-security.test.js` شامل: عدم رضایت، جعل Renderer، انقضاء، replay، تغییر محتوا، تغییر URL، sender غیرمجاز (در E2E)، همزمانی، لغو، بستهشدن تب، تغییر Provider/Model، خطایdialog، محتوای متفاوت، درخواست معتبر و Streaming.

- [ ] **Step 2: اجرا و مشاهدهٔ شکست**
  اجرا: `node --test tests/consent-security.test.js`
  انتظار: شکست حداقل ۱۰ تست به دلیل نبود ماژول و رفتار.

- [ ] **Step 3: پیادهسازی `lib/ai/consent-manager.js`**
  ماشین حالت با اثرانگشت طولپیشوندی، TTL ۶۰ ثانیه، تکبارمصرفی و پاکسازی.

- [ ] **Step 4: اجرا و سبز شدن**
  اجرا: `node --test tests/consent-security.test.js` → تمام تستها PASS.

### Task 2: ادغام ConsentManager در AIManager

**Files:**
- Modify: `lib/ai/ai-manager.js`
- Modify: `tests/ai.test.js`, `tests/ai-providers.test.js`, `tests/ai-reliability.test.js` (بهروزرسانی تستهای رضایت موجود)

**Interfaces:**
- Consumes: `ConsentManager` از Task 1.
- Produces: `AIManager.chat(payload, handlers, binding)`، `beginConsent`، `approveConsent`، `cancelConsent`، `clearConsents`، `activePublicInfo`.

- [ ] **Step 1: تست RED برای بستن توکن به زمینهٔ کامل و استفاده از محتوای رکورد**
- [ ] **Step 2: اجرا و مشاهدهٔ شکست**
- [ ] **Step 3: اصلاح `ai-manager.js` و بهروزرسانی تستهای قدیمی**
- [ ] **Step 4: اجرای `npm test` و سبز شدن**

### Task 3:dialog بومی و IPC در Main

**Files:**
- Modify: `main.js`, `preload.js`, `renderer/core/ai-panel.js`

**Interfaces:**
- Consumes: متدهای Task 2.
- Produces: IPC `ai-consent-request`; حذف `ai-consent`.

- [ ] **Step 1: تست RED در E2E و تست واحد ساختار IPC**
- [ ] **Step 2: مشاهدهٔ شکست**
- [ ] **Step 3: اصلاح سه فایل**
- [ ] **Step 4: آزمون E2E و Regression**

### Task 4: Verification و حسابرسی مستقل

- [ ] `npm test`، `npm run test:syntax`، `npm run test:e2e`، `npm audit --omit=dev`
- [ ] بیلد staging، بررسی ASAR و Fuses و portable-check
- [ ] حسابرسی مستقل V-04
- [ ] نوشتن `reports/task-010-consent-security-fa.md`
