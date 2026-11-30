# Changelog

## v1.5.1 — 2026-12-01

### Fixed

- **Main process crash:** Fixed `ReferenceError: sendToRenderer is not defined` when a webview favicon update event fired. Added a guarded renderer bridge (`lib/renderer-bridge.js`) that only sends to a valid, non-destroyed main window webContents and added listener cleanup on guest destruction.
- **Google sign-in configuration:** OAuth configuration is now resolved from predictable locations (`ASTARIX_GOOGLE_CLIENT_ID`, `userData/oauth-config.json`, portable executable directory, executable directory). Missing configuration no longer crashes the app; account state reports `Configuration required / نیازمند پیکربندی` with bilingual guidance, and sign-in is disabled until configured. No password is collected; tokens remain encrypted in main process secure storage.

### Testing

- Added regression tests for renderer bridge guards, main-process sendToRenderer definition/use order, favicon listener cleanup, and OAuth config resolution/fallback behavior.

## v1.5.0 — 2026-12-01

### Added

- Optional AI assistant with a provider-independent architecture, OpenAI-compatible adapter, custom endpoints and models, streaming replies, connection tests and configurable timeouts.
- Docked assistant panel with ask, summarize, explain, rewrite and translation actions, plus a disclosure step before any page content is shared.
- Context-menu action for selected text, browser-menu actions and a keyboard shortcut for the assistant.
- Dedicated AI settings section with masked key status, secure credential storage, session-only fallback with explicit consent, and provider reset.
- New Tab work desk with frequent sites, recent pages and a direct assistant entry point.
- Multiple custom AI providers with add, edit, duplicate, enable, disable, default, activate and delete controls.
- Provider presets, custom headers, organization ID, API version and a transparent custom adapter protocol.
- Manual model entry, API model discovery, model selection and a connection tester with distinct result codes.
- Bookmark Manager: edit title/URL, folder create/rename/safe delete, move between folders, drag & drop reordering, search, favicon display, context menu and persistent storage.
- Recent Pages A1 behavior: left click opens in active tab, middle/Ctrl+click opens in new tab.
- Real GitHub update flow: release check with asset metadata, download progress/cancel, SHA-256 verification, Authenticode status check, verified install with restart, backup and rollback script.
- Account settings section with official Google OAuth PKCE sign-in/sign-out (no password collection, not Chrome Sync) and encrypted token storage when OS secure storage is available.
- WebAuthn/passkey permission support for HTTP(S) origins in Electron.

### Changed

- Replaced the previous interface with a distinct workbench identity: graphite and warm paper surfaces, a teal signal colour, monospaced metadata, docked library and settings panels, and a single restrained SVG icon system.
- Settings are organised as a numbered section index with clearer spacing and accessible control names.
- Reader Mode follows the new palette.
- Restored the official Astarix purple and near-black brand identity across both themes while keeping the workbench structure, spacing, numbered settings and docked panels unchanged. The default accent is now purple; previously saved accent choices remain valid.
- AI settings are organised into General, Providers, Models, Privacy and Advanced subsections, loaded only when opened.

### Security

- AI credentials stay in main-process OS-backed storage and are never exposed to the renderer.
- Provider endpoints are restricted to HTTPS, with opt-in loopback-only HTTP; private addresses and redirect targets are rejected and resolved addresses are rechecked on each request.
- Page content requires explicit consent, is size-limited and stripped of sensitive URL parameters, and is treated as untrusted data. AI output is plain text and is never executed.
- All AI IPC uses sender validation, capped payloads and strict schemas.
- Each provider has an isolated encrypted credential slot; custom headers cannot override authentication, host, framing or content type, and no provider body text is forwarded in test results.
- Switching providers mid-conversation leaves other providers' settings and keys untouched.
- Update files are never executed without SHA-256 verification; invalid Authenticode signatures are rejected. Missing signatures are reported.

### Testing

- Added unit tests for provider registration, validation, credentials, consent, timeouts, cancellation and streaming.
- Expanded Electron integration coverage with a mocked local provider, including masked keys, unsafe endpoint rejection, consent acceptance and cancellation, and streamed plain-text responses.
- Added bookmark manager unit tests and Phase 12 favicon/menu tests.

## v1.4.0 — 2026-11-28

### Added

- Crash-tolerant, validated session restore with active-tab restoration and startup controls.
- Find in Page with `Ctrl+F`, next/previous navigation, match counts and highlight cleanup.
- Browsing-data controls for history, cookies, cache, local storage, IndexedDB, service workers and other site storage.
- Lightweight domain-based ad/tracker blocker with bundled fallback rules, optional safe EasyList domain-rule updates, trusted sites and statistics.
- Pin/unpin, duplicate, close-other, close-right and reopen-closed-tab actions.
- HTTPS-only mode with explicit HTTP retry after a failed HTTPS upgrade.
- Copy Page Address, URL drag-and-drop, PNG page screenshots and sanitized Reader Mode with light/dark reading themes.
- Follow-system theme and optional website darkening with per-site exceptions.
- Download pause, resume, cancel, reveal and safe open actions with progress and persisted metadata.
- Functional bookmarks bar and Chromium/Netscape bookmark import/export with folder hierarchy.
- Disclosed Google Translate web provider and extensible provider interface.
- Official GitHub release checker with release notes and validated main-process external links.
- Optional keep-alive tabs, disabled by default and capped at 1–3 live pages.
- Resource-usage measurements in About.

### Security

- Fixed `activeTab` consent screening and malformed Chrome Web Store ID/URL acceptance.
- Rejected Windows-ambiguous ZIP path segments, including trailing dots/spaces in parent components.
- Added strict IPC payload schemas and main-process ownership of filesystem paths.
- Preserved sandboxing, context isolation, navigation guards and certificate validation.
- Explicitly removed `allowpopups` and disabled nested webviews in attachment policy.
- Kept renderer filesystem access absent; bookmark files and screenshots use native main-process dialogs.
- Added 79 extension/CRX security regression tests and core validation tests.

### Testing

- Added syntax checks, Node unit/security tests and a real Electron integration suite with local fixtures.
- Integration coverage includes tabs, find, session restore/crash/corruption, HTTPS upgrades, tracker blocking, Reader Mode, bookmarks, data clearing, screenshots, downloads, PDF navigation and keep-alive lifecycle.

### Notes

- Multi-profile support remains deferred pending a partitioned-session architecture review.
- Translation uses an external web provider after explicit disclosure; no API keys are stored.
- Chromium's internal PDF viewer handles PDF pages. Direct `file://` navigation remains blocked by design.
