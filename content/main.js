// Orquestração: carrega configurações, observa o DOM (MutationObserver) e mantém os painéis.
(function () {
  'use strict';
  const FF = globalThis.__FF;
  if (FF.started) return;
  FF.started = true;

  let mo = null, debounce = null, active = false;

  async function loadSettings() {
    try {
      const { ffSettings } = await chrome.storage.sync.get('ffSettings');
      FF.settings = { ...FF.DEFAULTS, ...(ffSettings || {}) };
    } catch { FF.settings = { ...FF.DEFAULTS }; }
  }

  function isOwnMutation(m) {
    const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
    if (t && t.closest && t.closest('[data-ff-host]')) return true;
    const nodes = [...m.addedNodes, ...m.removedNodes];
    return nodes.length > 0 && nodes.every((n) => n.nodeType === 1 && n.hasAttribute('data-ff-host'));
  }

  function collectCards() {
    const sel = FF.settings.customCardSelector;
    if (!sel) return FF.parser.discover();
    let els = [];
    try { els = [...document.querySelectorAll(sel)]; } catch { FF.log('seletor CSS inválido'); }
    return els.map((el) => ({ el, result: FF.parser.parseElement(el) }));
  }

  function reportReadFailure(count) {
    if (FF.site !== 'br' || FF.settings.customCardSelector) return;
    const reasons = (FF.parser && FF.parser.lastReasons) || {};
    // "português" é o motivo mais útil de mostrar; senão o mais frequente.
    const top = Object.entries(reasons).sort((a, b) => (/portugu/.test(b[0]) - /portugu/.test(a[0])) || (b[1] - a[1]))[0];
    if (count === 0 && top) {
      FF.log('nenhum card lido; motivos:', reasons);
      FF.ui.notice('Não consegui ler os cards desta página (motivo mais comum: ' + top[0] + '). Troque o idioma do site para English; se persistir, ative o modo debug e envie o HTML de um card.');
    } else FF.ui.notice(null);
  }

  function scan() {
    if (!active) return;
    const found = collectCards();
    reportReadFailure(found.length);
    for (const { el, result } of found) {
      if (!result.ok) { FF.scheduler.upsert(el, { sig: 'bad|' + result.reason, reason: result.reason }); continue; }
      const d = result.data;
      FF.log('card', d);
      FF.scheduler.upsert(el, { sig: FF.parser.signature(d), data: d, naming: FF.naming.build(d) });
    }
    FF.scheduler.sweep();
  }

  function schedule() { clearTimeout(debounce); debounce = setTimeout(scan, 350); }

  function start() {
    if (active) return;
    active = true;
    mo = new MutationObserver((muts) => { if (muts.some((m) => !isOwnMutation(m))) schedule(); });
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    scan();
  }

  function stop() {
    active = false;
    if (mo) { mo.disconnect(); mo = null; }
    clearTimeout(debounce);
    FF.scheduler.stopAll();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync' || !changes.ffSettings) return;
    const prev = FF.settings;
    FF.settings = { ...FF.DEFAULTS, ...(changes.ffSettings.newValue || {}) };
    if (FF.settings.enabled !== prev.enabled) { FF.settings.enabled ? start() : stop(); return; }
    if (FF.settings.customCardSelector !== prev.customCardSelector) { FF.scheduler.stopAll(); scan(); return; }
    if (FF.settings.keyUpdatedAt !== prev.keyUpdatedAt) FF.scheduler.unblock();
    FF.scheduler.refreshAll();
  });

  (async function boot() {
    await loadSettings();
    if (!document.body) await new Promise((r) => addEventListener('DOMContentLoaded', r, { once: true }));
    if (FF.settings.enabled) start();
  })();
})();
