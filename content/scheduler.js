// Fila de consultas do lado da página:
//  - só consulta cards VISÍVEIS (IntersectionObserver, com margem de 300px);
//  - no máximo `maxConcurrent` consultas em andamento (2 por padrão, até 3);
//  - cards são atendidos de cima para baixo, a partir do que está na tela;
//  - consultas idênticas em andamento são compartilhadas (sem duplicar);
//  - HTTP 429: pausa a fila até o horário informado pelo service worker (sem repetir em loop);
//  - erro comum: não repete sozinho — o usuário clica em ↻.
// O service worker aplica ainda cache, limite global de requisições HTTP e backoff.
(function () {
  'use strict';
  const FF = globalThis.__FF;

  const entries = new Set();
  const byEl = new WeakMap();
  const inflight = new Map();
  const DWELL_MS = 700; // card precisa ficar visível este tempo antes de gastar cota (rolagem rápida não consulta)
  let running = 0, pausedUntil = 0, pumpTimer = null, blocked = null, io = null;

  const waiting = (en) => en.state.status === 'pending' || en.state.status === 'paused';

  function ensureObserver() {
    if (io) return;
    io = new IntersectionObserver((list) => {
      let any = false;
      for (const e of list) {
        const en = byEl.get(e.target);
        if (!en) continue;
        en.visible = e.isIntersecting;
        en.visibleSince = e.isIntersecting ? Date.now() : 0;
        if (e.isIntersecting) any = true;
        if (waiting(en)) render(en);
      }
      if (any) pump();
    }, { rootMargin: '300px 0px' });
  }

  function viewState(en) {
    const s = en.state;
    const hide = FF.settings.onlyPositive && ((s.status === 'found' && !(s.roi > 0)) || s.status === 'none');
    return {
      ...s, hidden: hide, visible: en.visible,
      dashPrice: !en.data ? NaN : en.dashUsd != null ? en.dashUsd : en.data.currency === 'BRL' ? NaN : en.data.price,
      dashBrl: en.data && en.data.currency === 'BRL' ? en.data.price : null, fx: en.fx || null,
      float: en.data ? en.data.float : NaN,
      priceSuspect: !!(en.data && en.data.priceCheck === 'suspect'), pattern: !!en.pattern,
      maxTol: FF.settings.maxTolerance
    };
  }
  function render(en) { en.panel.render(viewState(en)); }
  function setState(en, patch) { en.state = { ...en.state, ...patch }; render(en); }

  function rank(en) {
    const r = en.el.getBoundingClientRect();
    return r.top < 0 ? 1e6 - r.top : r.top; // primeiro o que está na tela, de cima para baixo
  }

  function pump() {
    clearTimeout(pumpTimer);
    if (!FF.settings.enabled) return;
    if (blocked) { for (const en of entries) if (waiting(en)) setState(en, { status: blocked }); return; }
    const now = Date.now();
    if (pausedUntil > now) { pumpTimer = setTimeout(pump, pausedUntil - now + 100); return; }

    while (running < FF.settings.maxConcurrent) {
      let best = null, bestRank = Infinity, soonest = Infinity;
      for (const en of entries) {
        if (!en.visible || en.running || !waiting(en)) continue;
        const left = DWELL_MS - (now - en.visibleSince);
        if (left > 0) { soonest = Math.min(soonest, left); continue; } // ainda "passando" pela tela
        const r = rank(en);
        if (r < bestRank) { best = en; bestRank = r; }
      }
      if (!best) { if (soonest < Infinity) pumpTimer = setTimeout(pump, soonest + 20); break; }
      run(best);
    }
  }

  async function run(en) {
    running++; en.running = true;
    const token = en.token;
    setState(en, { status: 'loading' });
    const force = en.force === true; en.force = false;
    let res;
    // Site em R$: converte o preço para US$ (o CSFloat cobra em dólar) ANTES de gastar cota.
    en.dashUsd = null; en.fx = null;
    if (en.data.currency === 'BRL') {
      const fx = await FF.getFx();
      if (fx && fx.rate > 0) { en.fx = fx; en.dashUsd = en.data.price / fx.rate; }
      else res = { status: 'error', message: 'Câmbio indisponível. Defina um valor manual nas configurações.' };
    }
    if (!res) {
      const float = Number.isFinite(en.data.float) ? en.data.float : null; // null = card sem float
      const key = `${en.mhn}|${en.category}|${float}${force ? '|force' : ''}`;
      let p = inflight.get(key);
      if (!p) {
        p = FF.sendLookup({ mhn: en.mhn, category: en.category, float, force })
          .finally(() => inflight.delete(key));
        inflight.set(key, p);
      }
      try { res = await p; } catch { res = { status: 'error', message: 'Falha na consulta' }; }
    }
    running--; en.running = false;
    if (token === en.token && entries.has(en)) apply(en, res);
    pump();
  }

  function apply(en, res) {
    FF.log('resultado', en.mhn, res);
    switch (res && res.status) {
      case 'ok': {
        const csfPrice = res.csfPriceCents / 100;
        const { diff, roi } = FF.calc.compute(en.dashUsd != null ? en.dashUsd : en.data.price, csfPrice);
        // ROI muito fora do normal quase sempre indica item/pattern diferente ou leitura errada: sinaliza.
        const outlier = roi !== null && (roi >= 100 || roi <= -50);
        setState(en, {
          status: 'found', csfPrice, diff, roi, tolerance: res.tolerance, csfFloat: res.csfFloat, outlier, at: res.at, noFloat: !!res.noFloat,
          count: res.count, capped: res.capped, secondPrice: res.secondPriceCents ? res.secondPriceCents / 100 : null
        });
        break;
      }
      case 'none': setState(en, { status: 'none', tolerance: res.tolerance, at: res.at }); break;
      case 'rate_limited':
        pausedUntil = Math.max(pausedUntil, res.retryAt || Date.now() + 30000);
        setState(en, { status: 'paused', retryAt: pausedUntil, reason: res.reason });
        for (const o of entries) if (o !== en && o.state.status === 'pending') setState(o, { status: 'paused', retryAt: pausedUntil, reason: res.reason });
        break;
      case 'no_key': case 'auth_error':
        blocked = res.status; setState(en, { status: res.status }); break;
      default: setState(en, { status: 'error', message: (res && res.message) || 'falha na consulta' });
    }
  }

  function retry(en) {
    if (en.state.status !== 'error') return;
    setState(en, { status: 'pending' });
    pump();
  }

  // "Atualizar agora": consulta de novo ignorando o cache (gasta cota; use para conferir um item antes de agir).
  function refresh(en) {
    if (en.running || !en.data || !en.mhn) return;
    en.force = true; en.visibleSince = en.visible ? Date.now() - DWELL_MS : 0;
    setState(en, { status: 'pending' });
    pump();
  }

  function createEntry(el) {
    const en = { el, visible: false, running: false, token: 0, sig: null, data: null, mhn: null, category: 1, state: { status: 'pending' } };
    en.panel = FF.ui.createPanel({ onRetry: () => retry(en), onRefresh: () => refresh(en), card: el });
    el.appendChild(en.panel.host);
    ensureObserver();
    io.observe(el);
    entries.add(en); byEl.set(el, en);
    return en;
  }

  // Cria/atualiza a entrada de um card. `info` = { sig, data, naming, reason }
  function upsert(el, info) {
    let en = byEl.get(el);
    if (!en) en = createEntry(el);
    else if (en.sig === info.sig) {
      if (!en.panel.host.isConnected) el.appendChild(en.panel.host);
      return en;
    }
    en.token++; en.sig = info.sig; en.data = info.data || null; en.dashUsd = null; en.fx = null;
    en.mhn = info.naming && info.naming.ok ? info.naming.mhn : null;
    en.category = info.naming && info.naming.ok ? info.naming.category : 1;
    en.pattern = !!(info.naming && info.naming.ok && info.naming.patternSensitive);
    if (!info.data) setState(en, { status: 'bad', message: 'Card não identificado: ' + info.reason });
    else if (!info.naming.ok) setState(en, { status: 'bad', message: 'Item não suportado: ' + info.naming.reason });
    else setState(en, { status: blocked || 'pending' });
    pump();
    return en;
  }

  function sweep() {
    for (const en of [...entries]) {
      if (!en.el.isConnected) remove(en);
    }
  }
  function remove(en) {
    en.token++; entries.delete(en);
    if (io) io.unobserve(en.el);
    en.panel.host.remove();
    if (en.panel.dispose) en.panel.dispose();
  }

  function stopAll() {
    for (const en of [...entries]) remove(en);
    if (io) { io.disconnect(); io = null; }
    clearTimeout(pumpTimer);
  }

  // Chave nova salva: libera a fila e refaz os cards que dependiam da chave.
  function unblock() {
    blocked = null; pausedUntil = 0;
    for (const en of entries) if (en.state.status === 'no_key' || en.state.status === 'auth_error') setState(en, { status: 'pending' });
    pump();
  }

  function refreshAll() { for (const en of entries) render(en); pump(); }

  // Câmbio (R$ por US$) vindo do service worker; guardado 5 min na página.
  let fxCache = null;
  FF.getFx = async function () {
    if (fxCache && Date.now() - fxCache.t < 300000) return fxCache.v;
    try {
      const v = await chrome.runtime.sendMessage({ type: 'FF_FX' });
      if (v && v.rate > 0) { fxCache = { t: Date.now(), v }; return v; }
    } catch { /* ignore */ }
    return null;
  };

  FF.sendLookup = async function (payload) {
    try {
      const res = await chrome.runtime.sendMessage({ type: 'FF_LOOKUP', payload });
      return res || { status: 'error', message: 'Sem resposta da extensão' };
    } catch {
      return { status: 'error', message: 'Extensão recarregada — atualize a página.' };
    }
  };

  FF.scheduler = { upsert, sweep, stopAll, unblock, refreshAll, pump, entryFor: (el) => byEl.get(el) };
})();
