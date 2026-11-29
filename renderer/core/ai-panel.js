// ─────────────────────────────────────────────────────────────
// Assistant panel. Loaded on first use; no provider is contacted
// until the user sends something. All provider traffic and keys
// stay inside the main process.
// ─────────────────────────────────────────────────────────────

window.Astarix = window.Astarix || {};

(function (A) {
  if (A.aiPanel) return;

  const api = window.electronAPI || {};
  const byId = id => document.getElementById(id);
  const panel = byId('ai-panel');
  if (!panel) return;

  const transcript = byId('ai-transcript');
  const input = byId('ai-input');
  const sendBtn = byId('ai-send');
  const contextToggle = byId('ai-context-toggle');
  const chip = byId('ai-provider-chip');
  const dot = byId('ai-status-dot');
  const disclosure = byId('ai-disclosure');
  const consent = byId('ai-consent');
  const composer = byId('ai-composer');

  let conversation = [];
  let mode = 'ask';
  let mounted = false;
  let current = null;
  let counter = 0;
  let providerState = null;
  let pendingConsent = null;

  const MODE_PROMPTS = {
    'summarize-short': 'Summarize this page in a few sentences.',
    'summarize-detailed': 'Give a detailed summary of this page.',
    explain: 'Explain this page in plain language.',
    translate: 'Translate the supplied text and keep its meaning.',
    rewrite: 'Rewrite the text below for clarity and correctness.',
    'search-help': 'Suggest a better search query for:',
    'ask-page': 'What does this page say about',
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function stamp() {
    try { return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date()); }
    catch (_) { return ''; }
  }

  function scrollToEnd() { transcript.scrollTop = transcript.scrollHeight; }

  function renderEmpty() {
    transcript.textContent = '';
    transcript.appendChild(el('div', 'ai-empty', 'No conversation yet. Ask a question, or choose an action above.'));
  }

  function addMessage(role, content, flags = {}) {
    const empty = transcript.querySelector('.ai-empty');
    if (empty) empty.remove();
    const node = el('div', 'msg ' + role + (flags.busy ? ' busy' : '') + (flags.error ? ' error' : ''));
    const head = el('div', 'msg-head');
    head.appendChild(el('span', '', role === 'user' ? 'You' : 'Astarix'));
    const right = el('span', '');
    if (role === 'assistant' && !flags.busy) {
      const copy = el('button', '', 'Copy');
      copy.type = 'button';
      copy.style.background = 'transparent';
      copy.style.border = '0';
      copy.style.color = 'inherit';
      copy.style.cursor = 'pointer';
      copy.style.font = '10px var(--font-mono)';
      copy.addEventListener('click', async () => {
        const result = await api.copyAiText(content);
        A.ui.toast(result && result.ok ? 'Response copied' : 'Could not copy the response', result && result.ok ? '' : 'error');
      });
      right.appendChild(copy);
      right.appendChild(el('span', '', stamp()));
    } else {
      right.textContent = stamp();
    }
    head.appendChild(right);
    const body = el('div', 'msg-body', content);
    node.appendChild(head);
    node.appendChild(body);
    transcript.appendChild(node);
    scrollToEnd();
    return { node, body, head };
  }

  function setMode(next, prompt) {
    mode = next;
    document.querySelectorAll('#ai-panel .ai-actions button').forEach(button => {
      button.classList.toggle('active', button.dataset.aiAction === next);
    });
    if (prompt !== undefined) {
      input.value = prompt;
      contextToggle.checked = true;
    }
    updateHint();
  }

  function updateHint() {
    if (!disclosure) return;
    if (contextToggle.checked) {
      disclosure.hidden = false;
      const name = providerState && providerState.displayName ? providerState.displayName : 'the configured provider';
      disclosure.textContent = 'Including this page sends visible text and a sanitized address to ' + name + ' after your confirmation.';
    } else {
      disclosure.hidden = true;
      disclosure.textContent = '';
    }
  }

  function updateProviderStrip() {
    if (!providerState) return;
    const ready = providerState.enabled && (providerState.hasKey || providerState.allowLocal);
    chip.textContent = providerState.enabled
      ? providerState.displayName + ' / ' + (providerState.modelName || providerState.model)
      : 'Assistant disabled';
    dot.className = 'status-dot ' + (current ? 'busy' : ready ? 'ready' : 'error');
    // An action the selected provider cannot perform is disabled and says so,
    // instead of silently pretending the provider supports it.
    document.querySelectorAll('#ai-panel .ai-actions button').forEach(button => {
      const capability = button.dataset.aiAction === 'translate' ? 'translation' : null;
      const supported = !capability || !providerState.capabilities || providerState.capabilities[capability] !== false;
      button.disabled = !supported;
      button.title = supported ? '' : 'The selected provider does not support this action';
    });
  }

  async function refreshState() {
    if (!api.aiState) return;
    try {
      providerState = await api.aiState();
      updateProviderStrip();
      updateHint();
      return providerState;
    } catch (_) {
      return null;
    }
  }

  function requestConsent(displayName, endpoint) {
    return new Promise(resolve => {
      const name = byId('ai-consent-provider');
      const host = byId('ai-consent-host');
      if (!consent || !name || !host) { resolve(false); return; }
      name.textContent = displayName || 'the configured provider';
      try { host.textContent = new URL(endpoint || '').host || 'the configured endpoint'; }
      catch (_) { host.textContent = 'the configured endpoint'; }
      consent.classList.remove('hidden');
      const finish = (answer) => {
        byId('ai-consent-send').removeEventListener('click', accept);
        byId('ai-consent-cancel').removeEventListener('click', decline);
        document.removeEventListener('keydown', escape);
        consent.classList.add('hidden');
        resolve(answer);
      };
      const accept = () => finish(true);
      const decline = () => finish(false);
      const escape = event => { if (event.key === 'Escape') finish(false); };
      byId('ai-consent-send').addEventListener('click', accept);
      byId('ai-consent-cancel').addEventListener('click', decline);
      document.addEventListener('keydown', escape);
    });
  }

  function buildRequest(text) {
    const messages = conversation.concat([{ role: 'user', content: text }]).slice(-40);
    return {
      requestId: 'req-' + Date.now() + '-' + (++counter),
      mode,
      messages,
    };
  }

  async function send() {
    if (current) return;
    const text = input.value.trim().slice(0, 12000);
    if (!text) return;
    const request = buildRequest(text);
    conversation.push({ role: 'user', content: text });
    addMessage('user', text);
    input.value = '';
    const assistant = addMessage('assistant', 'Working...', { busy: true });
    current = { requestId: request.requestId, body: assistant.body, node: assistant.node, text: '' };
    updateProviderStrip();
    sendBtn.disabled = true;

    if (contextToggle.checked) {
      try {
        const page = await api.aiExtractPage();
        if (page && page.text && page.text.trim()) {
          const name = providerState && providerState.displayName ? providerState.displayName : 'the configured provider';
          const accepted = await requestConsent(name, providerState && providerState.endpoint);
          if (!accepted) {
            current.body.textContent = 'Page sharing was cancelled.';
            current.node.classList.add('error');
            current = null;
            sendBtn.disabled = false;
            updateProviderStrip();
            return;
          }
          if (api.aiConsent) {
            const grant = await api.aiConsent({ text: page.text, url: page.url || '' });
            if (grant && grant.token) request.consentToken = grant.token;
          }
          request.pageContext = { consent: true, text: page.text, url: page.url || '' };
        } else {
          A.ui.toast('No page text was available; the question was sent without page context');
        }
      } catch (_) {
        A.ui.toast('Could not read the page; continuing without page context', 'error');
      }
    }

    try {
      const result = await api.aiChat(request);
      if (result && result.error) {
        if (current) {
          current.body.textContent = result.error;
          current.node.classList.add('error');
          current.node.classList.remove('busy');
          current = null;
          sendBtn.disabled = false;
          updateProviderStrip();
        } else {
          addMessage('assistant', result.error, { error: true });
        }
      }
    } catch (err) {
      if (current) {
        current.body.textContent = err && err.message ? err.message.slice(0, 400) : 'The request failed';
        current.node.classList.add('error');
      }
      current = null;
      sendBtn.disabled = false;
      updateProviderStrip();
    }
  }

  function wireStream() {
    if (!api.onAiChunk || !api.onAiDone || !api.onAiError) return;
    api.onAiChunk(chunk => {
      if (!current || !chunk || chunk.requestId !== current.requestId) return;
      current.text += chunk.text;
      current.body.textContent = current.text;
      scrollToEnd();
    });
    api.onAiDone(done => {
      if (!current || !done || done.requestId !== current.requestId) return;
      const text = current.text || 'No response was returned.';
      conversation.push({ role: 'assistant', content: text });
      current.body.textContent = text + (done.truncated ? '\n[response truncated]' : '');
      current.node.classList.remove('busy');
      const head = current.node.querySelector('.msg-head');
      if (head) {
        const copy = el('button', '', 'Copy');
        copy.type = 'button';
        copy.style.background = 'transparent';
        copy.style.border = '0';
        copy.style.color = 'inherit';
        copy.style.font = '10px var(--font-mono)';
        copy.addEventListener('click', async () => {
          const result = await api.copyAiText(text);
          A.ui.toast(result && result.ok ? 'Response copied' : 'Could not copy the response', result && result.ok ? '' : 'error');
        });
        head.insertBefore(copy, head.lastChild);
      }
      current = null;
      sendBtn.disabled = false;
      updateProviderStrip();
    });
    api.onAiError(error => {
      if (!current || (error.requestId && error.requestId !== current.requestId)) return;
      current.body.textContent = (error && error.error) || 'The request failed';
      current.node.classList.add('error');
      current.node.classList.remove('busy');
      current = null;
      sendBtn.disabled = false;
      updateProviderStrip();
    });
  }

  function collectConfig() {
    const number = (id, fallback) => {
      const value = Number(byId(id).value);
      return isFinite(value) ? value : fallback;
    };
    return {
      enabled: byId('ai-enable').checked,
      providerId: byId('ai-provider').value || 'openai-compatible',
      displayName: byId('ai-display-name').value,
      endpoint: byId('ai-endpoint').value,
      model: byId('ai-model').value,
      temperature: number('ai-temperature', 0.3),
      maxTokens: Math.round(number('ai-max-tokens', 1200)),
      timeoutMs: Math.round(number('ai-timeout', 30000)),
      allowLocal: byId('ai-allow-local').checked,
    };
  }

  async function saveConfig() {
    if (!api.aiConfigure) return;
    const result = await api.aiConfigure(collectConfig());
    const status = byId('ai-save-status');
    if (status) status.textContent = result && result.ok ? 'Configuration saved' : (result && result.error) || 'Configuration was not saved';
    await refreshState();
    await refreshSettings();
  }

  async function refreshSettings() {
    if (!api.aiState || !api.aiProviders) return;
    try {
      const [state, catalog] = await Promise.all([api.aiState(), api.aiProviders()]);
      if (!state || state.error || !catalog || catalog.error) return;
      const select = byId('ai-provider');
      if (select && catalog.providers) {
        select.textContent = '';
        catalog.providers.forEach(provider => {
          const option = el('option', '', provider.label);
          option.value = provider.id;
          select.appendChild(option);
        });
      }
      const values = {
        'ai-enable': !!state.enabled,
        'ai-provider': state.providerId,
        'ai-display-name': state.displayName,
        'ai-endpoint': state.endpoint,
        'ai-model': state.model,
        'ai-temperature': state.temperature,
        'ai-max-tokens': state.maxTokens,
        'ai-timeout': state.timeoutMs,
        'ai-allow-local': !!state.allowLocal,
      };
      Object.keys(values).forEach(id => {
        const node = byId(id);
        if (!node) return;
        if (node.type === 'checkbox') node.checked = values[id];
        else node.value = values[id];
      });
      const keyStatus = byId('ai-key-status');
      if (keyStatus) {
        keyStatus.textContent = state.hasKey
          ? 'Key saved with ' + state.storageMode + ' storage. Its value is never displayed.'
          : 'No key stored';
      }
      const secureNote = byId('ai-secure-note');
      if (secureNote) secureNote.textContent = state.secureStorage
        ? 'Operating system credential storage is available.'
        : 'Operating system credential storage is unavailable. A key can only be kept for this session.';
      providerState = state;
      updateProviderStrip();
      updateHint();
    } catch (_) {}
  }

  function applyWidth(width, persist) {
    const clamped = Math.min(720, Math.max(300, Math.round(width)));
    panel.style.width = clamped + 'px';
    document.documentElement.style.setProperty('--ai-width', clamped + 'px');
    if (persist && A.state && A.state.updateSettings) A.state.updateSettings({ aiPanelWidth: clamped });
  }

  function wireResizer() {
    const handle = byId('ai-resizer');
    if (!handle) return;
    handle.addEventListener('pointerdown', event => {
      handle.setPointerCapture(event.pointerId);
      const move = e => applyWidth(window.innerWidth - e.clientX, false);
      const up = e => {
        applyWidth(window.innerWidth - e.clientX, true);
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
    });
    handle.addEventListener('keydown', event => {
      if (event.key === 'ArrowLeft') { event.preventDefault(); applyWidth(panel.offsetWidth + 20); }
      if (event.key === 'ArrowRight') { event.preventDefault(); applyWidth(panel.offsetWidth - 20); }
    });
  }

  function mount() {
    if (mounted) return;
    mounted = true;
    wireStream();
    wireResizer();
    composer.addEventListener('submit', event => { event.preventDefault(); send(); });
    contextToggle.addEventListener('change', updateHint);
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); send(); }
    });
    byId('ai-close').addEventListener('click', () => close());
    byId('ai-new').addEventListener('click', () => {
      conversation = [];
      renderEmpty();
      input.value = '';
      A.ui.toast('New conversation started');
    });
    byId('ai-clear').addEventListener('click', async () => {
      await api.aiClearHistory();
      conversation = [];
      renderEmpty();
      A.ui.toast('Conversation cleared');
    });
    byId('ai-open-settings').addEventListener('click', () => {
      close();
      A.panels.openPanel('settings');
      const nav = document.querySelector('#settings-nav button[data-target="settings-ai"]');
      if (nav) nav.click();
    });
    document.querySelectorAll('#ai-panel .ai-actions button').forEach(button => {
      button.addEventListener('click', () => {
        const action = button.dataset.aiAction;
        if (action === 'ask') { setMode('ask'); input.focus(); return; }
        if (action === 'summarize-short' || action === 'summarize-detailed' || action === 'explain' || action === 'ask-page') {
          setMode(action, MODE_PROMPTS[action]);
          input.focus();
          return;
        }
        setMode(action, MODE_PROMPTS[action] || '');
        contextToggle.checked = false;
        updateHint();
        input.focus();
      });
    });
    ['ai-enable', 'ai-provider', 'ai-display-name', 'ai-endpoint', 'ai-model',
      'ai-temperature', 'ai-max-tokens', 'ai-timeout', 'ai-allow-local'].forEach(id => {
      const node = byId(id);
      if (node) node.addEventListener('change', saveConfig);
    });
    byId('ai-key-save').addEventListener('click', async () => {
      const field = byId('ai-key');
      const key = field.value.trim();
      if (!key) { A.ui.toast('Enter an API key first', 'error'); return; }
      let decision = 'os';
      if (providerState && !providerState.secureStorage) {
        const accepted = window.confirm('Operating system credential storage is unavailable. Keep this key only in memory for the current session? It will be lost when Astarix closes.');
        if (!accepted) return;
        decision = 'session';
      }
      const result = await api.aiSetKey(key, decision);
      field.value = '';
      if (result && result.needsDecision) {
        A.ui.toast('An explicit storage decision is required', 'error');
      } else {
        A.ui.toast(result && result.ok ? 'Key saved' : (result && result.error) || 'The key was not saved', result && result.ok ? '' : 'error');
      }
      await refreshSettings();
    });
    byId('ai-key-clear').addEventListener('click', async () => {
      await api.aiClearKey();
      await refreshSettings();
      A.ui.toast('Saved key removed');
    });
    byId('ai-test').addEventListener('click', async () => {
      const status = byId('ai-test-status');
      status.textContent = 'Testing connection...';
      const result = await api.aiTest();
      status.textContent = result && result.ok
        ? 'Connection succeeded in ' + result.latencyMs + ' ms'
        : (result && result.error) || 'Connection failed';
    });
    byId('ai-clear-history').addEventListener('click', async () => {
      await api.aiClearHistory();
      conversation = [];
      renderEmpty();
      A.ui.toast('Conversation cleared');
    });
    byId('ai-reset').addEventListener('click', async () => {
      const result = await api.aiConfigure({
        enabled: false,
        providerId: 'openai-compatible',
        displayName: 'OpenAI-compatible',
        endpoint: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
        temperature: 0.3,
        maxTokens: 1200,
        timeoutMs: 30000,
        allowLocal: false,
      });
      A.ui.toast(result && result.ok ? 'Provider configuration reset' : 'Could not reset provider configuration');
      await refreshSettings();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !panel.classList.contains('hidden') && consent.classList.contains('hidden')) close();
    });
    const settings = A.state && A.state.store.get().settings;
    if (settings && settings.aiPanelWidth) applyWidth(settings.aiPanelWidth);
    refreshSettings();
  }

  function open(action, text) {
    mount();
    A.panels.closePanel();
    panel.classList.remove('hidden');
    document.getElementById('ai-btn').classList.add('active');
    if (action) {
      setMode(action, typeof text === 'string' && text ? undefined : MODE_PROMPTS[action]);
      if (typeof text === 'string' && text) {
        input.value = text.slice(0, 12000);
        contextToggle.checked = false;
        updateHint();
      }
    }
    refreshState();
    input.focus();
    if (A.state) A.state.updateSettings({ aiPanelOpen: true });
  }

  function close() {
    panel.classList.add('hidden');
    document.getElementById('ai-btn').classList.remove('active');
    if (current && api.aiCancel) api.aiCancel(current.requestId);
    current = null;
    sendBtn.disabled = false;
    if (A.state) A.state.updateSettings({ aiPanelOpen: false });
  }

  A.aiPanel = { open, close, refreshSettings, refreshState, send, get isOpen() { return !panel.classList.contains('hidden'); } };
})(window.Astarix);
