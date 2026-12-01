# Astarix Browser

[![Release](https://img.shields.io/github/v/release/mrlurix/astarix-browser?style=flat-square&color=2f8f87)](https://github.com/mrlurix/astarix-browser/releases/latest)
[![License](https://img.shields.io/github/license/mrlurix/astarix-browser?style=flat-square&color=2f8f87)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-8b3eff?style=flat-square)](https://github.com/mrlurix/astarix-browser/releases/latest)
[![Website](https://img.shields.io/badge/website-astarix.mrlurix.github.io-8b3eff?style=flat-square)](https://mrlurix.github.io/astarix-browser/)

A fast, private, and fully customizable desktop web browser for Windows, built on Electron 43 and Chromium 143. It pairs a restrained native workbench interface in the Astarix purple and near-black brand with an optional AI assistant that uses any provider you configure yourself. Dark and light themes, seven accent colors with purple as the default, three search engines, a useful start page, and zero telemetry.

🌐 **Website:** https://mrlurix.github.io/astarix-browser/
⬇️ **Download:** [Astarix-Browser-Portable.exe](https://github.com/mrlurix/astarix-browser/releases/latest/download/Astarix-Browser-Portable.exe) (portable, no install needed)

![Astarix logo](docs/assets/logo.png)

![Astarix main window](docs/assets/shot-main.png)
![Astarix settings](docs/assets/shot-settings.png)

## Features

**Browsing**
- Multi-tab browsing with pin, duplicate, close-other, close-right and reopen-closed-tab actions
- Smart omnibox: type a URL to go there, type anything else to search
- Three search engines (Google, Bing, DuckDuckGo) with live suggestions and one-click cycling
- Find in Page (`Ctrl+F`) with next/previous matches and match counts
- Session restore with validated, crash-tolerant snapshots and a startup preference
- HTTPS-only mode with explicit retry after a failed upgrade; certificate validation is never disabled
- URL drag-and-drop into the current tab, page screenshots and a sanitized Reader Mode with light/dark reading themes
- Page zoom (30%–300%), keyboard shortcuts (`Ctrl+T/W/L/R/D/F`, `Ctrl+Shift+T`, `F12`), real fullscreen mode
- Chrome-style right-click menu: back/forward/reload, cut/copy/paste, open link in new tab, copy link, save image, search selection, inspect

**Privacy**
- Lightweight, domain-based ad/tracker blocking with a bundled fallback, safe EasyList domain-rule refreshes, trusted-site exceptions and blocked-request statistics
- Browsing-data controls for history, cookies, cache, local storage, IndexedDB, service workers and other site storage
- No telemetry, account or cloud synchronization

**New Tab page**
- A compact work desk with the date, a full-width search field and a direct assistant entry point
- Frequent sites from your bookmarks and a recent-pages list, both rendered as plain text
- Optional bookmarks bar with Chromium-compatible folder labels
- Custom background color, show/hide shortcuts

**AI assistant** (optional, disabled until you configure a provider)
- One toolbar entry point, a docked side panel and three browser-menu actions
- Ask questions, summarize or explain the current page, translate, rewrite text and improve search queries
- Explicit context-menu action for selected text; nothing is sent automatically
- Multiple custom providers saved at once, with add, edit, duplicate, enable, default, activation and deletion controls
- Native adapters for **Google Gemini** and **Anthropic Claude**; OpenAI-compatible adapter for compatible providers/presets
- Presets include OpenAI, OpenRouter, Groq, Together, Fireworks, Perplexity, Mistral, DeepSeek, xAI, Cohere (compatibility endpoint), Ollama (local), LM Studio (local), and custom endpoints
- Manual model entry/edit/removal, API model discovery where supported, default/active model selection, and streaming or single-response modes
- Capability/model metadata UI (streaming, vision, tools, JSON output, function calling, context window) — values are shown honestly; unsupported/unknown capabilities are not advertised as active
- Detailed connection results such as success, authentication failure, invalid endpoint, missing model, timeout, rate limit and unsupported protocol
- Cloud/local provider live verification requires real credentials/environment and is tracked as **LIVE VERIFICATION REQUIRED** where not yet verified
- Full privacy details and setup instructions in [docs/ai-providers.md](docs/ai-providers.md)

**Personalization**
- Dark, light and follow-system themes, seven accent colors applied across the whole UI, with the purple and near-black Astarix brand as the default
- Optional website darkening with per-site exceptions
- Startup choice: previous session, blank new tab or your own homepage URL
- Default zoom level, custom downloads folder, everything persisted locally

**Library**
- History (last 200 pages), bookmarks (last 500), and a download manager with progress, pause, resume, cancel, reveal and open actions
- Chromium/Netscape bookmark import/export with folder hierarchy
- Download metadata persists locally; filesystem actions use only main-process-owned records

**Extensions**
- Load unpacked Chromium extensions from a folder, install by Chrome Web Store ID/link, or install an offline `.crx`
- Manifests are screened before loading: dangerous permissions are rejected, broad content-script injection is rejected, and broad host access requires explicit consent

## Security model

Astarix is hardened on two fronts:

**Protecting you from the web**
- Renderer runs sandboxed with `contextIsolation`, no Node integration, and a strict Content Security Policy
- Sensitive permissions are denied by default: geolocation, camera/mic (`media`), notifications, USB/serial/HID/Bluetooth, clipboard-read, and display-capture
- Non-HTTP(S) navigation, redirects, popups and webview sources are blocked; `will-attach-webview` strips preloads, removes `allowpopups`, disables nested webviews and locks down preferences
- Every IPC handler validates the sender and its payload; file paths and download identifiers never cross from the renderer as authoritative values
- Every download goes through a Save dialog; filenames are sanitized and duplicate default names are avoided
- Reader Mode builds a clean DOM from text and validated links/images; website scripts and active elements are not copied
- All user input (URLs, titles, suggestions, settings) is validated, length-capped, and rendered as text; stored data is schema-validated on load
- Update checks use the official GitHub API; release links open only through validated main-process `shell.openExternal`
- AI credentials stay in separate main-process OS-backed slots for each provider; the renderer only sees a masked status flag, never a key
- AI endpoints accept only http(s), remote endpoints require HTTPS, local endpoints are loopback-only and opt-in, and each connection is pinned to an address validated at request time to stop DNS rebinding
- Page text, selected text and pasted text are sent only after an explicit action; a disclosure names the provider and endpoint first, and the main process issues a one-time consent token that must accompany any request carrying page content
- Page text is capped, stripped of sensitive URL parameters and wrapped as untrusted data; AI output is rendered as text and never executed
- Network responses are capped in the pinned connection layer and provider error bodies are not returned to the interface
- IPC sender identity, payload caps and a validated message schema apply to every AI request; redirects are refused

**Protecting the app from tampering**
- Production builds are obfuscated (`javascript-obfuscator`) and packaged with Electron Fuses: `RunAsNode` off, Node-options/CLI-inspect disabled, asar integrity validation on, app loads from asar only
- Remote debugging switches and site-isolation-disabling flags are blocked at startup

## Screenshots

| Main window | AI settings | Settings |
|---|---|---|
| ![Main window](docs/assets/screenshots/01-main-window.png) | ![AI settings](docs/assets/screenshots/06-ai-settings.png) | ![Settings](docs/assets/screenshots/11-performance-settings.png) |

## Download

Grab the latest portable build from the [Releases page](https://github.com/mrlurix/astarix-browser/releases/latest):

- **Astarix-Browser-Portable.exe** (~90 MB) — just run it, no installation, no admin rights.

## Build from source

Requirements: [Node.js](https://nodejs.org/) 18+ and npm.

```bash
git clone https://github.com/mrlurix/astarix-browser.git
cd astarix-browser
npm install
npm start        # run in development mode
npm test         # unit + security regression tests
npm run test:e2e # real Electron integration tests (local fixtures)
npm run build    # obfuscate + package -> build-staging/dist/Astarix-Browser-Portable.exe
```

> Note: if `npm install` skips Electron's postinstall (strict script policies), run `node install.js` inside `node_modules/electron` once to fetch the binary.

## Architecture

The renderer follows a **layered, React-Native-style architecture** — declarative
components, one-way data flow, and a single source of truth — with **zero runtime
dependencies** (no React/Virtual-DOM shipped to users).

```
astarix-browser/
├── main.js                 # Main process: window, menus, downloads, permissions,
│                           # anti-tamper switches, low-end resource tuning
├── preload.js              # Minimal context-bridge API
├── renderer/
│   ├── core/
│   │   ├── rn.js           # RN primitives: View / Text / Pressable / mount
│   │   ├── store.js        # Reactive store + emitter (batched notifications)
│   │   ├── config.js       # Engines, accents, limits, validators, persistence
│   │   ├── dom.js          # Lazy element registry (load-order independent)
│   │   ├── state.js        # Single source of truth + all actions
│   │   ├── ui.js           # Pure render functions (no side effects)
│   │   ├── panels.js       # Panel/menu orchestration
│   │   ├── tabpool.js      # Optional capped keep-alive webviews
│   │   ├── reader.js       # Sanitized article extraction/view
│   │   ├── bookmark-io.js  # Inert Chromium bookmark import
│   │   ├── translation.js  # Disclosed translation providers
│   │   ├── ai-panel.js     # Lazy-loaded assistant panel
│   │   └── ai-settings.js  # Lazy-loaded provider, model and privacy settings
│   ├── app.js              # Wiring only — events, subscriptions, boot
│   ├── index.html
│   └── styles.css
├── lib/
│   ├── adblock.js          # Domain filter matcher + safe refresh cache
│   ├── session-store.js    # Atomic validated session persistence
│   ├── bookmarks.js        # Shared Chromium bookmark format
│   ├── updater.js          # Official GitHub release metadata client
│   ├── validation.js       # Main-process IPC schemas
│   └── ai/                 # Provider registry and presets, config manager,
│                           # credential slots, model registry, connection tester,
│                           # pinned connection, streaming handler and adapters
├── scripts/
│   ├── obfuscate.js        # Staging + JS obfuscation for production builds
│   └── after-pack.js       # Electron Fuse configuration
└── docs/                   # Project website (GitHub Pages)
```

**Data flow:** `app.js` wires events → actions in `core/state.js` mutate the store →
subscribers re-render the pure views in `core/ui.js`. Nothing else touches the DOM.

## Performance on weak systems

Astarix is built to stay usable on low-end PCs:

- **Automatic low-end profile** — on machines with ≤2 CPU cores or ≤4 GB RAM the app
  uses a 192 MB renderer heap limit, an 8 MB disk cache, a single raster thread and
  disables GPU compositing, partial raster, back-forward cache and lazy-frame loading.
- **Performance mode** (⚙ Settings → Performance) — `Auto` / `On` / `Off`.
  When active it strips animations, backdrop blur, box shadows and the logo glow,
  which removes most GPU compositing work on integrated graphics.
- **Optional keep-alive** — disabled by default; when enabled, only 1–3 recent pages
  remain live. Older guests are stopped and removed instead of accumulating indefinitely.
- **Batched rendering** — store notifications are coalesced into one paint per tick.
- **Capped state** — max 30 tabs, 8 pinned tabs, 200 history entries, 50 downloads and 500 bookmarks.
- **Lazy panels** — panel contents are rendered only when opened.
- **Spellcheck, component updates, sync and domain reliability** are disabled.

The ~200 MB RAM goal is below the measured blank-Electron baseline on this project.
Performance work therefore targets idle CPU, bounded live renderers and honest measurements rather than an unrealistic fixed RAM number.

## Tech stack

- **Electron 43** · **Chromium 143** · HTML/CSS/JS (no framework)
- Build: `electron-builder` (portable target), `javascript-obfuscator`, `@electron/fuses`

## License

MIT — see [LICENSE](LICENSE).
