// ─────────────────────────────────────────────────────────────
// Translation provider abstraction. Providers receive only a public
// page URL and return a navigable URL; translated HTML is never
// injected into Astarix. Additional providers can be registered here
// without coupling them to the UI or state layer.
// ─────────────────────────────────────────────────────────────

window.Astarix = window.Astarix || {};

(function (A) {
  // Query parameters whose *values* are credentials or bearer-like secrets.
  // They must never leave the browser through a translation provider.
  const SENSITIVE_PARAM = /(?:token|secret|password|passwd|pwd|auth|session|signature|sig|api[_-]?key|access[_-]?key|code|sid)$/i;
  const MAX_PROVIDER_URL = 2000;

  function publicPageUrl(raw) {
    if (!A.config || !A.config.isValidHttpUrl(raw)) return null;
    try {
      const u = new URL(raw);
      // Credentials and fragments are not part of the resource being
      // translated: the fragment is never sent to the origin server either.
      u.username = '';
      u.password = '';
      u.hash = '';
      for (const key of Array.from(u.searchParams.keys())) {
        if (SENSITIVE_PARAM.test(key.toLowerCase())) u.searchParams.delete(key);
      }
      const clean = u.toString();
      return clean.length <= MAX_PROVIDER_URL ? clean : null;
    } catch (_) {
      return null;
    }
  }

  const providers = {
    'google-web': {
      label: 'Google Translate (web)',
      disclosure: 'The public page URL (without credentials, fragments or sensitive parameters) is sent to Google Translate. Google may retrieve the page content. No Astarix account data is sent.',
      translate(url, settings) {
        const clean = publicPageUrl(url);
        if (!clean) return { error: 'Open a valid web page with a reasonably sized URL first' };
        const language = typeof settings.translationLanguage === 'string' ? settings.translationLanguage : 'en';
        const providerUrl = 'https://translate.google.com/translate?sl=auto&tl=' + encodeURIComponent(language) + '&u=' + encodeURIComponent(clean);
        if (providerUrl.length > MAX_PROVIDER_URL) return { error: 'This page URL is too long to translate' };
        return {
          url: providerUrl,
          provider: 'google-web',
          disclosure: this.disclosure,
        };
      },
    },
    off: {
      label: 'Off',
      disclosure: '',
      translate() { return { error: 'Choose a translation provider in Settings first' }; },
    },
  };

  function list() {
    return Object.keys(providers).map(id => ({ id, label: providers[id].label }));
  }

  function translate(url, settings) {
    const id = settings && providers[settings.translationProvider] ? settings.translationProvider : 'google-web';
    try {
      return providers[id].translate(url, settings || {});
    } catch (_) {
      return { error: 'The translation provider is unavailable' };
    }
  }

  function register(id, provider) {
    if (typeof id !== 'string' || !/^[a-z0-9-]{2,30}$/.test(id) || !provider || typeof provider.translate !== 'function') {
      throw new Error('Invalid translation provider');
    }
    providers[id] = {
      label: typeof provider.label === 'string' ? provider.label.slice(0, 80) : id,
      disclosure: typeof provider.disclosure === 'string' ? provider.disclosure.slice(0, 500) : '',
      translate: provider.translate,
    };
  }

  A.translation = { providers, list, translate, register, publicPageUrl };
})(window.Astarix);
