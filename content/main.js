// Orquestração: carrega configurações, observa o DOM (MutationObserver) e mantém os painéis.
(function () {
  'use strict';
  const FF = globalThis.__FF;
  if (FF.started) return;
  FF.started = true;

  let mo = null, debounce = null, firstMut = 0, active = false;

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
    if (count === 0 && top && document.querySelector('a[href*="/item/"], [class*="itemCard_"]')) {
      FF.log('nenhum card lido; motivos:', reasons);
      FF.ui.notice('Não consegui ler os cards desta página (motivo mais comum: ' + top[0] + '). Troque o idioma do site para English; se persistir, ative o modo debug e envie o HTML de um card.');
    } else FF.ui.notice(null);
  }

  function scan() {
    firstMut = 0;
    if (!active) return;
    const found = collectCards();
    reportReadFailure(found.length);
    for (const { el, result, anchor } of found) {
      if (!result.ok) { FF.scheduler.upsert(el, { sig: 'bad|' + result.reason, reason: result.reason }); continue; }
      const d = result.data;
      if (FF.settings.onlyKnives && !FF.naming.isKnife(d)) { FF.scheduler.drop(el); continue; }
      FF.log('card', d);
      FF.scheduler.upsert(el, { sig: FF.parser.signature(d), data: d, naming: FF.naming.build(d), anchor });
    }
    FF.scheduler.sweep();
    FF.scheduler.peek();
  }

  // Junta mudanças próximas, mas nunca espera mais de 0,5 s: um site que se mexe sem parar não atrasa os cards novos.
  function schedule() {
    const now = Date.now();
    firstMut ||= now;
    clearTimeout(debounce);
    debounce = setTimeout(scan, Math.max(0, Math.min(120, firstMut + 500 - now)));
  }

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
    if (['fxMode', 'fxManual', 'useSales', 'maxTolerance'].some((k) => FF.settings[k] !== prev[k])) { FF.clearFx(); FF.scheduler.stopAll(); scan(); return; } // refaz pelo cache
    if (FF.settings.customCardSelector !== prev.customCardSelector || FF.settings.onlyKnives !== prev.onlyKnives) { FF.scheduler.stopAll(); scan(); return; }
    if (FF.settings.keyUpdatedAt !== prev.keyUpdatedAt) FF.scheduler.unblock();
    FF.scheduler.refreshAll();
  });

  // Diagnóstico pedido pelo usuário no popup: o que foi lido + HTML de UM card, para ajustar a leitura.
  // Só card de item (link /item/ ou bloco lido como card): nada do cabeçalho da conta, como nome ou saldo.
  function diagnose() {
    const found = collectCards();
    const el = found[0]?.el || document.querySelector('[class*="itemCard_"]') || document.querySelector('main a[href*="/item/"]');
    let html = '(nenhum card encontrado)';
    if (el) { const c = el.cloneNode(true); c.querySelectorAll('[data-ff-host]').forEach((n) => n.remove()); html = c.outerHTML.slice(0, 20000); }
    const cards = found.slice(0, 5).map(({ result }) => (result.ok ? { ...result.data, icon: !!result.data.icon, naming: FF.naming.build(result.data) } : result.reason));
    return JSON.stringify({ versao: FF.VERSION, pagina: location.host + location.pathname, idioma: document.documentElement.lang,
      cardsLidos: found.length, motivos: FF.parser.lastReasons || {}, cards }, null, 1) + '\n\nHTML do 1º card:\n' + html;
  }
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id === chrome.runtime.id && msg?.type === 'FF_DIAG') sendResponse(diagnose());
  });

  (async function boot() {
    await loadSettings();
    if (!document.body) await new Promise((r) => addEventListener('DOMContentLoaded', r, { once: true }));
    if (FF.settings.enabled) start();
  })();
})();
