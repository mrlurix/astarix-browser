# Changelog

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
