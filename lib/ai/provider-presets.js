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
  label: 'Local loopback service (Ollama/LM Studio)',
  description: 'For a service running on this computer (e.g. Ollama, LM Studio). Local HTTP must be enabled explicitly.',
  protocol: 'openai-compatible',
  adapterId: 'openai-compatible',
  endpoint: 'http://127.0.0.1:11434/v1',
  model: '',
  allowLocal: true,
});

register({
  id: 'openrouter',
  label: 'OpenRouter',
  description: 'OpenAI-compatible gateway to multiple models. Set endpoint and model as required by OpenRouter.',
  protocol: 'openai-compatible',
  adapterId: 'openai-compatible',
  endpoint: 'https://openrouter.ai/api/v1',
  model: '',
  allowLocal: false,
});

register({
  id: 'groq',
  label: 'Groq',
  description: 'OpenAI-compatible API (groq.com). Enter your API key and a model ID.',
  protocol: 'openai-compatible',
  adapterId: 'openai-compatible',
  endpoint: 'https://api.groq.com/openai/v1',
  model: '',
  allowLocal: false,
});

register({
  id: 'together',
  label: 'Together AI',
  description: 'OpenAI-compatible API (together.xyz). Enter your API key and model ID.',
  protocol: 'openai-compatible',
  adapterId: 'openai-compatible',
  endpoint: 'https://api.together.xyz/v1',
  model: '',
  allowLocal: false,
});

register({
  id: 'fireworks',
  label: 'Fireworks AI',
  description: 'OpenAI-compatible API (fireworks.ai). Enter your API key and model ID.',
  protocol: 'openai-compatible',
  adapterId: 'openai-compatible',
  endpoint: 'https://api.fireworks.ai/inference/v1',
  model: '',
  allowLocal: false,
});

register({
  id: 'mistral',
  label: 'Mistral AI',
  description: 'OpenAI-compatible API (api.mistral.ai). Enter your API key and model ID.',
  protocol: 'openai-compatible',
  adapterId: 'openai-compatible',
  endpoint: 'https://api.mistral.ai/v1',
  model: '',
  allowLocal: false,
});

register({
  id: 'deepseek',
  label: 'DeepSeek',
  description: 'OpenAI-compatible API (api.deepseek.com). Enter your API key and model ID.',
  protocol: 'openai-compatible',
  adapterId: 'openai-compatible',
  endpoint: 'https://api.deepseek.com/v1',
  model: '',
  allowLocal: false,
});

register({
  id: 'xai',
  label: 'xAI (Grok)',
  description: 'OpenAI-compatible API (api.x.ai). Enter your API key and model ID.',
  protocol: 'openai-compatible',
  adapterId: 'openai-compatible',
  endpoint: 'https://api.x.ai/v1',
  model: '',
  allowLocal: false,
});

register({
  id: 'perplexity',
  label: 'Perplexity',
  description: 'OpenAI-compatible API (api.perplexity.ai). Enter your API key and model ID.',
  protocol: 'openai-compatible',
  adapterId: 'openai-compatible',
  endpoint: 'https://api.perplexity.ai',
  model: '',
  allowLocal: false,
});

register({
  id: 'cohere',
  label: 'Cohere (OpenAI-compatible endpoint)',
  description: 'Cohere compatibility endpoint. Verify model/endpoint against your Cohere account before relying on it.',
  protocol: 'openai-compatible',
  adapterId: 'openai-compatible',
  endpoint: 'https://api.cohere.ai/compatibility/v1',
  model: '',
  allowLocal: false,
});

register({
  id: 'ollama',
  label: 'Ollama (local)',
  description: 'Local Ollama OpenAI-compatible endpoint. Enable local loopback and verify the running model.',
  protocol: 'openai-compatible',
  adapterId: 'openai-compatible',
  endpoint: 'http://127.0.0.1:11434/v1',
  model: '',
  allowLocal: true,
});

register({
  id: 'lm-studio',
  label: 'LM Studio (local)',
  description: 'Local LM Studio OpenAI-compatible endpoint. Enable local loopback and verify the loaded model.',
  protocol: 'openai-compatible',
  adapterId: 'openai-compatible',
  endpoint: 'http://127.0.0.1:1234/v1',
  model: '',
  allowLocal: true,
});

register({
  id: 'gemini-preset',
  label: 'Google Gemini (native)',
  description: 'Native Gemini API. Use endpoint https://generativelanguage.googleapis.com/v1beta and a Gemini model name.',
  protocol: 'custom-adapter',
  adapterId: 'gemini',
  endpoint: 'https://generativelanguage.googleapis.com/v1beta',
  model: 'gemini-1.5-flash',
  allowLocal: false,
});

register({
  id: 'anthropic-preset',
  label: 'Anthropic Claude (native)',
  description: 'Native Anthropic Messages API. Use endpoint https://api.anthropic.com (or leave base) and a Claude model ID.',
  protocol: 'custom-adapter',
  adapterId: 'anthropic',
  endpoint: 'https://api.anthropic.com',
  model: 'claude-3-5-haiku-latest',
  allowLocal: false,
});

module.exports = { register, get, list };
