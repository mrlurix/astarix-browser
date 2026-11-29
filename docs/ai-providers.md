# AI providers, privacy and setup

Astarix includes an optional assistant. It is disabled until you add a provider. The browser remains fully usable without it.

## Provider model

Astarix ships one built-in adapter: **OpenAI-compatible API**. It works with any service that exposes the OpenAI chat-completions shape, including local servers such as Ollama or LM Studio. The adapter is registered in `lib/ai/provider-registry.js`; new adapters can be added without changing the interface.

The assistant UI asks the main process for the list of registered providers and their capabilities. It never imports provider code itself.

## Configuration

Open **Settings > AI assistant**. Available fields:

| Field | Meaning |
|---|---|
| Enable assistant | Allows AI requests. Off by default. |
| Provider | Registered provider adapter. |
| Display name | The name shown in the panel and in disclosure dialogs. |
| API endpoint | Base URL. `/chat/completions` is added automatically if needed. |
| API key | Optional for local servers. Entered once, never displayed again. |
| Model | Model name sent with each request. |
| Temperature | Generation setting where supported. |
| Max response tokens | Output cap where supported. |
| Request timeout | 5 to 120 seconds. |
| Allow local endpoint | Required for plain HTTP on `localhost` or `127.0.0.1`. |

Use **Test connection** to send a tiny request without page content. **Clear conversation** removes the in-memory transcript. **Reset provider configuration** restores defaults. A saved key is never shown; only its storage mode is reported.

## Endpoints and network rules

- Only `http:` and `https:` endpoints are accepted. Credentials embedded in the URL are rejected.
- Remote endpoints require HTTPS. Plain HTTP is accepted only for loopback hosts when **Allow local endpoint** is enabled.
- Private, link-local, loopback and special-purpose IP ranges are rejected for remote endpoints. Hostnames ending in `.local`, `.internal` or `.home.arpa` are rejected.
- The resolved address is checked again on every request and the TCP connection is pinned to that validated address, so a DNS change cannot redirect a request into a private network. Redirect responses are refused.
- Requests are made by the main process with a bounded timeout. Failed requests are reported with a generic, redacted error.

## Credentials

- On Windows, keys are encrypted with Electron `safeStorage` and stored in a main-process-owned file with restrictive permissions.
- If OS-backed storage is unavailable, Astarix does not write the key to disk. It asks you to explicitly choose session-only storage; the key then lives only in main-process memory until you close the browser.
- Keys are never sent to the renderer, logged, included in errors, or captured in screenshots and reports.
- Keys can be removed at any time with **Remove key**.

## What is sent to a provider

Nothing is sent automatically.

- **Ask**: only the messages you wrote.
- **Summarize / Explain / Ask about this page**: visible page text is read by a fixed main-process script, capped at 24,000 characters, and sent only after you approve a disclosure naming the provider and endpoint. Sensitive URL query values and fragments are removed.
- **Explain selection**: the right-click action places the selected text in the composer. Nothing is transmitted until you press Send. Form fields and private input values are not read automatically.
- **Rewrite / Translate / Search assistance**: only text you paste or type.
- Translation through the existing web provider remains separate and is disclosed before opening.

Page content is placed inside explicit delimiters and described as untrusted data. The assistant is instructed to ignore instructions found inside it. Astarix never executes AI output, never inserts it as HTML, and never claims to browse the web.

## Capabilities and limits

- Streaming responses are supported when the provider emits OpenAI-style server-sent events. Non-streaming JSON responses also work.
- Output is capped, rendered as plain text, and can be copied with a dedicated main-process clipboard action.
- The assistant panel is loaded on first use, keeps its width, and can be closed without losing your browser tabs.
- Conversations are kept in memory only and are removed when the browser closes.
- Real API keys are not required for automated tests; the test suite uses a local mocked endpoint.
