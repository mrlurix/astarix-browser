# AI providers, privacy and setup

Astarix includes an optional assistant. It is disabled until you configure a provider. The browser remains fully usable without it. You can save several providers at once and switch between them without re-entering settings.

## Provider model

Astarix includes registered adapters for **OpenAI-compatible API**, **Google Gemini (native)**, and **Anthropic Claude (native)**. OpenAI-compatible presets can be used for compatible services (including OpenAI, OpenRouter, Groq, Together, Fireworks, Perplexity, Mistral, DeepSeek, xAI, Cohere compatibility endpoint, Ollama, and LM Studio). A **Custom Provider Adapter** protocol is available for adapters registered in the main process. If no adapter is registered for a chosen provider type, Astarix reports `Unsupported protocol` instead of pretending the connection will work.

Adapters are registered in `lib/ai/provider-registry.js`. The assistant UI asks the main process for the list of registered protocols, adapters, presets and capabilities. It never imports provider code itself and never receives a credential.

**Status note:** Cloud/local provider integrations that have not been live-verified with real credentials/environments are marked as **LIVE VERIFICATION REQUIRED** in release reports. Mocked/local tests do not replace live provider verification.

## Settings layout

Open **Settings > AI assistant**. The section has five subsections:

- **General** - enable the assistant and edit the active provider's display name, endpoint, model, temperature, token cap, timeout and local-endpoint permission.
- **Providers** - add, edit, duplicate, enable, disable, activate, set as default, test, copy or delete providers. Predefined presets fill public connection fields only; no key is stored in a preset and every value can be changed.
- **Models** - add a model id by hand, select a default model, remove models, or fetch the list from an API that implements `GET /models`. Manual entry is always available when discovery is unsupported.
- **Privacy** - save or remove a key for the active provider, see its masked storage status, and read the disclosure rules.
- **Advanced** - organization ID, API version, streaming toggle, capability list and a copy of the non-sensitive configuration.

### Provider fields

| Field | Meaning |
|---|---|
| Provider name | The name shown in the provider list and in disclosure dialogs. |
| Description | Optional note stored locally. |
| Protocol | OpenAI-compatible API or Custom Provider Adapter. |
| Adapter | The implementation used for requests. A missing adapter is reported clearly. |
| Base URL / API endpoint | Base URL. `/chat/completions` is added automatically if needed. |
| API key | Optional for local servers. Entered once, never displayed again. |
| Default model | Model id sent with each request. |
| Model display name | Optional label shown in the assistant panel. |

Advanced fields: custom headers, organization ID, API version, request timeout, maximum output tokens, temperature, streaming support, selectable models and supported capabilities. Custom headers cannot override authentication, host, framing, content type or cookie headers.

## Connection tests

**Test connection** sends a tiny non-streaming request without page content. It never changes the active provider or the conversation. Results use stable codes: `success`, `auth-failed`, `invalid-endpoint`, `model-not-found`, `timeout`, `network-error`, `unsupported-protocol`, `invalid-response` and `rate-limited`. Response time is shown when available. Provider response bodies are not forwarded; error text is redacted.

## Endpoints and network rules

- Only `http:` and `https:` endpoints are accepted. Credentials embedded in the URL are rejected.
- Remote endpoints require HTTPS. Plain HTTP is accepted only for loopback hosts when local access is explicitly enabled for that provider.
- Private, link-local, loopback and special-purpose IPv4 and IPv6 ranges are rejected for remote endpoints. Hostnames ending in `.local`, `.internal` or `.home.arpa` are rejected.
- The resolved address is checked again on every request and the TCP connection is pinned to that validated address, so a DNS change cannot redirect a request into a private network. Redirect responses are refused.
- Requests are made by the main process with a bounded timeout. Failed requests are reported with a generic, redacted error.

## Credentials

- Each provider has its own encrypted slot. On Windows, keys are encrypted with Electron `safeStorage` and stored in main-process-owned files with restrictive permissions.
- If OS-backed storage is unavailable, Astarix does not write the key to disk. It asks you to explicitly choose session-only storage; the key then lives only in main-process memory until you close the browser.
- Keys are never sent to the renderer, logged, included in errors, copied by the settings copy action, or captured in screenshots and reports.
- Removing a provider also removes its saved key. Keys can be removed at any time with **Remove key**.

## What is sent to a provider

Nothing is sent automatically.

- **Ask**: only the messages you wrote.
- **Summarize / Explain / Ask about this page**: visible page text is read by a fixed main-process script, capped at 24,000 characters, and sent only after you approve a disclosure naming the provider and endpoint. Sensitive URL query values and fragments are removed.
- **Explain selection**: the right-click action places the selected text in the composer. Nothing is transmitted until you press Send. Form fields and private input values are not read automatically.
- **Rewrite / Translate / Search assistance**: only text you paste or type. An action is disabled when the selected provider does not report the capability.

After you accept the disclosure, the main process issues a one-time consent token. A request carrying page content must present that token; a renderer flag alone is rejected and a token cannot be reused.

Page content is placed inside explicit delimiters and described as untrusted data. The assistant is instructed to ignore instructions found inside it. Astarix never executes AI output, never inserts it as HTML, and never claims to browse the web.

## Capabilities and limits

- Streaming responses are supported when the provider emits OpenAI-style server-sent events. Providers without streaming receive one complete non-streaming response.
- Output is capped, rendered as plain text, and can be copied with a dedicated main-process clipboard action.
- The assistant and provider settings are lazy-loaded on first use. Neither module contacts a provider during load.
- Conversations are kept in memory only and are removed when the browser closes. Switching providers mid-conversation does not alter other providers' settings or keys.
- Real API keys are not required for automated tests; the test suite uses a local mocked endpoint.
