'use strict';

const { OpenAICompatibleProvider } = require('./openai-compatible-provider');

const factories = new Map();

function register(factory) {
  if (!factory || typeof factory.create !== 'function') throw new Error('Invalid provider factory');
  const probe = factory.create();
  if (!probe || typeof probe.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(probe.id)) throw new Error('Invalid provider id');
  if (factories.has(probe.id)) throw new Error('Provider already registered');
  factories.set(probe.id, factory);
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

// Built-in provider. Additional providers can be registered from the main
// process without touching the renderer or the settings UI.
register({ create: () => new OpenAICompatibleProvider() });

module.exports = { register, get, list, has };
