// Copied from ECMS Pro apps/web/src/site/site.js (commit 22554e87), changed: exam (03 D10): no consent, analytics, RUM, pricing toggle or forms.
// @ts-check
/**
 * site.js — the only script of the public site (03 D10). Built as a global, NOT injected entry of the student web build
 * (angular.json: bundleName "site", inject: false); the site server links it as /site.js?v=<sha8> with `defer`. No
 * inline script anywhere (CSP `script-src 'self'`): it reads the JSON data block `#ecms-site` the renderer writes
 * (SiteClientConfig, @exam/shared site/dto.ts).
 *
 * Every page works without it (radios for tabs, <details> menus and FAQ). It adds: the mobile menu closing on Escape
 * and on a click outside; Home / End on the tour tabs; the YouTube facade; and, in the CMS editor's preview frame only
 * (`preview: true`), the preview bridge (@exam/shared site/preview-protocol.ts).
 */
(() => {
  const d = document;

  /** @typedef {{ v: 1, lang: 'ar' | 'en', hostKind: 'platform', pageType: string, preview?: true }} SiteClientConfig */

  /** @param {string} id */
  function readJson(id) {
    const el = d.getElementById(id);
    if (!el || !el.textContent) return null;
    try {
      return JSON.parse(el.textContent);
    } catch {
      return null;
    }
  }

  /** @type {SiteClientConfig | null} */
  const config = readJson('ecms-site');
  if (!config || config.v !== 1) return;
  const cfg = config;
  d.documentElement.dataset['ecmsSite'] = cfg.pageType;

  /* ---------------------------------------------------------------- menu, tabs, video */

  for (const menu of /** @type {NodeListOf<HTMLDetailsElement>} */ (d.querySelectorAll('details[data-menu]'))) {
    const summary = menu.querySelector('summary');
    menu.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && menu.open) {
        menu.open = false;
        if (summary) summary.focus();
      }
    });
    d.addEventListener('click', (e) => { if (menu.open && !menu.contains(/** @type {Node} */ (e.target))) menu.open = false; });
  }

  // tour tabs are a native radio group (arrows work); Home / End jump to the first / last tab
  for (const tour of d.querySelectorAll('.tour')) {
    const radios = /** @type {HTMLInputElement[]} */ ([...tour.querySelectorAll(':scope > input[type="radio"]')]);
    tour.addEventListener('keydown', (e) => {
      const ke = /** @type {KeyboardEvent} */ (e);
      if ((ke.key !== 'Home' && ke.key !== 'End') || !radios.includes(/** @type {HTMLInputElement} */ (ke.target))) return;
      const to = ke.key === 'Home' ? radios[0] : radios[radios.length - 1];
      if (!to) return;
      ke.preventDefault();
      to.checked = true;
      to.focus();
    });
  }

  // the YouTube facade: the frame (youtube-nocookie.com, allowed by this page's frame-src) loads on click only
  d.addEventListener('click', (e) => {
    const a = /** @type {Element} */ (e.target).closest && /** @type {HTMLAnchorElement | null} */ (/** @type {Element} */ (e.target).closest('a.video-facade[data-youtube]'));
    const id = a && a.getAttribute('data-youtube');
    if (!a || !id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return;
    e.preventDefault();
    const frame = d.createElement('iframe');
    frame.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`;
    frame.title = a.getAttribute('aria-label') || '';
    frame.allow = 'autoplay; encrypted-media; picture-in-picture';
    frame.allowFullscreen = true;
    frame.className = 'video-frame';
    a.replaceWith(frame);
    frame.focus();
  });

  /* ---------------------------------------------------------------- the editor's preview frame (preview mode only) */

  // @exam/shared site/preview-protocol.ts: the frame posts ids and scroll positions only (targetOrigin '*': a sandboxed
  // frame cannot know its parent's origin, and the editor checks event.source); it obeys highlight / scroll-to only from
  // its own parent window. Links do not navigate inside the preview.
  if (cfg.preview && window.parent !== window) {
    const ID = /^[a-z0-9]{6,24}$/;
    const MAX = 1000000;
    /** @param {Record<string, unknown>} m */
    const post = (m) => { try { parent.postMessage({ source: 'ecms-preview', v: 1, ...m }, '*'); } catch { /* the editor is gone */ } };
    /** @param {string} id */
    const section = (id) => /** @type {HTMLElement | null} */ (d.querySelector(`[data-section-id="${id}"]`));
    const y = /(?:^|[#&])y=(\d{1,7})/.exec(location.hash);
    addEventListener('load', () => {
      // instant: the stylesheet's smooth scrolling would replay the way down after every autosave reload
      if (y) scrollTo({ top: Math.min(MAX, Number(y[1])), behavior: 'instant' });
      const ids = [...d.querySelectorAll('[data-section-id]')].map((el) => /** @type {HTMLElement} */ (el).dataset['sectionId'] || '');
      post({ type: 'ready', sections: ids.filter((i) => ID.test(i)).slice(0, 100), height: Math.min(MAX, d.documentElement.scrollHeight) });
    });
    d.addEventListener('click', (e) => {
      const target = /** @type {Element} */ (e.target);
      if (!target || !target.closest) return;
      const a = target.closest('a[href]');
      if (a && !a.matches('a.video-facade[data-youtube]')) {
        e.preventDefault();
        const href = a.getAttribute('href') || '';
        if (href.length <= 500) post({ type: 'link', href });
      }
      const s = /** @type {HTMLElement | null} */ (target.closest('[data-section-id]'));
      const id = s && s.dataset['sectionId'];
      if (id && ID.test(id)) post({ type: 'select', sectionId: id });
    }, true);
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let scrolled;
    addEventListener('scroll', () => {
      clearTimeout(scrolled);
      scrolled = setTimeout(() => post({ type: 'scroll', y: Math.min(MAX, Math.max(0, Math.round(scrollY))) }), 150);
    }, { passive: true });
    addEventListener('message', (e) => {
      const m = e.data;
      if (e.source !== parent || !m || typeof m !== 'object' || m.source !== 'ecms-preview' || m.v !== 1) return;
      if (m.type === 'highlight') {
        for (const el of d.querySelectorAll('[data-ecms-selected]')) el.removeAttribute('data-ecms-selected');
        const el = typeof m.sectionId === 'string' && ID.test(m.sectionId) ? section(m.sectionId) : null;
        if (el) el.setAttribute('data-ecms-selected', '');
      } else if (m.type === 'scroll-to' && typeof m.sectionId === 'string' && ID.test(m.sectionId)) {
        const el = section(m.sectionId);
        if (el) el.scrollIntoView({ block: 'start' });
      }
    });
  }
})();
