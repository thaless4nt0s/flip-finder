// Filas do lado da página. Três passos, do mais barato ao mais caro:
//  1. peek   — ao ler a página, um pedido só responde todos os cards que já estão guardados;
//  2. sales  — cards visíveis por 0,25 s: histórico de vendas, de cima para baixo;
//  3. check  — quem pode dar lucro e ficou 0,7 s na tela: confere os anúncios, cliques primeiro e depois o maior lucro estimado.
// Cada card espera a própria cota (retryAt): um limite nunca trava o resto da página.
(function () {
  'use strict';
  const FF = globalThis.__FF;

  const entries = new Set();
  const byEl = new WeakMap();
  const LANES = {
    sales: { dwell: 250, max: () => 5, running: 0 }, // o service worker limita o ritmo real
    check: { dwell: 700, max: () => FF.settings.maxConcurrent, running: 0 }
  };
  let pumpTimer = null, blocked = null, io = null;

  function ensureObserver() {
    if (io) return;
    io = new IntersectionObserver((list) => {
      for (const e of list) {
        const en = byEl.get(e.target);
        if (!en) continue;
        if (e.isIntersecting && !en.visible) en.visibleSince = Date.now();
        en.visible = e.isIntersecting;
        if (en.state.status === 'pending') render(en);
      }
      pump();
    }, { rootMargin: '300px 0px' });
  }

  function viewState(en) {
    const s = en.state, d = en.data;
    const hide = FF.settings.onlyPositive && ((s.status === 'found' && !['pos', 'warn', 'cand'].includes(s.verdict.tone)) || ['none', 'few_sales'].includes(s.status));
    return { ...s, hidden: hide, visible: en.visible, price: d ? d.price : NaN, currency: d ? d.currency : 'USD', fx: en.fx || null,
      float: d ? d.float : NaN, naming: en.naming, lockDays: d ? d.lockDays : undefined, canOffer: !!(d && d.canOffer),
      seed: d && d.inspect ? d.inspect.paintSeed : null, maxTol: FF.settings.maxTolerance, checking: en.running && en.lane === 'check' };
  }
  function render(en) { en.panel.render(viewState(en)); }
  function setState(en, patch) { en.state = { ...en.state, ...patch }; render(en); summarize(); }

  // ---- pedidos ----
  async function fxFor(en) {
    if (en.data.currency !== 'BRL') return { rate: 1, source: 'preço em US$', ok: true };
    return FF.getFx();
  }
  function payloadOf(en, mode) {
    const n = en.naming, float = Number.isFinite(en.data.float) ? en.data.float : null; // null = card sem float
    return { mhn: n.mhn, category: n.category, float: n.vanilla ? null : float, vanilla: n.vanilla, paintIndex: n.paintIndex, needsPhase: n.needsPhase,
      icon: en.data.icon || null, minTargetCents: FF.calc.minTargetCents(en.data.price, en.fx.rate, FF.settings), mode, retry: en.retry || undefined };
  }

  async function peek() {
    const list = [...entries].filter((en) => en.need === 'sales' && !en.peeked && !en.running);
    if (!list.length || blocked) { pump(); return; }
    for (const en of list) { en.peeked = true; en.running = true; }
    const tokens = list.map((en) => en.token);
    let res = null;
    try {
      const fx = await Promise.all(list.map(fxFor));
      const ready = list.map((en, i) => (tokens[i] === en.token && fx[i] ? (en.fx = fx[i], payloadOf(en, 'peek')) : null));
      const ans = await FF.send({ type: 'FF_PEEK', payloads: ready.filter(Boolean) });
      if (Array.isArray(ans)) { let k = 0; res = ready.map((p) => (p ? ans[k++] : null)); }
    } catch { /* segue pelo caminho normal */ }
    list.forEach((en, i) => {
      if (tokens[i] !== en.token) return; // o card mudou no meio: o novo conteúdo já está na fila
      en.running = false;
      if (res && res[i] && !['miss', 'error', 'rate_limited'].includes(res[i].status) && entries.has(en)) apply(en, res[i]);
    });
    pump();
  }

  function pump() {
    clearTimeout(pumpTimer);
    if (!FF.settings.enabled) return;
    if (blocked) { for (const en of entries) if (en.need && en.state.status === 'pending') setState(en, { status: blocked }); return; }
    const now = Date.now();
    let soonest = Infinity;
    for (const lane of ['sales', 'check']) {
      const L = LANES[lane];
      while (L.running < L.max()) {
        let best = null, bestRank = Infinity;
        for (const en of entries) {
          if (en.need !== lane || en.running) continue;
          if (!en.force) {
            if (!en.visible || (lane === 'check' && document.hidden)) continue;
            const left = Math.max(L.dwell - (now - en.visibleSince), en.retryAt - now);
            if (left > 0) { soonest = Math.min(soonest, left); continue; }
          }
          const top = en.el.getBoundingClientRect().top;
          const r = en.force ? -Infinity : lane === 'check' ? -(en.state.money ? en.state.money.profit : -1e6) : top < 0 ? 1e6 - top : top;
          if (!best || r < bestRank) { best = en; bestRank = r; }
        }
        if (!best) break;
        run(best, lane);
      }
    }
    if (soonest < Infinity) pumpTimer = setTimeout(pump, Math.min(soonest, 60e3) + 20);
  }

  async function run(en, lane) {
    const L = LANES[lane], token = en.token, force = en.force;
    L.running++; en.running = true; en.lane = lane; en.force = false;
    if (en.market) render(en); else setState(en, { status: 'loading' });
    let res = null;
    try {
      en.fx = (await fxFor(en)) || en.fx;
      res = en.fx ? await FF.send({ type: 'FF_LOOKUP', payload: payloadOf(en, force ? 'force' : lane === 'check' ? 'verify' : 'sales') })
        : { status: 'error', message: chrome.runtime?.id ? 'Câmbio indisponível. Defina um valor manual nas configurações.' : 'Extensão recarregada — atualize a página.' };
    } catch { /* tratado como erro abaixo */ }
    L.running--; en.retry = false;
    if (token === en.token) { // senão o card já é outro e tem o próprio pedido
      en.running = false;
      if (entries.has(en)) apply(en, res || { status: 'error', message: 'Falha na consulta' }, force);
    }
    pump();
  }

  // Lucro, oferta e veredito são refeitos aqui (sem rede) quando as taxas ou os mínimos mudam.
  function showMarket(en) {
    const m = en.market, s = FF.settings, d = en.data, n = en.naming, rate = en.fx.rate;
    const money = FF.calc.compute(d.price, m.targetCents, rate, s), cover = FF.calc.coverage(m, d.price, rate, s);
    const offer = FF.calc.maxOffer(m, rate, s), gap = offer === null ? null : 1 - offer / d.price;
    // As taxas mudaram e o card descartado pelas vendas agora pode dar lucro: volta para a fila.
    if (m.quick && !m.candidate && m.estCents !== null && m.estCents >= FF.calc.minTargetCents(d.price, rate, s)) {
      en.market = null; en.need = 'sales'; setState(en, { status: 'pending', money: null }); return;
    }
    if (m.candidate && m.estCents < FF.calc.minTargetCents(d.price, rate, s)) { m.candidate = false; m.waiting = null; en.need = null; }
    const verdict = FF.calc.verdict(m, money, s, { priceSuspect: d.priceCheck === 'suspect', seedCritical: n.seedCritical, cover, fxOk: en.fx.ok !== false,
      noFloat: !n.vanilla && !Number.isFinite(d.float) });
    setState(en, { status: 'found', m, money, cover, offer, gap, near: gap !== null && gap > 0 && gap <= FF.calc.NEAR && !n.seedCritical && !['pos', 'warn'].includes(verdict.tone),
      verdict, timing: FF.calc.timing(m, money, d.lockDays), at: m.at, note: null, phase: n.phase || (m.paintIndex ? FF.identity.phaseName(m.paintIndex) : null) });
  }

  const hhmm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  function apply(en, res, forced) {
    FF.log('resultado', en.naming.mhn, res);
    if (blocked && !['no_key', 'auth_error'].includes(res.status)) blocked = null;
    en.retryAt = res.retryAt || 0;
    en.fails = res.waiting === 'error' || (res.quick && res.stale && !res.candidate) ? (en.fails || 0) + 1 : 0;
    if (en.fails) en.retryAt = Math.max(en.retryAt, Date.now() + Math.min(60, 5 * 2 ** (en.fails - 1)) * 60e3); // insiste cada vez menos
    switch (res.status) {
      case 'ok':
        if (res.waiting && en.market && !en.market.quick) { // atualização recusada: o resultado completo que já existe vale mais que a estimativa
          en.need = null; setState(en, { note: 'Não deu para atualizar agora' + (res.waiting === 'quota' ? ': limite de consultas. Libera às ' + hhmm(en.retryAt) + '.' : '.') });
          break;
        }
        en.market = res; en.need = res.candidate ? 'check' : res.quick && res.stale ? 'sales' : null;
        showMarket(en);
        if (res.waiting && (forced || !res.candidate) && en.market) setState(en, { note: 'Não deu para conferir os anúncios agora' + (res.waiting === 'quota' ? ': limite de consultas. Libera às ' + hhmm(en.retryAt) + '.' : '.') });
        break;
      case 'no_sales': en.need = 'check'; en.retryAt = 0; setState(en, { status: 'pending' }); break; // histórico fora do ar: confere só pelos anúncios
      case 'few_sales': case 'phase_unknown': case 'none':
        en.need = null; en.market = null; setState(en, { status: res.status, at: res.at }); break;
      case 'no_key': case 'auth_error':
        blocked = res.status; setState(en, { status: res.status }); break;
      case 'rate_limited':
        en.retryAt = res.retryAt || Date.now() + 60e3;
        if (en.market) setState(en, { note: 'Não deu para atualizar agora: limite de consultas. Libera às ' + hhmm(en.retryAt) + '.' });
        else if (forced) { en.need = null; setState(en, { status: 'error', message: 'limite de consultas. Libera às ' + hhmm(en.retryAt) + '.' }); }
        else setState(en, { status: 'paused', retryAt: en.retryAt, burst: res.burst });
        if (forced && en.market && !en.market.candidate) en.need = null;
        break;
      default: {
        const message = res.message || 'falha na consulta';
        if (en.market) { en.need = en.market.candidate ? 'check' : null; en.retryAt = Date.now() + 5 * 60e3; setState(en, { note: 'Não deu para atualizar: ' + message }); }
        else { en.need = null; setState(en, { status: 'error', message }); }
      }
    }
  }

  // Clique: "Tentar novamente", "Conferir anúncios" ou "Atualizar agora". Usa a reserva de cota dos cliques.
  function refresh(en) {
    if (en.running || !en.data || !en.naming) return;
    blocked = null;
    const triage = ['error', 'auth_error'].includes(en.state.status); // erro na primeira consulta: refaz pelo caminho barato
    en.need = triage ? 'sales' : 'check'; en.force = !triage; en.retry = triage; en.retryAt = 0;
    if (triage) { en.visibleSince = 0; setState(en, { status: 'pending' }); }
    pump();
  }

  // ---- cards ----
  function createEntry(el) {
    const en = { el, visible: false, visibleSince: 0, running: false, lane: null, token: 0, sig: null, data: null, naming: null, market: null,
      need: null, force: false, peeked: false, retryAt: 0, state: { status: 'pending' } };
    en.panel = FF.ui.createPanel({ onRefresh: () => refresh(en), card: el });
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative'; // o selo é posicionado dentro do card
    el.appendChild(en.panel.host);
    ensureObserver();
    io.observe(el);
    entries.add(en); byEl.set(el, en);
    return en;
  }

  // Cria/atualiza a entrada de um card. `info` = { sig, data, naming, reason, anchor }
  function upsert(el, info) {
    let en = byEl.get(el);
    if (!en) en = createEntry(el);
    else if (en.sig === info.sig) {
      if (!en.panel.host.isConnected) el.appendChild(en.panel.host);
      return en;
    }
    en.panel.setAnchor(info.anchor || null);
    en.token++; en.sig = info.sig; en.data = info.data || null; en.market = null; en.fx = null; en.retryAt = 0; en.fails = 0;
    en.running = false; en.force = false; en.peeked = false; en.state = { status: 'pending' };
    en.naming = info.naming && info.naming.ok ? info.naming : null;
    en.need = en.naming ? 'sales' : null;
    if (!info.data) setState(en, { status: 'bad', message: 'Card não identificado: ' + info.reason });
    else if (!info.naming.ok) setState(en, { status: 'bad', message: 'Item não suportado: ' + info.naming.reason });
    else setState(en, { status: blocked || 'pending' });
    return en;
  }

  function sweep() {
    for (const en of [...entries]) if (!en.el.isConnected) remove(en);
    summarize();
  }
  function remove(en) {
    en.token++; entries.delete(en); byEl.delete(en.el);
    if (io) io.unobserve(en.el);
    en.panel.host.remove();
    en.panel.dispose();
  }
  function drop(el) { const en = byEl.get(el); if (en) remove(en); }

  function stopAll() {
    for (const en of [...entries]) remove(en);
    if (io) { io.disconnect(); io = null; }
    clearTimeout(pumpTimer);
    summarize();
  }

  // Chave nova salva: libera a fila e refaz os cards que dependiam da chave.
  function unblock() {
    blocked = null;
    for (const en of entries) {
      en.retryAt = 0;
      if (en.state.status === 'no_key' || en.state.status === 'auth_error') { en.need = 'sales'; en.peeked = false; setState(en, { status: 'pending' }); }
    }
    peek().then(pump);
  }

  function refreshAll() {
    for (const en of entries) if (en.state.status === 'found' && en.market && en.fx) showMarket(en); else render(en);
    pump(); summarize();
  }
  // O verde vence e o câmbio muda com a aba aberta: refaz as contas sem consultar o CSFloat.
  async function recheck() {
    if (document.hidden) return;
    refreshAll();
    const fx = [...entries].some((en) => en.fx && en.data.currency === 'BRL') ? await FF.getFx() : null;
    if (!fx) return;
    for (const en of entries) if (en.fx && en.data && en.data.currency === 'BRL') en.fx = fx;
    refreshAll();
  }

  // ---- resumo da página ----
  let sumTimer = null, jump = 0;
  function summarize() {
    sumTimer ??= setTimeout(() => {
      sumTimer = null;
      if (!FF.settings.showSummary || !entries.size) { FF.ui.summary(null); return; }
      const order = { pos: 0, warn: 1, cand: 2 };
      const near = (en) => en.state.near && !FF.settings.onlyPositive;
      const found = [...entries].filter((en) => en.state.status === 'found');
      const top = found.filter((en) => en.state.verdict.tone in order || near(en))
        .sort((a, b) => ((order[a.state.verdict.tone] ?? 3) - (order[b.state.verdict.tone] ?? 3)) || (a.state.near && b.state.near ? a.state.gap - b.state.gap : b.state.money.profit - a.state.money.profit));
      const n = (t) => found.filter((en) => t.includes(en.state.verdict.tone)).length;
      FF.ui.summary({ total: entries.size, read: [...entries].filter((en) => !['pending', 'loading', 'paused', 'no_key', 'auth_error', 'error'].includes(en.state.status)).length, profit: n(['pos', 'warn']), cand: n(['cand']), near: found.filter(near).length,
        onGo: top.length ? () => { const en = top[jump++ % top.length]; en.el.scrollIntoView({ block: 'center', behavior: 'smooth' }); en.panel.flash(); } : null });
    }, 200);
  }

  document.addEventListener('visibilitychange', recheck);
  setInterval(recheck, 5 * 60e3);

  // Câmbio (R$ por US$) vindo do service worker; guardado 5 min na página, com um pedido só por vez.
  let fxCache = null, fxJob = null;
  FF.clearFx = () => { fxCache = null; };
  FF.getFx = function () {
    if (fxCache && Date.now() - fxCache.t < 300e3) return Promise.resolve(fxCache.v);
    return (fxJob ??= FF.send({ type: 'FF_FX' }).then((v) => {
      if (!v || !(v.rate > 0)) return null;
      fxCache = { t: Date.now(), v };
      return v;
    }, () => null).finally(() => { fxJob = null; }));
  };

  FF.send = async function (msg) {
    // Página restaurada pelo botão Voltar: a resposta pendente nunca chega, então pede de novo.
    let back;
    const restored = new Promise((r) => { back = (e) => { if (e.persisted) r(back); }; addEventListener('pageshow', back); });
    try {
      const v = await Promise.race([chrome.runtime.sendMessage(msg), restored]);
      return v === back ? FF.send(msg) : v || { status: 'error', message: 'Sem resposta da extensão' };
    } catch { return { status: 'error', message: 'Extensão recarregada — atualize a página.' }; } finally { removeEventListener('pageshow', back); }
  };

  FF.scheduler = { upsert, drop, sweep, stopAll, unblock, refreshAll, pump, peek, entryFor: (el) => byEl.get(el) };
})();
