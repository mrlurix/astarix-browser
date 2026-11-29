'use strict';

// Presets are starting points only. They never contain a credential, and the
// user can change every field. New presets can be added without touching the
// renderer or the AI core by calling register().
const presets = new Map();

function register(preset) {
  if (!preset || typeof preset !== 'object' || Array.isArray(preset)) throw new Error('Invalid preset');
  if (typeof preset.id !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(preset.id)) throw new Error('Invalid preset id');
  if (typeof preset.label !== 'string' || !preset.label.trim()) throw new Error('Invalid preset label');
  if (presets.has(preset.id)) throw new Error('Preset already registered');
  presets.set(preset.id, Object.freeze(Object.assign({}, preset)));
}

function get(id) {
  const preset = presets.get(String(id || ''));
  return preset ? Object.assign({}, preset) : null;
}

function list() {
  return Array.from(presets.values()).map(preset => Object.assign({}, preset));
}

register({
  id: 'openai-compatible',
  label: 'OpenAI-compatible API',
  description: 'For any service that implements the chat completions protocol. All fields are editable.',
  protocol: 'openai-compatible',
  adapterId: 'openai-compatible',
  endpoint: 'https://api.openai.com/v1',
  model: '',
  allowLocal: false,
});

register({
  id: 'local-loopback',
  label: 'Local loopback service',
  description: 'For a service running on this computer. Local HTTP must still be enabled explicitly.',
  protocol: 'openai-compatible',
  adapterId: 'openai-compatible',
  endpoint: 'http://127.0.0.1:11434/v1',
  model: '',
  allowLocal: true,
});

module.exports = { register, get, list };
