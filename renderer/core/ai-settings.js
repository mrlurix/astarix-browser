// ─────────────────────────────────────────────────────────────
// Provider settings. Loaded only when the AI section is opened.
// Every mutation goes through validated IPC; this module never
// receives a credential value back from the main process.
// ─────────────────────────────────────────────────────────────

window.Astarix = window.Astarix || {};

(function (A) {
  if (A.aiSettings) return;

  const api = window.electronAPI || {};
  const byId = id => document.getElementById(id);
  let mounted = false;
  let definitions = [];
  let catalog = null;
  let editingId = null;

  const CAP_KEYS = ['streaming', 'vision', 'tools', 'jsonOutput', 'functionCalling', 'temperature', 'maxTokens', 'translation', 'models'];
  const CAP_LABELS = {
    streaming: 'Streaming', vision: 'Vision', tools: 'Tools', jsonOutput: 'JSON Output',
    functionCalling: 'Function Calling', temperature: 'Temperature', maxTokens: 'Max Tokens',
    translation: 'Translation', models: 'Model Discovery',
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function button(label, className, action, id) {
    const node = el('button', 'mini-btn ' + (className || ''), label);
    node.type = 'button';
    if (action) node.dataset.action = action;
    if (id) node.dataset.id = id;
    return node;
  }

  function status(node, message, ok) {
    if (!node) return;
    node.textContent = message;
    node.classList.toggle('ok', ok === true);
    node.classList.toggle('fail', ok === false);
  }

  function activeDefinition() {
    if (!catalog) return null;
    return definitions.find(item => item.id === catalog.activeId) || definitions[0] || null;
  }

  function protocolLabel(protocol) {
    return protocol === 'custom-adapter' ? 'Custom adapter' : 'OpenAI-compatible';
  }

  function renderPresets() {
    const select = byId('ai-preset-select');
    if (!select || !catalog) return;
    select.textContent = '';
    (catalog.presets || []).forEach(preset => {
      const option = el('option', '', preset.label);
      option.value = preset.id;
      select.appendChild(option);
    });
  }

  function renderProviderList() {
    const host = byId('ai-provider-list');
    if (!host || !catalog) return;
    host.textContent = '';
    if (!definitions.length) {
      host.appendChild(el('div', 'provider-empty', 'No providers configured. Add one to get started.'));
      return;
    }
    definitions.forEach(definition => {
      const row = el('div', 'provider-row' + (definition.enabled ? '' : ' inactive'));
      const main = el('div', 'provider-main');
      const name = el('div', 'provider-name');
      name.appendChild(el('span', '', definition.name));
      if (definition.id === catalog.activeId) name.appendChild(el('span', 'tag active-tag', 'active'));
      if (definition.id === catalog.defaultId) name.appendChild(el('span', 'tag', 'default'));
      name.appendChild(el('span', 'tag', protocolLabel(definition.protocol)));
      main.appendChild(name);
      let hostName = definition.endpoint;
      try { hostName = new URL(definition.endpoint).host; } catch (_) {}
      const lastTest = definition.lastTest
        ? ' / last test: ' + definition.lastTest.code + ' (' + definition.lastTest.latencyMs + ' ms)'
        : ' / last test: not run';
      const meta = el('div', 'provider-meta', hostName + ' / ' + definition.model
        + ' / key: ' + (definition.hasKey ? definition.keyMode : 'none') + lastTest);
      if (definition.lastTest) meta.classList.add(definition.lastTest.code === 'success' ? 'ok' : 'fail');
      main.appendChild(meta);
      row.appendChild(main);

      const actions = el('div', 'provider-actions');
      if (definition.id !== catalog.activeId) actions.appendChild(button('Activate', '', 'activate', definition.id));
      actions.appendChild(button('Default', '', 'default', definition.id));
      actions.appendChild(button('Edit', '', 'edit', definition.id));
      actions.appendChild(button('Test', '', 'test', definition.id));
      actions.appendChild(button('Copy', '', 'copy', definition.id));
      actions.appendChild(button(definition.enabled ? 'Disable' : 'Enable', '', 'toggle', definition.id));
      if (definitions.length > 1) actions.appendChild(button('Delete', 'danger', 'remove', definition.id));
      row.appendChild(actions);
      host.appendChild(row);
    });
  }

  let editingModelId = null;

  function renderModels() {
    const definition = activeDefinition();
    const label = byId('ai-models-provider');
    const host = byId('ai-model-list');
    if (!host) return;
    if (label) label.textContent = definition ? definition.name : 'no provider';
    host.textContent = '';
    if (!definition) return;
    (definition.models || []).forEach(model => {
      const row = el('div', 'model-row' + (model.id === definition.model ? ' selected' : ''));
      const main = el('div', 'model-main');
      main.appendChild(el('span', 'model-id', model.id));
      main.appendChild(el('span', 'model-name', model.name));
      const caps = model.capabilities || {};
      const capText = ['streaming','vision','tools','jsonOutput','functionCalling']
        .filter(k => caps[k]).map(k => CAP_LABELS[k] || k).join(', ');
      const meta = el('div', 'provider-meta', 'ctx: ' + (model.contextWindow || 'unknown') + (capText ? ' / ' + capText : ' / capabilities: unknown'));
      main.appendChild(meta);
      row.appendChild(main);
      const actions = el('div', 'model-actions');
      if (model.id !== definition.model) actions.appendChild(button('Select', '', 'model-select', model.id));
      actions.appendChild(button('Edit', '', 'model-edit', model.id));
      actions.appendChild(button('Remove', 'danger', 'model-remove', model.id));
      row.appendChild(actions);
      host.appendChild(row);
    });
    if (!definition.models || !definition.models.length) {
      host.appendChild(el('div', 'provider-empty', 'No models yet. Add a model id by hand or refresh from the API.'));
    }
    const submit = byId('ai-model-submit');
    if (submit) submit.textContent = editingModelId ? 'Save model' : 'Add model';
  }

  function renderAdvanced() {
    const definition = activeDefinition();
    const values = {
      'ai-org': definition ? definition.organizationId : '',
      'ai-api-version': definition ? definition.apiVersion : '',
    };
    Object.keys(values).forEach(id => { const node = byId(id); if (node) node.value = values[id]; });
    const streaming = byId('ai-streaming');
    if (streaming) streaming.checked = !!(definition && definition.streaming);
    const caps = byId('ai-capabilities');
    if (caps) {
      caps.textContent = '';
      CAP_KEYS.forEach(key => {
        const on = !!(definition && definition.capabilities && definition.capabilities[key]);
        caps.appendChild(el('span', 'cap' + (on ? ' on' : ''), (CAP_LABELS[key] || key) + ': ' + (on ? 'yes' : 'no')));
      });
      const cw = definition && definition.capabilities ? definition.capabilities.contextWindow : null;
      caps.appendChild(el('span', 'cap' + (cw ? ' on' : ''), 'Context Window: ' + (cw ? cw : 'unknown')));
    }
  }

  function renderHeaderRows(headers) {
    const host = byId('ai-pd-headers');
    if (!host) return;
    host.textContent = '';
    (headers || []).forEach((header, index) => {
      const row = el('div', 'header-row');
      const name = el('input');
      name.type = 'text'; name.value = header.name; name.maxLength = 64;
      name.setAttribute('aria-label', 'Custom header name ' + (index + 1));
      const value = el('input');
      value.type = 'text'; value.value = header.value; value.maxLength = 256;
      value.setAttribute('aria-label', 'Custom header value ' + (index + 1));
      const remove = button('×', '', 'remove-header', String(index));
      remove.title = 'Remove header';
      row.appendChild(name); row.appendChild(value); row.appendChild(remove);
      host.appendChild(row);
    });
  }

  function collectHeaderRows() {
    const host = byId('ai-pd-headers');
    if (!host) return [];
    return Array.from(host.querySelectorAll('.header-row')).map(row => ({
      name: row.children[0].value,
      value: row.children[1].value,
    }));
  }

  function renderAdapters(protocol, selected) {
    const select = byId('ai-pd-adapter');
    if (!select || !catalog) return;
    select.textContent = '';
    const protocols = catalog.protocols || [];
    let adapters = [];
    if (protocol === 'openai-compatible') {
      adapters = [{ id: 'openai-compatible', label: 'OpenAI-compatible API' }];
    } else {
      const custom = protocols.find(item => item.id === 'custom-adapter');
      adapters = custom ? (custom.adapters || []) : [];
    }
    if (!adapters.length) {
      const option = el('option', '', 'No adapter registered');
      option.value = '';
      select.appendChild(option);
      select.disabled = true;
      status(byId('ai-provider-form-status'), 'Unsupported protocol: no adapter is registered for this provider type.', false);
      return;
    }
    select.disabled = false;
    adapters.forEach(adapter => {
      const option = el('option', '', adapter.label);
      option.value = adapter.id;
      select.appendChild(option);
    });
    if (selected && adapters.some(adapter => adapter.id === selected)) select.value = selected;
  }

  function fillForm(definition) {
    const values = {
      'ai-pd-name': definition ? definition.name : '',
      'ai-pd-description': definition ? definition.description : '',
      'ai-pd-protocol': definition ? definition.protocol : 'openai-compatible',
      'ai-pd-adapter': definition ? definition.adapterId : 'openai-compatible',
      'ai-pd-endpoint': definition ? definition.endpoint : 'https://api.example.test/v1',
      'ai-pd-model': definition ? definition.model : '',
      'ai-pd-model-name': definition ? definition.modelName : '',
      'ai-pd-org': definition ? definition.organizationId : '',
      'ai-pd-api-version': definition ? definition.apiVersion : '',
      'ai-pd-timeout': definition ? definition.timeoutMs : 30000,
      'ai-pd-max-tokens': definition ? definition.maxTokens : 1200,
      'ai-pd-temperature': definition ? definition.temperature : 0.3,
    };
    Object.keys(values).forEach(id => { const node = byId(id); if (node) node.value = values[id]; });
    const checks = {
      'ai-pd-allow-local': definition ? definition.allowLocal : false,
      'ai-pd-enabled': definition ? definition.enabled : true,
      'ai-pd-streaming': definition ? definition.streaming !== false : true,
    };
    Object.keys(checks).forEach(id => { const node = byId(id); if (node) node.checked = checks[id]; });
    CAP_KEYS.forEach(key => {
      const node = byId('ai-cap-' + key);
      if (node) node.checked = definition ? !!(definition.capabilities && definition.capabilities[key]) : !['models','vision','tools','jsonOutput','functionCalling'].includes(key);
    });
    const cwNode = byId('ai-pd-context-window');
    if (cwNode) cwNode.value = definition && definition.capabilities && definition.capabilities.contextWindow ? definition.capabilities.contextWindow : '';
    const keyField = byId('ai-pd-key');
    if (keyField) keyField.value = '';
    renderAdapters(values['ai-pd-protocol'], values['ai-pd-adapter']);
    renderHeaderRows(definition ? definition.customHeaders : []);
    const title = byId('ai-provider-form-title');
    if (title) title.textContent = definition ? 'Edit provider: ' + definition.name : 'Add custom provider';
    status(byId('ai-provider-form-status'), '', null);
  }

  function openForm(definition) {
    editingId = definition ? definition.id : null;
    const form = byId('ai-provider-form');
    if (!form) return;
    form.classList.remove('hidden');
    fillForm(definition);
    form.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }

  function closeForm() {
    editingId = null;
    const form = byId('ai-provider-form');
    if (form) form.classList.add('hidden');
  }

  function numberValue(id, fallback) {
    const node = byId(id);
    if (!node) return fallback;
    const value = Number(node.value);
    return isFinite(value) ? value : fallback;
  }

  function collectForm() {
    const capabilities = {};
    CAP_KEYS.forEach(key => { const node = byId('ai-cap-' + key); capabilities[key] = !!(node && node.checked); });
    const cw = byId('ai-pd-context-window');
    capabilities.contextWindow = cw && cw.value ? Number(cw.value) : null;
    const definition = {
      name: byId('ai-pd-name').value,
      description: byId('ai-pd-description').value,
      protocol: byId('ai-pd-protocol').value,
      adapterId: byId('ai-pd-adapter').value,
      endpoint: byId('ai-pd-endpoint').value,
      model: byId('ai-pd-model').value,
      modelName: byId('ai-pd-model-name').value || byId('ai-pd-model').value,
      allowLocal: byId('ai-pd-allow-local').checked,
      enabled: byId('ai-pd-enabled').checked,
      streaming: byId('ai-pd-streaming').checked,
      customHeaders: collectHeaderRows(),
      organizationId: byId('ai-pd-org').value,
      apiVersion: byId('ai-pd-api-version').value,
      timeoutMs: Math.round(numberValue('ai-pd-timeout', 30000)),
      maxTokens: Math.round(numberValue('ai-pd-max-tokens', 1200)),
      temperature: numberValue('ai-pd-temperature', 0.3),
      capabilities,
      presetId: '',
    };
    if (editingId) definition.id = editingId;
    return definition;
  }

  async function saveKey(id, key) {
    if (!key || !api.aiProviderKey) return true;
    let decision = 'os';
    if (catalog && !catalog.secureStorage) {
      const accepted = window.confirm('Operating system credential storage is unavailable. Keep this key only in memory for this session?');
      if (!accepted) return false;
      decision = 'session';
    }
    const result = await api.aiProviderKey(id, key, decision);
    if (result && result.needsDecision) {
      A.ui.toast('An explicit storage decision is required', 'error');
      return false;
    }
    A.ui.toast(result && result.ok ? 'Key saved for this provider' : (result && result.error) || 'The key was not saved', result && result.ok ? '' : 'error');
    return !!(result && result.ok);
  }

  async function saveForm() {
    const definition = collectForm();
    const node = byId('ai-provider-form-status');
    if (!definition.name.trim() || !definition.endpoint.trim() || !definition.model.trim()) {
      status(node, 'Name, endpoint and model are required.', false);
      return;
    }
    if (!definition.adapterId) {
      status(node, 'Unsupported protocol: no adapter is registered for this provider type.', false);
      return;
    }
    const key = byId('ai-pd-key').value.trim();
    const result = editingId
      ? await api.aiProviderUpdate(editingId, definition)
      : await api.aiProviderAdd(definition);
    if (!result || !result.ok) {
      status(node, (result && result.error) || 'Provider was not saved', false);
      return;
    }
    const id = editingId || result.value.id;
    if (key) await saveKey(id, key);
    status(node, 'Provider saved.', true);
    A.ui.toast('Provider saved');
    closeForm();
    await refresh();
  }

  function showTestResult(result) {
    const node = byId('ai-provider-test-result');
    if (!node) return;
    node.classList.remove('hidden');
    if (!result) { status(node, 'Connection test failed', false); return; }
    const code = el('span', 'test-code', result.code || (result.ok ? 'success' : 'error'));
    const message = result.message || result.error || 'Connection test finished';
    node.textContent = '';
    node.appendChild(code);
    node.appendChild(el('div', '', message + (result.latencyMs ? ' (' + result.latencyMs + ' ms)' : '')));
    node.classList.toggle('ok', result.ok === true);
    node.classList.toggle('fail', result.ok !== true);
  }

  async function testProvider(id) {
    if (!api.aiProviderTest || !id) return;
    showTestResult({ code: 'testing', message: 'Testing connection...' });
    try { showTestResult(await api.aiProviderTest(id)); }
    catch (error) { showTestResult({ code: 'network-error', message: 'Connection test failed', ok: false }); }
  }

  async function refresh() {
    if (!api.aiProviderList) return;
    try {
      catalog = await api.aiProviderList();
      if (!catalog || catalog.error) return;
      definitions = catalog.definitions || [];
      renderPresets();
      renderProviderList();
      renderModels();
      renderAdvanced();
      if (editingId && !definitions.some(item => item.id === editingId)) closeForm();
    } catch (_) {}
  }

  function wireProviders() {
    const list = byId('ai-provider-list');
    if (list) {
      list.addEventListener('click', async event => {
        const target = event.target.closest('button[data-action]');
        if (!target) return;
        const id = target.dataset.id;
        const action = target.dataset.action;
        if (action === 'activate') { await api.aiProviderActivate(id); await refresh(); await refreshGeneral(); }
        if (action === 'default') { await api.aiProviderDefault(id); await refresh(); }
        if (action === 'edit') { const def = definitions.find(item => item.id === id); if (def) openForm(def); }
        if (action === 'test') await testProvider(id);
        if (action === 'toggle') {
          const def = definitions.find(item => item.id === id);
          if (def) { await api.aiProviderUpdate(id, { enabled: !def.enabled }); await refresh(); await refreshGeneral(); }
        }
        if (action === 'copy') {
          const result = await api.aiProviderCopy(id);
          if (result && result.ok && api.copyAiText) await api.copyAiText(result.text);
          A.ui.toast(result && result.ok ? 'Non-sensitive settings copied' : 'Settings could not be copied', result && result.ok ? '' : 'error');
        }
        if (action === 'remove') {
          const target = definitions.find(item => item.id === id);
          if (target && target.id === catalog.activeId && target.id === catalog.defaultId) {
            A.ui.toast('Select another default provider before removing the active one', 'error');
            return;
          }
          const replacement = catalog.defaultId !== id ? catalog.defaultId : (definitions.find(item => item.id !== id) || {}).id;
          if (!window.confirm('Remove ' + (target ? target.name : 'this provider')
            + '? Its saved key will be deleted and the active provider will become '
            + (definitions.find(item => item.id === replacement) ? definitions.find(item => item.id === replacement).name : 'another provider') + '.')) return;
          const result = await api.aiProviderRemove(id);
          A.ui.toast(result && result.ok ? 'Provider removed' : (result && result.error) || 'Provider could not be removed', result && result.ok ? '' : 'error');
          await refresh(); await refreshGeneral();
        }
      });
    }
    byId('ai-add-provider').addEventListener('click', () => openForm(null));
    byId('ai-provider-cancel').addEventListener('click', closeForm);
    byId('ai-provider-form').addEventListener('submit', event => { event.preventDefault(); saveForm(); });
    byId('ai-pd-protocol').addEventListener('change', event => renderAdapters(event.target.value, ''));
    byId('ai-pd-add-header').addEventListener('click', () => renderHeaderRows(collectHeaderRows().concat([{ name: '', value: '' }])));
    byId('ai-pd-headers').addEventListener('click', event => {
      const target = event.target.closest('button[data-action="remove-header"]');
      if (!target) return;
      const headers = collectHeaderRows();
      headers.splice(Number(target.dataset.id), 1);
      renderHeaderRows(headers);
    });
    byId('ai-provider-form-test').addEventListener('click', () => {
      const definition = activeDefinition();
      if (definition) testProvider(definition.id);
    });
    byId('ai-use-preset').addEventListener('click', () => {
      const id = byId('ai-preset-select').value;
      const preset = (catalog && catalog.presets || []).find(item => item.id === id);
      if (!preset) return;
      openForm(null);
      byId('ai-pd-protocol').value = preset.protocol || 'openai-compatible';
      renderAdapters(byId('ai-pd-protocol').value, preset.adapterId);
      byId('ai-pd-name').value = preset.label;
      byId('ai-pd-description').value = preset.description || '';
      byId('ai-pd-endpoint').value = preset.endpoint || '';
      byId('ai-pd-model').value = preset.model || '';
      byId('ai-pd-allow-local').checked = preset.allowLocal === true;
      byId('ai-pd-model-name').value = '';
    });
  }

  async function refreshGeneral() {
    if (A.aiPanel && A.aiPanel.refreshSettings) await A.aiPanel.refreshSettings();
  }

  function wireModels() {
    const cancelEdit = () => {
      editingModelId = null;
      byId('ai-model-id').value = '';
      byId('ai-model-name').value = '';
      byId('ai-model-context').value = '';
      const cancel = byId('ai-model-cancel-edit');
      if (cancel) cancel.hidden = true;
      const submit = byId('ai-model-submit');
      if (submit) submit.textContent = 'Add model';
    };
    byId('ai-model-cancel-edit').addEventListener('click', cancelEdit);
    byId('ai-models-refresh').addEventListener('click', async () => {
      const definition = activeDefinition();
      if (!definition) return;
      const node = byId('ai-model-status');
      node.textContent = 'Refreshing model list...';
      const result = await api.aiModelsRefresh(definition.id);
      node.textContent = result && result.ok
        ? 'Model list updated'
        : (result && result.error) || 'Model discovery is not available for this provider';
      await refresh(); await refreshGeneral();
    });
    byId('ai-model-form').addEventListener('submit', async event => {
      event.preventDefault();
      const definition = activeDefinition();
      if (!definition) return;
      const model = {
        id: byId('ai-model-id').value,
        name: byId('ai-model-name').value,
        contextWindow: byId('ai-model-context').value ? Number(byId('ai-model-context').value) : undefined,
      };
      const result = editingModelId
        ? await api.aiModelUpdate(definition.id, editingModelId, model)
        : await api.aiModelAdd(definition.id, model);
      const node = byId('ai-model-status');
      node.textContent = result && result.ok ? (editingModelId ? 'Model updated' : 'Model added') : (result && result.error) || 'Model was not saved';
      if (result && result.ok) cancelEdit();
      await refresh(); await refreshGeneral();
    });
    byId('ai-model-list').addEventListener('click', async event => {
      const target = event.target.closest('button[data-action]');
      if (!target) return;
      const definition = activeDefinition();
      if (!definition) return;
      if (target.dataset.action === 'model-edit') {
        const model = (definition.models || []).find(item => item.id === target.dataset.id);
        if (!model) return;
        editingModelId = model.id;
        byId('ai-model-id').value = model.id;
        byId('ai-model-name').value = model.name || '';
        byId('ai-model-context').value = model.contextWindow || '';
        byId('ai-model-cancel-edit').hidden = false;
        byId('ai-model-submit').textContent = 'Save model';
        byId('ai-model-status').textContent = 'Editing model: ' + model.id;
        return;
      }
      const result = target.dataset.action === 'model-select'
        ? await api.aiModelSelect(definition.id, target.dataset.id)
        : await api.aiModelRemove(definition.id, target.dataset.id);
      if (result && result.ok && target.dataset.action === 'model-remove' && editingModelId === target.dataset.id) cancelEdit();
      byId('ai-model-status').textContent = result && result.ok ? 'Model list updated' : (result && result.error) || 'Could not update models';
      await refresh(); await refreshGeneral();
    });
  }

  function wireAdvanced() {
    ['ai-org', 'ai-api-version'].forEach(id => {
      byId(id).addEventListener('change', async () => {
        const definition = activeDefinition();
        if (!definition) return;
        const patch = id === 'ai-org' ? { organizationId: byId(id).value } : { apiVersion: byId(id).value };
        await api.aiProviderUpdate(definition.id, patch);
        byId('ai-advanced-status').textContent = 'Advanced settings saved';
        await refresh();
      });
    });
    byId('ai-streaming').addEventListener('change', async () => {
      const definition = activeDefinition();
      if (!definition) return;
      await api.aiProviderUpdate(definition.id, { streaming: byId('ai-streaming').checked });
      byId('ai-advanced-status').textContent = 'Streaming setting saved';
      await refresh(); await refreshGeneral();
    });
    byId('ai-copy-config').addEventListener('click', async () => {
      const definition = activeDefinition();
      if (!definition) return;
      const result = await api.aiProviderCopy(definition.id);
      if (result && result.ok && api.copyAiText) await api.copyAiText(result.text);
      byId('ai-advanced-status').textContent = result && result.ok ? 'Copied without credentials' : 'Could not copy settings';
    });
  }

  function wireTabs() {
    document.querySelectorAll('#settings-ai .ai-subnav button').forEach(button => {
      button.addEventListener('click', () => {
        document.querySelectorAll('#settings-ai .ai-subnav button').forEach(item => {
          const on = item === button;
          item.classList.toggle('active', on);
          item.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        document.querySelectorAll('#settings-ai .ai-subpage').forEach(page => {
          const on = page.id === button.dataset.aiTab;
          page.classList.toggle('active', on);
          page.hidden = !on;
        });
        if (button.dataset.aiTab === 'ai-privacy') refreshGeneral();
      });
    });
  }

  function mount() {
    if (mounted) return;
    mounted = true;
    wireTabs();
    wireProviders();
    wireModels();
    wireAdvanced();
    refresh();
  }

  A.aiSettings = { refresh, openForm, closeForm, get isOpen() { return !!byId('ai-provider-form') && !byId('ai-provider-form').classList.contains('hidden'); } };
  mount();
})(window.Astarix);
