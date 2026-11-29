# طرح اجرایی: نسل بعدی رابط و دستیار هوش مصنوعی Astarix

> **For agentic workers:** implement this plan task-by-task in the branch `feature/task-007-nextgen-ai-redesign`.

**Goal:** جایگزینی کامل هویت بصری Task 006 با یک زبان طراحی «میز کار دقیق» و افزودن دستیار هوش مصنوعی کاملاً کارآمد و امن با معماری قابلگسترش ارائهدهنده.

**Architecture:** رابط بدون فریمورک و بر معماری RN-style فعلی بازنویسی میشود. تمام درخواستهای هوش مصنوعی در فرآیند اصلی از طریق ماژولهای `lib/ai/` انجام میشوند و `renderer` تنها پیامهای متنی و قابلیتها را میبیند.

**Spec:** `docs/superpowers/specs/2026-11-29-nextgen-ai-redesign-design.md`

## Global Constraints

- نسخهٔ `1.4.0` و release/tree `dist/Astarix-Browser-Portable.exe` تغییر نمیکند.
- بدون framework جدید؛ بدون `allowpopups`؛ بدون کاهش امنیت Electron؛ بدون ارسال زمینهٔ صفحه بدون رضایت.
- تمام گزارشها و توضیحات توسعهای فارسی، مستندات عمومی انگلیسی.
- `npm test`، `npm run test:syntax`، `npm run test:e2e`، `npm audit --omit=dev` قبل از اتمام باید بگذرند.

## Review Focus

- نشانیهای خصوصی و حملات SSRF حتی پس از تغییر DNS.
- افشای کلید در لاگ، خطا، عکس یا گزارش.
- تزریق دستورالعمل از محتوای صفحه به دستیار.
- شکستهشدن نقاشی webview هنگام باز شدن پنل کناری.
- از دست رفتن شناسهها و کلاسهایی که E2E و `dom.js` به آنها وابستهاند.

---

### Task 1: معماری ارائهدهندگان هوش مصنوعی
**Files:** `lib/ai/provider-base.js`, `openai-compatible-provider.js`, `provider-registry.js`, `ai-validation.js`, `ai-storage.js`, `ai-manager.js`, `tests/ai.test.js`
**Interfaces:** `AIValidation.validateEndpoint`, `validateMessages`, `validateConfig`, `sanitizePageText`, `redact`; `AIStorage` with `safeStorage`; `AIManager.listProviders/configure/setKey/test/chat/cancel/clearState/getPublicState`.

### Task 2: امنیت IPC و ذخیرهٔ کلید
**Files:** `main.js`, `preload.js`, `package.json`, `scripts/obfuscate.js`
**Interfaces:** `window.electronAPI.ai*` with sender-validated handlers and stream events.

### Task 3: هویت بصری و ساختار رابط
**Files:** `renderer/index.html`, `renderer/styles.css`, `renderer/core/{ui,dom,config,state,panels,reader}.js`
**Interfaces:** new tokens, workbench layout, new tab desk, docked panel infrastructure, preserved test IDs.

### Task 4: پنل هوش مصنوعی و قابلیتها
**Files:** `renderer/core/ai-panel.js`, `renderer/app.js`
**Interfaces:** toolbar entry, NTP entry, context-menu actions, streaming UI, consent flows, AI settings section.

### Task 5: تستها و مستندات
**Files:** `scripts/e2e.js`, `scripts/ui-shots.js`, `README.md`, `CHANGELOG.md`, `docs/ai-providers.md`, `reports/task-007-nextgen-ai-redesign-fa.md`
**Interfaces:** mocked provider server, visual QA screenshots, exact results.

### Task 6: بیلد مرحلهای و تحویل
**Files:** `scripts/portable-check.js` (optional staging path)
**Interfaces:** independent verification of staging artifact without touching known-good EXE; final diff review; no merge.
