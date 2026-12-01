'use strict';

const { OpenAICompatibleProvider } = require('./openai-compatible-provider');
const { GeminiProvider } = require('./gemini-provider');
const { AnthropicProvider } = require('./anthropic-provider');
const presets = require('./provider-presets');

const factories = new Map();
const customAdapters = new Map();

function register(factory) {
  if (!factory || typeof factory.create !== 'function') throw new Error('Invalid provider factory');
  const probe = factory.create();
  if (!probe || typeof probe.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(probe.id)) throw new Error('Invalid provider id');
  if (factories.has(probe.id)) throw new Error('Provider already registered');
  factories.set(probe.id, factory);
  if (factory.protocol === 'custom-adapter') customAdapters.set(probe.id, factory);
}

function get(id) {
  const factory = factories.get(String(id || ''));
  return factory ? factory.create() : null;
}

function list() {
  return Array.from(factories.values()).map(factory => {
    const provider = factory.create();
    return { id: provider.id, label: provider.label, capabilities: Object.assign({}, provider.capabilities) };
  });
}

function has(id) { return factories.has(String(id || '')); }

function listAdapters() {
  return Array.from(customAdapters.values()).map(factory => {
    const provider = factory.create();
    return { id: provider.id, label: provider.label, capabilities: Object.assign({}, provider.capabilities) };
  });
}

function hasAdapter(id) { return customAdapters.has(String(id || '')); }

function getAdapter(id) {
  const factory = customAdapters.get(String(id || ''));
  return factory ? factory.create() : null;
}

function listProtocols() {
  const adapters = listAdapters();
  return [
    { id: 'openai-compatible', label: 'OpenAI-compatible API', adapterId: 'openai-compatible', supported: has('openai-compatible') },
    { id: 'custom-adapter', label: 'Custom Provider Adapter', adapters, supported: adapters.length > 0 },
  ];
}

function listPresets() { return presets.list(); }

// Built-in providers. Additional providers and presets can be registered from
// the main process without touching the renderer or the settings UI.
register({ create: () => new OpenAICompatibleProvider() });
try { register({ create: () => new GeminiProvider(), protocol: 'custom-adapter' }); } catch (_) {}
try { register({ create: () => new AnthropicProvider(), protocol: 'custom-adapter' }); } catch (_) {}

module.exports = {
  register, get, list, has,
  registerPreset: presets.register,
  listAdapters, hasAdapter, getAdapter,
  listProtocols, listPresets,
};
