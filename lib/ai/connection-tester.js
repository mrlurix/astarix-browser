'use strict';

const { ProviderHttpError } = require('./openai-compatible-provider');

const RESULTS = Object.freeze({
  success: 'Connection successful',
  'auth-failed': 'Authentication failed',
  'invalid-endpoint': 'Invalid endpoint',
  'model-not-found': 'Model not found',
  timeout: 'Timeout',
  'network-error': 'Network error',
  'unsupported-protocol': 'Unsupported protocol',
  'invalid-response': 'Invalid response',
  'rate-limited': 'Rate limited',
  'tls-error': 'Secure connection failed',
  'server-error': 'The provider server is unavailable',
});

// Only transient conditions are worth repeating. Authentication, bad
// endpoints, unknown models and malformed responses will not fix themselves.
const RETRYABLE = Object.freeze(new Set(['timeout', 'network-error', 'rate-limited', 'server-error']));

// Turns raw transport or provider failures into stable, safe result codes.
// Provider response bodies are never forwarded; only a status is considered.
class ConnectionTester {
  constructor(options = {}) {
    this.validation = options.validation;
    if (!this.validation) throw new Error('ConnectionTester needs validation');
  }

  classify(error, context = {}) {
    const message = error && error.message ? String(error.message) : '';
    const timeoutMs = context.timeoutMs || 30000;
    const elapsed = Date.now() - (context.started || Date.now());
    if (context.signal && context.signal.aborted) {
      return elapsed >= timeoutMs - 200
        ? this.result('timeout')
        : this.result('network-error', 'The request was canceled');
    }
    if (error && error.name === 'AbortError') return this.result('timeout');
    if (error instanceof ProviderHttpError || (error && typeof error.status === 'number')) {
      const status = error.status;
      if (status === 401 || status === 403) return this.result('auth-failed');
      if (status === 404) return this.result('model-not-found');
      if (status === 408) return this.result('timeout');
      if (status === 429) return this.result('rate-limited');
      if (status === 400 || status === 405) return this.result('invalid-endpoint');
      if (status >= 500) return this.result('server-error');
      return this.result('invalid-response', 'The provider returned ' + status);
    }
    if (/unsupported protocol|no adapter/i.test(message)) return this.result('unsupported-protocol');
    if (/certificate|self.signed|unable to verify|err_tls|tls|ssl/i.test(message)) return this.result('tls-error');
    if (/enotfound|eai_again|econnrefused|network|fetch failed|could not be resolved/i.test(message)) return this.result('network-error');
    if (/invalid response|json/i.test(message)) return this.result('invalid-response');
    return this.result('network-error');
  }

  isRetryable(code) { return RETRYABLE.has(String(code || '')); }

  result(code, override) {
    return { ok: false, code, message: override || RESULTS[code] || 'Connection failed' };
  }

  success(latencyMs) {
    return { ok: true, code: 'success', message: RESULTS.success, latencyMs };
  }
}

module.exports = { ConnectionTester, RESULTS };
