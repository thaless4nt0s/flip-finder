// Selo estilo CSFloat sobreposto DENTRO do card (position:absolute), logo acima da etiqueta
// "-x% OFF". Não altera a altura do card (a grade da DashSkins tem altura fixa e cortaria o painel).
//   Verde = lucro líquido com boa liquidez · Âmbar = dá lucro, mas confira · Vermelho = prejuízo · Cinza = lucro pequeno demais.
// Detalhes completos (preços, float, tolerância, status) aparecem ao passar o mouse.
// Usa Shadow DOM fechado para não herdar nem vazar CSS da DashSkins.
(function () {
  'use strict';
  const FF = globalThis.__FF;

  const CSS = `
    :host { all: initial; }
    .wrap { position: relative; display: flex; flex-direction: column; align-items: flex-end; gap: 3px;
      font: 12px/1.3 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #fff; font-variant-numeric: tabular-nums; }
    .badge { min-width: 96px; box-sizing: border-box; border-radius: 6px; padding: 4px 9px; text-align: center; color: #fff;
      box-shadow: 0 2px 8px rgba(0,0,0,.45); }
    .badge.pos { background: #0f8a1f; outline: 1px solid #22c55e; }
    .badge.neg { background: #c11616; outline: 1px solid #ef4444; }
    .badge.warn { background: #8a5a06; outline: 1px solid #f59e0b; }
    .b1 { font-size: 14px; font-weight: 700; line-height: 1.15; }
    .b2 { font-size: 11px; font-weight: 600; opacity: .95; }
    .csf { background: rgba(10,10,16,.88); border: 1px solid rgba(255,255,255,.14); border-radius: 5px; padding: 2px 7px;
      font-size: 11px; display: flex; gap: 5px; align-items: center; white-space: nowrap; }
    .csf b.good { color: #4ade80; } .csf b.low { color: #fbbf24; }
    .phead { margin-top: 6px; padding-top: 5px; border-top: 1px solid rgba(255,255,255,.14); font-weight: 700; font-size: 11px; }
    .why { font-size: 11px; opacity: .85; margin-top: 2px; }
    .pill { background: rgba(10,10,16,.88); border: 1px solid rgba(255,255,255,.16); border-radius: 999px; padding: 3px 9px;
      font-size: 11px; font-weight: 600; display: flex; align-items: center; gap: 6px; white-space: nowrap; box-shadow: 0 2px 8px rgba(0,0,0,.4); }
    .pill.warn { border-color: #f59e0b; color: #fbbf24; } .pill.neu { opacity: .9; }
    .spin { width: 9px; height: 9px; border: 2px solid rgba(255,255,255,.35); border-top-color: #fff; border-radius: 50%;
      animation: s .8s linear infinite; flex: none; }
    @keyframes s { to { transform: rotate(360deg); } }
    button { all: unset; cursor: pointer; font-size: 12px; line-height: 1; padding: 1px 4px; border-radius: 4px; }
    button:hover { background: rgba(255,255,255,.2); }
    /* balão de detalhes: fica fora do card (o card corta o que passa da borda) */
    .pop { font: 12px/1.35 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #fff; font-variant-numeric: tabular-nums; width: 262px; }
    .pin { background: rgba(12,12,20,.96); border: 1px solid rgba(255,255,255,.18); border-radius: 8px; padding: 8px 10px;
      box-shadow: 0 6px 18px rgba(0,0,0,.55); }
    .refresh { all: unset; cursor: pointer; display: block; margin-top: 7px; text-align: center; font-size: 11px; font-weight: 600;
      padding: 4px 6px; border-radius: 5px; background: rgba(255,255,255,.1); }
    .refresh:hover { background: rgba(255,255,255,.22); }
    .ptitle { font-size: 9px; letter-spacing: .1em; font-weight: 700; opacity: .6; margin-bottom: 5px; }
    .row { display: flex; justify-content: space-between; gap: 10px; } .k { opacity: .6; } .v { font-weight: 700; }
    .v.pos { color: #4ade80; } .v.neg { color: #f87171; } .v.csf2 { color: #f5a524; } .v.dim { opacity: .5; font-weight: 400; }
    .pstatus { margin-top: 6px; font-size: 11px; font-weight: 600; opacity: .9; }
    .pstatus.pos { color: #4ade80; } .pstatus.neg { color: #f87171; } .pstatus.warn { color: #fbbf24; }
  `;

  const nf = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (n) => 'US$ ' + nf.format(n);
  const brl = (n) => 'R$ ' + nf.format(n);
  const signed = (fmt, n) => (n > 0 ? '+' : n < 0 ? '-' : '') + fmt(Math.abs(n));
  const days = (d) => (d === null ? 'sem vendas' : d < 1 ? 'menos de 1 dia' : '~' + Math.round(d) + (Math.round(d) === 1 ? ' dia' : ' dias'));
  const signedPct = (n) => (n > 0 ? '+' : n < 0 ? '-' : '') + nf.format(Math.abs(n)) + '%';
  const tol = (t) => '±' + t.toFixed(3).replace('.', ',');
  const ago = (ts) => { const m = Math.round((Date.now() - ts) / 60000); return m < 1 ? 'agora há pouco' : m < 60 ? 'há ' + m + ' min' : 'há ' + (Math.floor(m / 6) / 10).toFixed(1).replace('.', ',') + ' h'; };
  const clock = (ts) => new Date(ts).toLocaleTimeString('pt-BR');

  function h(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function describe(s) {
    switch (s.status) {
      case 'pending': return { short: 'Aguardando', tone: 'neu', text: s.visible ? 'Na fila para consulta…' : 'Aguardando o card ficar visível…' };
      case 'loading': return { short: 'Consultando', tone: 'neu', text: 'Consultando CSFloat…', spinner: true };
      case 'paused':
        return s.reason === 'budget'
          ? { short: 'Cota esgotada', tone: 'warn', text: 'Cota de requisições do CSFloat esgotada (proteção). Retoma às ' + clock(s.retryAt) + '.' }
          : { short: 'API pausada', tone: 'warn', text: 'API pausada (HTTP 429). Retoma às ' + clock(s.retryAt) + '.' };
      case 'no_key': return { short: 'Sem API Key', tone: 'warn', text: 'Configure a API Key (ícone da extensão).' };
      case 'auth_error': return { short: 'Chave inválida', tone: 'warn', text: 'API Key recusada pelo CSFloat. Verifique a chave.' };
      case 'none': return { short: 'Sem anúncios', tone: 'neu', text: s.noFloat ? 'Sem anúncios deste item no CSFloat.' : 'Sem anúncios compatíveis até ' + tol(s.maxTol) + '.' };
      case 'error': return { short: 'Erro', tone: 'warn', text: 'Erro: ' + (s.message || 'falha na consulta'), retry: true };
      case 'bad': return { short: 'Não lido', tone: 'neu', text: s.message || 'Card não identificado.' };
      case 'phase_unknown': return { short: 'Fase não identificada', tone: 'warn', text: 'Não deu para saber a fase deste Doppler pelo card. Confira na página do item: o preço muda muito entre fases.' };
      case 'found': return { tone: s.verdict.tone, text: s.verdict.text };
      default: return { short: '', tone: 'neu', text: '' };
    }
  }

  // Um único balão para a página, preso ao body e posicionado ao lado do selo.
  let popHost = null, popRoot = null, popOwner = null, popTimer = null;
  function openPop(owner, badgeRect, content) {
    clearTimeout(popTimer);
    if (!popHost) {
      popHost = document.createElement('div');
      popHost.setAttribute('data-ff-host', '');
      popHost.style.cssText = 'position:fixed;z-index:2147482000;';
      popHost.addEventListener('mouseenter', () => clearTimeout(popTimer));
      popHost.addEventListener('mouseleave', closePopSoon);
      popRoot = popHost.attachShadow({ mode: 'closed' });
    }
    if (!popHost.isConnected) document.body.appendChild(popHost);
    const st = document.createElement('style'); st.textContent = CSS;
    popRoot.replaceChildren(st, content);
    popOwner = owner;
    const p = popHost.getBoundingClientRect(), gap = 6;
    const left = badgeRect.left - p.width - gap >= 4 ? badgeRect.left - p.width - gap : Math.min(badgeRect.right + gap, innerWidth - p.width - 4);
    popHost.style.left = Math.max(4, left) + 'px';
    popHost.style.top = Math.max(4, Math.min(badgeRect.top - 40, innerHeight - p.height - 4)) + 'px';
  }
  function closePop() { clearTimeout(popTimer); if (popHost) popHost.remove(); popOwner = null; }
  function closePopSoon() { clearTimeout(popTimer); popTimer = setTimeout(closePop, 180); }
  addEventListener('scroll', () => { if (popOwner) closePop(); }, { passive: true, capture: true });

  const panels = new Set();
  let rz = null;
  addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => panels.forEach((p) => p.place()), 150); });

  function createPanel({ onRetry, onRefresh, card }) {
    const host = document.createElement('div');
    host.setAttribute('data-ff-host', '');
    host.style.cssText = 'position:absolute;right:14px;bottom:132px;z-index:70;display:block;width:max-content;max-width:62%;margin:0;padding:0;';
    // Cliques no selo não devem abrir o item nem acionar o card.
    host.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); });
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = CSS;
    root.appendChild(style);
    const wrap = h('div', 'wrap');
    root.appendChild(wrap);
    let popContent = null, anchor = null;
    const self = {};
    wrap.addEventListener('mouseenter', () => { if (popContent) openPop(self, wrap.getBoundingClientRect(), popContent); });
    wrap.addEventListener('mouseleave', closePopSoon);

    // Posiciona logo acima da etiqueta "-x% OFF" (ou, sem ela, acima do bloco de preço).
    function place() {
      if (!host.isConnected) return;
      const c = card.getBoundingClientRect();
      if (!c.height) return;
      let refTop;
      if (anchor && anchor.isConnected) { const r = anchor.getBoundingClientRect(); if (r.height) refTop = r.top; }
      const disc = card.querySelector('[class*="bg-primary-3"]');
      if (disc && refTop === undefined) { const r = disc.getBoundingClientRect(); if (r.height) refTop = r.top; }
      if (refTop === undefined) {
        const bar = card.querySelector('[class*="floatBar_wear-progress"]');
        if (bar) { const r = bar.getBoundingClientRect(); if (r.height) refTop = r.top - 52; }
      }
      const bottom = refTop !== undefined ? c.bottom - refTop + 6 : 132;
      host.style.bottom = Math.max(60, Math.round(bottom)) + 'px';
    }

    function render(s) {
      host.style.display = s.hidden ? 'none' : 'block';
      const d = describe(s);
      const found = s.status === 'found', m = s.m, mo = s.money;
      const cur = s.currency === 'BRL' ? brl : money;
      wrap.textContent = '';

      // ----- balão de detalhes (hover) -----
      const popOuter = h('div', 'pop');
      const pop = h('div', 'pin');
      popOuter.appendChild(pop);
      pop.appendChild(h('div', 'ptitle', 'CS2 FLIP FINDER'));
      const row = (k, v, cls) => { const r = h('div', 'row'); r.appendChild(h('span', 'k', k)); r.appendChild(h('span', 'v ' + (cls || ''), v)); pop.appendChild(r); };
      const head = (t) => pop.appendChild(h('div', 'phead', t));
      const n = s.naming;
      if (n && n.needsPhase) row('Fase', s.phase || n.phase || '—', '');
      if (!(n && n.vanilla)) row('Float', Number.isFinite(s.float) ? s.float.toFixed(5) : 'não exibido', Number.isFinite(s.float) ? '' : 'dim');
      if (n && n.seedCritical && s.seed !== null) row('Padrão (seed)', String(s.seed));
      row('Você paga', Number.isFinite(s.price) ? cur(found ? mo.cost : s.price) : '—');
      if (found) {
        const L = m.liq;
        head('Venda no CSFloat');
        row('Menor anúncio', money(m.lowestCents / 100));
        row('Mediana das vendas', m.medianCents ? money(m.medianCents / 100) : 'sem base', m.medianCents ? '' : 'dim');
        row('Vender por', money(m.targetCents / 100), 'csf2');
        row('Você recebe', cur(mo.net));
        row('Lucro líquido', signed(cur, mo.profit), mo.profit > 0 ? 'pos' : 'neg');
        row('ROI líquido', mo.roi === null ? '—' : signedPct(mo.roi), mo.profit > 0 ? 'pos' : 'neg');
        row('Empata vendendo a', money(mo.breakevenUsd));
        if (s.currency === 'BRL') row('Câmbio', 'R$ ' + s.fx.rate.toFixed(4).replace('.', ','));
        head('Liquidez: ' + Math.round(L.score) + ' de 100' + (L.partial ? ' (parcial)' : ''));
        if (!L.partial) {
          row('Vendas por dia', nf.format(L.perDay));
          row('Tempo até vender', days(L.estDays));
        }
        row('Anúncios ativos', L.active + (m.capped ? '+' : ''));
        if (L.dispersionPct !== null) row('Variação de preço', nf.format(L.dispersionPct) + '%');
        if (m.tolerance !== null) row('Faixa de float', tol(m.tolerance));
        if (s.lockDays !== undefined) {
          head('Dinheiro parado');
          row('Trava de troca', s.lockDays ? s.lockDays + (s.lockDays === 1 ? ' dia' : ' dias') : 'liberado');
          if (L.estDays !== null) row('Até receber', '~' + Math.round(s.lockDays + L.estDays + 8) + ' dias');
        }
      }
      if (s.at && (found || s.status === 'none')) row('Consultado', ago(s.at));
      pop.appendChild(h('div', 'pstatus ' + d.tone, d.text));
      if (found) for (const r of s.verdict.reasons) pop.appendChild(h('div', 'why', '• ' + r));
      if (onRefresh && (found || s.status === 'none')) {
        const rb = h('button', 'refresh', '↻ Atualizar agora (gasta cota)');
        rb.addEventListener('click', (e) => { e.stopPropagation(); onRefresh(); });
        pop.appendChild(rb);
      }
      popContent = popOuter;
      if (popOwner === self) openPop(self, wrap.getBoundingClientRect(), popContent);

      // ----- selo visível -----
      if (found) {
        const badge = h('div', 'badge ' + (d.tone === 'neu' ? '' : d.tone));
        if (d.tone === 'neu') badge.style.background = '#3f4350';
        badge.appendChild(h('div', 'b1', signed(cur, mo.profit)));
        badge.appendChild(h('div', 'b2', 'ROI ' + (mo.roi === null ? '—' : signedPct(mo.roi)) + (d.tone === 'warn' ? ' ⚠' : '')));
        wrap.appendChild(badge);
        const csf = h('div', 'csf');
        csf.appendChild(h('span', '', 'Liq.'));
        csf.appendChild(h('b', m.liq.score >= FF.settings.minLiquidity ? 'good' : 'low', Math.round(m.liq.score) + (m.liq.partial ? '*' : '')));
        if (m.liq.estDays !== null) csf.appendChild(h('span', '', '· ' + days(m.liq.estDays)));
        wrap.appendChild(csf);
      } else {
        const pill = h('div', 'pill ' + d.tone);
        if (d.spinner) pill.appendChild(h('span', 'spin'));
        pill.appendChild(h('span', '', d.short));
        if (d.retry) {
          const b = h('button', '', '↻');
          b.title = 'Tentar novamente';
          b.addEventListener('click', (e) => { e.stopPropagation(); onRetry(); });
          pill.appendChild(b);
        }
        wrap.appendChild(pill);
      }
      place();
    }

    const api = { host, render, place, setAnchor: (a) => { anchor = a; } };
    panels.add(api);
    api.dispose = () => { panels.delete(api); if (popOwner === self) closePop(); };
    return api;
  }

  // Aviso discreto (canto inferior esquerdo) quando a leitura dos cards falha. notice(null) remove.
  let noticeEl = null, noticeDismissed = null;
  function notice(text) {
    if (!text) { if (noticeEl) { noticeEl.remove(); noticeEl = null; } return; }
    if (noticeDismissed === text) return;
    if (!noticeEl) {
      noticeEl = document.createElement('div');
      noticeEl.setAttribute('data-ff-host', '');
      noticeEl.style.cssText = 'position:fixed;left:14px;bottom:14px;z-index:2147483000;max-width:340px;';
      const root = noticeEl.attachShadow({ mode: 'closed' });
      const st = document.createElement('style');
      st.textContent = '.n{font:12px/1.4 system-ui,sans-serif;color:#fff;background:rgba(20,20,28,.96);border:1px solid #f59e0b;border-radius:8px;padding:9px 28px 9px 11px;position:relative;box-shadow:0 6px 18px rgba(0,0,0,.5)}.t{font-size:9px;letter-spacing:.1em;font-weight:700;opacity:.65;margin-bottom:3px}button{all:unset;cursor:pointer;position:absolute;top:6px;right:8px;opacity:.7}';
      root.appendChild(st);
      const box = document.createElement('div'); box.className = 'n';
      const t = document.createElement('div'); t.className = 't'; t.textContent = 'CS2 FLIP FINDER';
      const msg = document.createElement('div'); msg.className = 'm';
      const x = document.createElement('button'); x.textContent = '×'; x.title = 'Dispensar';
      x.addEventListener('click', () => { noticeDismissed = noticeEl && noticeEl._text; notice(null); });
      box.append(t, msg, x); root.appendChild(box);
      noticeEl._msg = msg;
      document.body.appendChild(noticeEl);
    }
    noticeEl._text = text;
    noticeEl._msg.textContent = text;
  }

  FF.ui = { createPanel, notice };
})();
