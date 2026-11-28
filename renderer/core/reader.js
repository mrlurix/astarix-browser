// ─────────────────────────────────────────────────────────────
// Reader Mode: heuristic article extraction plus a sanitized reading
// view. Website scripts are never copied or executed. The original
// document is left intact; exiting removes only our overlay.
// ─────────────────────────────────────────────────────────────

window.Astarix = window.Astarix || {};

(function (A) {
  const cssKeys = new WeakMap();
  const READER_CSS = `
    #astarix-reader-overlay { position:fixed; inset:0; z-index:2147483647; overflow:auto; background:#f4f5f7; color:#1c1e24; padding:40px 18px 72px; font-family:"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif; }
    #astarix-reader-overlay[data-theme="dark"] { background:#17181c; color:#e9eaee; }
    #astarix-reader { max-width:720px; margin:0 auto; }
    #astarix-reader-header { background:transparent !important; padding:0 0 16px !important; margin:0 0 26px !important; border:0; border-bottom:1px solid #d8dce3; }
    #astarix-reader-overlay[data-theme="dark"] #astarix-reader-header { border-color:#333741; }
    #astarix-reader-title { font-size:26px; font-weight:600; line-height:1.3; margin:0 0 14px; }
    #astarix-reader-actions { display:flex; gap:6px; flex-wrap:wrap; }
    #astarix-reader-actions button { border:1px solid #c2c7d1; background:transparent; color:inherit; border-radius:4px; padding:5px 10px; cursor:pointer; font-size:12px; }
    #astarix-reader-actions button:hover { background:rgba(90,99,200,.12); }
    #astarix-reader-overlay[data-theme="dark"] #astarix-reader-actions button { border-color:#454a56; }
    #astarix-reader-content { font-size:16px; line-height:1.7; overflow-wrap:break-word; }
    #astarix-reader-content p { margin:0 0 18px; }
    #astarix-reader-content h2,#astarix-reader-content h3,#astarix-reader-content h4 { line-height:1.35; margin:28px 0 10px; font-weight:600; }
    #astarix-reader-content h2 { font-size:22px; } #astarix-reader-content h3 { font-size:19px; } #astarix-reader-content h4 { font-size:17px; }
    #astarix-reader-content a { color:#5a63c8; }
    #astarix-reader-overlay[data-theme="dark"] #astarix-reader-content a { color:#9aa2e8; }
    #astarix-reader-content blockquote { margin:0 0 20px; padding:2px 0 2px 16px; border-left:3px solid #5a63c8; }
    #astarix-reader-content pre { background:#e7e9ee; padding:14px; border-radius:6px; overflow:auto; font:13px/1.5 Consolas,monospace; }
    #astarix-reader-overlay[data-theme="dark"] #astarix-reader-content pre { background:#212328; }
    #astarix-reader-content img { max-width:100%; height:auto; border-radius:6px; }
    #astarix-reader-content figure { margin:0 0 22px; }
    #astarix-reader-content figcaption { font-size:12px; line-height:1.5; color:#858b98; margin-top:6px; }
    #astarix-reader-footer { margin-top:30px; padding-top:14px; border-top:1px solid #d8dce3; font-size:12px; line-height:1.5; color:#858b98; }
    #astarix-reader-overlay[data-theme="dark"] #astarix-reader-footer { border-color:#333741; }
  `;

  function readerScript(theme) {
    const existing = window.__astarixReader;
    if (existing && typeof existing.exit === 'function') { existing.exit(); return { active: false }; }
    if (!/^https?:$/.test(location.protocol) || !document.body) return { active: false, error: 'Reader Mode needs a web page with article content' };

    const textOf = el => (el && (el.innerText || el.textContent) || '').trim();
    let best = null;
    let bestScore = 0;
    const candidates = document.body.querySelectorAll('article, main, [role="main"], section, div');
    for (let i = 0; i < candidates.length && i < 2500; i++) {
      const el = candidates[i];
      const text = textOf(el);
      if (text.length < 220) continue;
      const paragraphs = el.getElementsByTagName('p').length;
      if (text.length / Math.max(1, paragraphs) < 25) continue;
      const links = el.getElementsByTagName('a');
      let linkText = 0;
      for (let j = 0; j < links.length; j++) linkText += textOf(links[j]).length;
      if (linkText / text.length > 0.55) continue;
      const score = text.length - linkText;
      if (score > bestScore) { bestScore = score; best = el; }
    }
    if (!best || bestScore < 220) return { active: false, error: 'No readable article was found on this page' };

    const overlay = document.createElement('div');
    overlay.id = 'astarix-reader-overlay';
    overlay.setAttribute('data-theme', theme === 'dark' ? 'dark' : 'light');
    const holder = document.createElement('article');
    holder.id = 'astarix-reader';
    const header = document.createElement('header');
    header.id = 'astarix-reader-header';
    const heading = document.createElement('h1');
    heading.id = 'astarix-reader-title';
    const pageHeading = document.querySelector('h1');
    heading.textContent = (textOf(pageHeading) || document.title || 'Untitled').slice(0, 240);
    header.appendChild(heading);

    const actions = document.createElement('div');
    actions.id = 'astarix-reader-actions';
    const button = (label, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.addEventListener('click', fn);
      actions.appendChild(b);
      return b;
    };
    const light = button('Light', () => overlay.setAttribute('data-theme', 'light'));
    const dark = button('Dark', () => overlay.setAttribute('data-theme', 'dark'));
    const exitButton = button('Exit Reader', () => window.__astarixReader.exit());
    const syncThemeButtons = () => {
      const isDark = overlay.getAttribute('data-theme') === 'dark';
      light.setAttribute('aria-pressed', String(!isDark));
      dark.setAttribute('aria-pressed', String(isDark));
    };
    syncThemeButtons();
    const themeObserver = new MutationObserver(syncThemeButtons);
    themeObserver.observe(overlay, { attributes: true, attributeFilter: ['data-theme'] });
    header.appendChild(actions);
    holder.appendChild(header);

    const content = document.createElement('div');
    content.id = 'astarix-reader-content';
    const selectedTags = new Set(['P', 'H2', 'H3', 'H4', 'BLOCKQUOTE', 'UL', 'OL', 'PRE', 'FIGURE']);
    // A hostile or merely huge page must not be able to turn Reader Mode into
    // a main-thread denial-of-service. Both node count and text are capped.
    const MAX_NODES = 400;
    let textBudget = 250000;
    const appendText = (to, value) => {
      const text = String(value || '');
      const allowed = Math.max(0, Math.min(text.length, textBudget));
      if (allowed) to.appendChild(document.createTextNode(text.slice(0, allowed)));
      textBudget -= allowed;
    };
    const nodes = Array.from(best.querySelectorAll('p,h2,h3,h4,blockquote,ul,ol,pre,figure')).slice(0, MAX_NODES * 2);
    const selected = new Set(nodes);
    const safeUrl = value => {
      if (typeof value !== 'string') return '';
      try { const u = new URL(value, location.href); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch (_) { return ''; }
    };
    const appendInline = (source, target) => {
      const walk = (from, to) => {
        for (const node of Array.from(from.childNodes || [])) {
          if (node.nodeType === 3) { appendText(to, node.nodeValue); continue; }
          if (node.nodeType !== 1) continue;
          const tag = node.tagName;
          if (tag === 'BR') { to.appendChild(document.createElement('br')); continue; }
          if (tag === 'A') {
            const href = safeUrl(node.getAttribute('href'));
            if (!href) { walk(node, to); continue; }
            const a = document.createElement('a');
            a.href = href; a.rel = 'noopener noreferrer'; a.target = '_blank';
            walk(node, a); to.appendChild(a); continue;
          }
          if (tag === 'STRONG' || tag === 'B' || tag === 'EM' || tag === 'I' || tag === 'CODE') {
            const clean = document.createElement(tag.toLowerCase());
            walk(node, clean); to.appendChild(clean); continue;
          }
          walk(node, to);
        }
      };
      walk(source, target);
    };

    let added = 0;
    for (const node of nodes) {
      if (added >= MAX_NODES || textBudget <= 0) break;
      if (node.closest('script,style,noscript,nav,aside,footer,form')) continue;
      let parent = node.parentElement;
      let nested = false;
      while (parent && parent !== best) {
        if (selected.has(parent)) { nested = true; break; }
        parent = parent.parentElement;
      }
      if (nested) continue;
      const tag = node.tagName;
      if (tag === 'P' && textOf(node).length < 25) continue;
      let clean = null;
      if (tag === 'P' || /^H[2-4]$/.test(tag)) {
        clean = document.createElement(tag.toLowerCase());
        appendInline(node, clean);
      } else if (tag === 'BLOCKQUOTE') {
        clean = document.createElement('blockquote');
        appendInline(node, clean);
      } else if (tag === 'PRE') {
        clean = document.createElement('pre');
        const text = String(node.textContent || '').slice(0, textBudget);
        clean.textContent = text;
        textBudget -= text.length;
      } else if (tag === 'UL' || tag === 'OL') {
        clean = document.createElement(tag.toLowerCase());
        for (const li of Array.from(node.children).filter(child => child.tagName === 'LI')) {
          const item = document.createElement('li');
          appendInline(li, item);
          clean.appendChild(item);
        }
      } else if (tag === 'FIGURE') {
        const image = node.querySelector('img');
        const src = image && safeUrl(image.currentSrc || image.src);
        if (!src) continue;
        clean = document.createElement('figure');
        const img = document.createElement('img');
        img.src = src; img.alt = (image && image.getAttribute('alt') || '').slice(0, 300);
        img.referrerPolicy = 'no-referrer'; img.loading = 'lazy';
        clean.appendChild(img);
        const caption = node.querySelector('figcaption');
        if (caption && textOf(caption)) {
          const cap = document.createElement('figcaption');
          const captionText = textOf(caption).slice(0, Math.min(500, textBudget));
          cap.textContent = captionText;
          textBudget -= captionText.length;
          clean.appendChild(cap);
        }
      }
      if (clean) { content.appendChild(clean); added++; }
    }
    if (added < 2) return { active: false, error: 'No readable article was found on this page' };

    const footer = document.createElement('div');
    footer.id = 'astarix-reader-footer';
    footer.textContent = 'Reader Mode · scripts and active page elements are excluded · use Exit Reader to return';
    holder.appendChild(content);
    holder.appendChild(footer);
    overlay.appendChild(holder);

    const previousFocus = document.activeElement;
    const previousScroll = window.scrollY;
    const exit = () => {
      themeObserver.disconnect();
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      try { delete window.__astarixReader; } catch (_) { window.__astarixReader = null; }
      if (previousFocus && typeof previousFocus.focus === 'function') { try { previousFocus.focus({ preventScroll: true }); } catch (_) {} }
      window.scrollTo(0, previousScroll);
    };
    document.body.appendChild(overlay);
    window.__astarixReader = { exit };
    exitButton.focus();
    return { active: true, title: heading.textContent };
  }

  async function reset(el) {
    const key = cssKeys.get(el);
    if (!key) return;
    cssKeys.delete(el);
    try { await el.removeInsertedCSS(key); } catch (_) {}
  }

  async function toggle(el, theme) {
    if (!el) return { active: false, error: 'Open a page first' };
    await reset(el);
    let key = '';
    try {
      key = await el.insertCSS(READER_CSS);
      if (key) cssKeys.set(el, key);
      const result = await el.executeJavaScript('(' + readerScript.toString() + ')(' + JSON.stringify(theme === 'dark' ? 'dark' : 'light') + ')');
      if (!result || !result.active) await reset(el);
      return result || { active: false, error: 'Reader Mode is unavailable' };
    } catch (err) {
      await reset(el);
      return { active: false, error: err.message || 'Reader Mode failed' };
    }
  }

  A.reader = { toggle, reset };
})(window.Astarix);
