// Selo estilo CSFloat sobreposto DENTRO do card (position:absolute), logo acima da etiqueta
// "-x% OFF". Não altera a altura do card (a grade da DashSkins tem altura fixa e cortaria o painel).
//   Verde = DashSkins mais barata que o CSFloat · Vermelho = CSFloat mais barato · Cinza/âmbar = neutro/aviso.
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
    .csf b { color: #f5a524; }
    .pill { background: rgba(10,10,16,.88); border: 1px solid rgba(255,255,255,.16); border-radius: 999px; padding: 3px 9px;
      font-size: 11px; font-weight: 600; display: flex; align-items: center; gap: 6px; white-space: nowrap; box-shadow: 0 2px 8px rgba(0,0,0,.4); }
    .pill.warn { border-color: #f59e0b; color: #fbbf24; } .pill.neu { opacity: .9; }
    .spin { width: 9px; height: 9px; border: 2px solid rgba(255,255,255,.35); border-top-color: #fff; border-radius: 50%;
      animation: s .8s linear infinite; flex: none; }
    @keyframes s { to { transform: rotate(360deg); } }
    button { all: unset; cursor: pointer; font-size: 12px; line-height: 1; padding: 1px 4px; border-radius: 4px; }
    button:hover { background: rgba(255,255,255,.2); }
    /* balão de detalhes (abre para a esquerda do selo) */
    .pop { display: none; position: absolute; right: 100%; bottom: 0; width: 231px; padding-right: 8px; box-sizing: border-box; z-index: 5; }
    .pin { background: rgba(12,12,20,.96); border: 1px solid rgba(255,255,255,.18); border-radius: 8px; padding: 8px 10px;
      box-shadow: 0 6px 18px rgba(0,0,0,.55); }
    .wrap:hover .pop { display: block; }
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
  const signedMoney = (n) => (n > 0 ? '+' : n < 0 ? '-' : '') + 'US$ ' + nf.format(Math.abs(n));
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
      case 'found':
        if (s.priceSuspect) return { tone: 'warn', text: 'Preço lido do card não bate com o desconto exibido. Confira manualmente.' };
        if (s.outlier) return { tone: 'warn', text: 'ROI atípico: confira se é o mesmo item (pattern/fase/float) antes de agir.' };
        if (s.roi > 0) return { tone: 'pos', text: 'Oportunidade encontrada.' };
        if (s.roi < 0) return { tone: 'neg', text: 'Sem oportunidade (CSFloat mais barato).' };
        return { tone: 'neu', text: 'Sem diferença de preço.' };
      default: return { short: '', tone: 'neu', text: '' };
    }
  }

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

    // Posiciona logo acima da etiqueta "-x% OFF" (ou, sem ela, acima do bloco de preço).
    function place() {
      if (!host.isConnected) return;
      const c = card.getBoundingClientRect();
      if (!c.height) return;
      let refTop;
      const disc = card.querySelector('[class*="bg-primary-3"]');
      if (disc) { const r = disc.getBoundingClientRect(); if (r.height) refTop = r.top; }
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
      const hasDash = Number.isFinite(s.dashPrice);
      const found = s.status === 'found';
      wrap.textContent = '';

      // ----- balão de detalhes (hover) -----
      const popOuter = h('div', 'pop');
      const pop = h('div', 'pin');
      popOuter.appendChild(pop);
      pop.appendChild(h('div', 'ptitle', 'CS2 FLIP FINDER'));
      const row = (k, v, cls) => { const r = h('div', 'row'); r.appendChild(h('span', 'k', k)); r.appendChild(h('span', 'v ' + (cls || ''), v)); pop.appendChild(r); };
      if (s.dashBrl != null) {
        row('DashSkins', brl(s.dashBrl));
        row('≈ em dólar', hasDash ? money(s.dashPrice) : '—', hasDash ? '' : 'dim');
        if (s.fx) row('Câmbio', 'R$ ' + s.fx.rate.toFixed(4).replace('.', ',') + (s.fx.markupPct ? ' (+' + s.fx.markupPct + '%)' : ''));
      } else {
        row('DashSkins', hasDash ? money(s.dashPrice) : '—', hasDash ? '' : 'dim');
      }
      row('CSFloat', found ? money(s.csfPrice) : '—', found ? 'csf2' : 'dim');
      row('Diferença', found ? signedMoney(s.diff) : '—', found ? (s.diff > 0 ? 'pos' : s.diff < 0 ? 'neg' : '') : 'dim');
      row('ROI bruto', found && s.roi !== null ? signedPct(s.roi) : '—', found ? (s.roi > 0 ? 'pos' : s.roi < 0 ? 'neg' : '') : 'dim');
      row('Float', Number.isFinite(s.float) ? String(Number(s.float.toFixed(5))) : 'não exibido', Number.isFinite(s.float) ? '' : 'dim');
      if (found && Number.isFinite(s.csfFloat)) row('Float CSFloat', s.csfFloat.toFixed(5));
      row('Tolerância', found ? (s.noFloat || s.tolerance == null ? 'sem float' : tol(s.tolerance)) : '—', found ? '' : 'dim');
      if (s.noFloat) pop.appendChild(h('div', 'pstatus warn', 'Card sem float: comparado ao MENOR preço do desgaste inteiro no CSFloat (pode ser float melhor ou pior).'));
      if (found && s.count) row('Anúncios na faixa', s.count + (s.capped ? '+' : ''));
      if (found && s.secondPrice) row('2º menor preço', money(s.secondPrice));
      if (s.pattern) pop.appendChild(h('div', 'pstatus warn', '⚠ Skin que varia por pattern/fase: o menor anúncio do CSFloat pode não ser do mesmo pattern.'));
      if (s.at && (found || s.status === 'none')) row('Consultado', ago(s.at));
      pop.appendChild(h('div', 'pstatus ' + d.tone, 'Status: ' + d.text));
      if (onRefresh && (found || s.status === 'none')) {
        const rb = h('button', 'refresh', '↻ Atualizar agora (gasta cota)');
        rb.addEventListener('click', (e) => { e.stopPropagation(); onRefresh(); });
        pop.appendChild(rb);
      }
      wrap.appendChild(popOuter);

      // ----- selo visível -----
      if (found) {
        const badge = h('div', 'badge ' + (d.tone === 'neu' ? '' : d.tone));
        if (d.tone === 'neu') badge.style.background = '#3f4350';
        badge.appendChild(h('div', 'b1', signedMoney(s.diff)));
        const warn = d.tone === 'warn' || s.pattern;
        badge.appendChild(h('div', 'b2', 'ROI ' + (s.roi === null ? '—' : signedPct(s.roi)) + (warn ? ' ⚠' : '')));
        wrap.appendChild(badge);
        const csf = h('div', 'csf');
        csf.appendChild(h('span', '', 'CSFloat'));
        csf.appendChild(h('b', '', money(s.csfPrice)));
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

    const api = { host, render, place };
    panels.add(api);
    api.dispose = () => panels.delete(api);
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
