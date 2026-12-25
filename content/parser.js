// Captura dos cards da DashSkins.
//
// NOTA: a estrutura HTML real da DashSkins não pôde ser inspecionada durante o desenvolvimento
// (site renderizado por JavaScript). Por isso a captura é ESTRUTURAL, não por texto corrido:
//   1. localiza "folhas de texto" (nós de texto) em ordem de documento;
//   2. identifica o campo pelo seu papel/posição (exterior isolado, linha "Tipo | Arma",
//      nome imediatamente antes, preço atual = 1º valor monetário depois dos blocos de adesivos,
//      float = valor 0.xxx isolado depois do preço);
//   3. sobe a partir do float até o MENOR ancestral que contém um card completo e único.
// Se a heurística falhar no site real, use "Seletor CSS dos cards" nas configurações.
(function () {
  'use strict';
  const FF = globalThis.__FF;

  const EXT_RE = /^(FN|MW|FT|WW|BS)$/i;
  const FLOAT_RE = /^[01]\.\d{2,}$/;
  const MONEY_RE = /^(?:US|R)?\s*\$\s*\d[\d.,]*$/i;   // US$ 1.00 · $1.00 · R$ 1.234,56
  const SLOT_RE = /^slot\s*\d+$/i;
  const ATTACH_RE = /^(sticker|patch|charm|graffiti)\s*\|/i;
  const SCRATCH_RE = /^(n[ãa]o raspado|raspado\b.*|not scratched|scratched\b.*)$/i;
  const CATEGORY_RE = /^(.+?)\s*\|\s*(.+)$/;
  const BADGE_RE = /^(stat\s*trak™?|souvenir|★|new|novo|hot)$/i;
  // StatTrak™/Souvenir: folha que COMEÇA com o termo (fora dos blocos de adesivos/charms).
  const ST_RE = /^(★\s*)?stat\s*trak™?(\s|$)/i;
  const SV_RE = /^souvenir(\s|$)/i;

  function parseMoney(s) {
    const brl = /R\$/i.test(s);
    let t = s.replace(/US|R|\$|\s/gi, '');
    const lastC = t.lastIndexOf(','), lastD = t.lastIndexOf('.');
    if (lastC > -1 && lastD > -1) {
      t = lastC > lastD ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
    } else if (lastC > -1) {
      t = /,\d{1,2}$/.test(t) ? t.replace(',', '.') : t.replace(/,/g, '');
    } else if (brl && /^\d{1,3}(\.\d{3})+$/.test(t)) {
      t = t.replace(/\./g, ''); // "1.234" em R$ = mil duzentos e trinta e quatro
    }
    const n = Number(t);
    return Number.isFinite(n) ? n : NaN;
  }

  function leafTexts(root) {
    const out = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p || !n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const tag = p.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return NodeFilter.FILTER_REJECT;
        if (p.closest('[data-ff-host]')) return NodeFilter.FILTER_REJECT;
        // Texto escondido (ex.: tooltips/preços de sticker em elementos display:none) não é do card visível.
        if (typeof p.checkVisibility === 'function' && !p.checkVisibility()) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    out.nodes = []; // elemento pai de cada folha (alinhado com `out`)
    let prefix = '', n;
    while ((n = walker.nextNode())) {
      let t = n.nodeValue.replace(/\s+/g, ' ').trim();
      if (t === '$' || /^(US|R)\$$/i.test(t)) { prefix = t; continue; } // "$" e valor em nós separados
      if (prefix) { t = prefix + t; prefix = ''; }
      out.push(t);
      out.nodes.push(n.parentElement);
    }
    return out;
  }

  const fail = (reason) => ({ ok: false, reason });

  function parseLeaves(L) {
    const extIdx = [];
    L.forEach((s, i) => { if (EXT_RE.test(s)) extIdx.push(i); });
    if (extIdx.length === 0) return fail('exterior (FN/MW/FT/WW/BS) não encontrado');
    if (extIdx.length > 1) return fail('mais de um card no mesmo elemento');
    const iExt = extIdx[0];

    // Categoria e tipo: última linha "Algo | Algo" ANTES do exterior (adesivos vêm depois dele).
    let iCat = -1;
    for (let i = iExt - 1; i >= 0; i--) {
      if (CATEGORY_RE.test(L[i]) && !ATTACH_RE.test(L[i])) { iCat = i; break; }
    }
    if (iCat < 0) return fail('categoria/tipo ("Rifles | M4A1-S") não encontrado');
    const [, group, item] = L[iCat].match(CATEGORY_RE);

    // Nome: folha imediatamente anterior à categoria (ignorando selos como StatTrak™).
    let iName = iCat - 1;
    while (iName >= 0 && BADGE_RE.test(L[iName])) iName--;
    if (iName < 0) return fail('nome da skin não encontrado');

    const flagLeaves = L.filter((x) => !ATTACH_RE.test(x));
    const statTrak = flagLeaves.some((x) => ST_RE.test(x));
    const souvenir = flagLeaves.some((x) => SV_RE.test(x));
    const name = L[iName].replace(/^★\s*/, '').replace(/stat\s*trak™?\s*/i, '').replace(/souvenir\s*/i, '').trim();
    if (!name) return fail('nome da skin vazio');

    // Preço atual.
    // 1) Âncora do DOM: é o valor monetário imediatamente ANTES do preço de referência do Steam
    //    (o riscado, "line-through"). Assim qualquer valor de sticker/charm no card é ignorado.
    const nodeOf = (i) => (L.nodes && L.nodes[i]) || null;
    const isExtra = (i) => { const e = nodeOf(i); return !!(e && e.closest('[class*="sticker_"],[class*="charm"],[class*="keychain"]')); };
    let iPrice = -1, iOld = -1;
    for (let i = iExt + 1; i < L.length; i++) {
      const e = nodeOf(i);
      if (MONEY_RE.test(L[i]) && e && e.closest('.line-through')) { iOld = i; break; }
    }
    if (iOld > iExt) {
      for (let i = iOld - 1; i > iExt; i--) if (MONEY_RE.test(L[i]) && !isExtra(i)) { iPrice = i; break; }
    }
    // 2) Fallback: 1º valor monetário após o exterior, pulando blocos "Slot / Sticker | … / $ / Não raspado".
    if (iPrice < 0) {
      let p = iExt + 1;
      while (p < L.length) {
        const s2 = L[p];
        if (SLOT_RE.test(s2)) { p++; continue; }
        if (ATTACH_RE.test(s2)) {
          p++;
          if (p < L.length && MONEY_RE.test(L[p])) p++;
          if (p < L.length && SCRATCH_RE.test(L[p])) p++;
          continue;
        }
        if (MONEY_RE.test(s2) && !isExtra(p)) { iPrice = p; break; }
        p++;
      }
    }
    if (iPrice < 0) return fail('preço atual não encontrado');
    let price = parseMoney(L[iPrice]);
    if (!(price > 0)) return fail('preço atual inválido');

    // Validação (NÃO entra nos cálculos): preço ≈ referência Steam × (1 − desconto%). Se não bater,
    // procura outro valor do card que bata; se nada bater, marca como suspeito.
    let priceCheck = 'unverified';
    const dm = L.map((x) => x.match(/^-?\s*(\d+(?:[.,]\d+)?)\s*%\s*OFF$/i)).find(Boolean);
    if (iOld > iExt && dm) {
      const oldP = parseMoney(L[iOld]);
      const exp = oldP * (1 - Number(dm[1].replace(',', '.')) / 100);
      if (exp > 0) {
        const near = (v) => Math.abs(v - exp) / exp <= 0.06;
        if (near(price)) priceCheck = 'ok';
        else {
          let alt = -1;
          for (let i = iExt + 1; i < L.length; i++) if (i !== iOld && MONEY_RE.test(L[i]) && near(parseMoney(L[i]))) { alt = i; break; }
          if (alt >= 0) { price = parseMoney(L[alt]); priceCheck = 'ok'; } else priceCheck = 'suspect';
        }
      }
    }

    // Float: último valor 0.xxx isolado depois do preço (preço anterior/desconto são ignorados).
    let fl = NaN;
    for (let i = L.length - 1; i > iPrice; i--) if (FLOAT_RE.test(L[i])) { fl = Number(L[i]); break; }
    if (!Number.isFinite(fl)) return fail('float não encontrado');

    return {
      ok: true,
      data: {
        name, group: group.trim(), item: item.trim(),
        exterior: L[iExt].toUpperCase(), price, float: fl, statTrak, souvenir, priceCheck,
        currency: /^R\$/i.test(L[iPrice]) ? 'BRL' : 'USD'
      }
    };
  }

  function signature(d) {
    return [d.mhn, d.lockDays, d.name, d.group, d.item, d.exterior, d.price, d.currency, d.float, d.statTrak, d.souvenir, d.phaseText, d.icon && d.icon.slice(-48), d.inspect && d.inspect.paintIndex].join('|');
  }

  // ===== DashSkins .com.br (preços em R$) =====
  // O DOM desse site não pôde ser inspecionado (listagem carregada no navegador). Heurística tolerante:
  // título "Arma | Skin [(Desgaste)]", desgaste em abreviação ou nome inglês, float OPCIONAL, preço em R$.
  // Os nomes precisam estar em INGLÊS (troque o idioma do site); em português avisa em vez de adivinhar.
  const TITLE_RE = /^(★\s*)?(stat\s*trak™?\s+)?(souvenir\s+)?(.+?)\s+\|\s+(.+?)(?:\s*\(([^)]+)\))?$/i;
  const EXT_EN = { 'factory new': 'FN', 'minimal wear': 'MW', 'field-tested': 'FT', 'well-worn': 'WW', 'battle-scarred': 'BS' };
  const EXT_PT = { 'nova de fábrica': 'FN', 'pouco usada': 'MW', 'testada em campo': 'FT', 'bem desgastada': 'WW', 'veterana de guerra': 'BS' };
  // Nome do Steam às vezes traz o marcador depois da arma: "Falchion Knife (★)" / "(★ StatTrak™)".
  const STAR_TAG_RE = /\s*\(★([^)]*)\)/;
  const KNIFE_RE = /knife|karambit|bayonet|daggers|navaja|stiletto|bowie|huntsman|falchion|kukri|talon|ursus|skeleton|nomad|paracord|survival/i;
  const GLOVE_RE = /gloves|wraps/i;
  const STRUCK = '.line-through,s,del,strike,[style*="line-through"]';

  function exteriorOf(L, titleExt) {
    const one = (x) => {
      const n = x.trim().toLowerCase();
      if (EXT_RE.test(x.trim())) return { code: x.trim().toUpperCase() };
      if (EXT_EN[n]) return { code: EXT_EN[n] };
      if (EXT_PT[n]) return { code: EXT_PT[n], pt: true };
      return null;
    };
    if (titleExt) { const r = one(titleExt); if (r) return r; }
    for (const x of L) { const r = one(x); if (r) return r; }
    return null;
  }

  function parseTitleBased(L, exact) {
    const nodeOf = (i) => (L.nodes && L.nodes[i]) || null;
    const isExtra = (i) => { const e = nodeOf(i); return !!(e && e.closest('[class*="sticker"],[class*="charm"],[class*="keychain"]')); };
    const struck = (i) => { const e = nodeOf(i); return !!(e && e.closest(STRUCK)); };

    const ti = [];
    L.forEach((x, i) => { if (TITLE_RE.test(x) && !ATTACH_RE.test(x)) ti.push(i); });
    if (ti.length === 0) return fail('título "Arma | Skin" não encontrado');
    if (ti.length > 1) return fail('mais de um título "Arma | Skin" no mesmo elemento');
    const iT = ti[0];
    const m = L[iT].match(TITLE_RE);
    const tag = m[4].match(STAR_TAG_RE);
    const item = m[4].replace(STAR_TAG_RE, '').trim(), name = m[5].trim();

    const ext = exteriorOf(L, m[6]);
    if (!ext && !exact) return fail('desgaste (exterior) não encontrado');
    if (ext && ext.pt && !exact) return fail('site em português: troque o idioma para English (Idioma e moeda) — os nomes precisam estar em inglês');

    const flagLeaves = L.filter((x) => !ATTACH_RE.test(x));
    const statTrak = !!m[2] || !!(tag && /stat\s*trak/i.test(tag[1])) || flagLeaves.some((x) => ST_RE.test(x));
    const souvenir = !!m[3] || flagLeaves.some((x) => SV_RE.test(x));
    const group = GLOVE_RE.test(item) ? 'Gloves' : (m[1] || tag || KNIFE_RE.test(item)) ? 'Knives' : 'Weapon';

    // Preço atual = 1º valor monetário não riscado e fora de sticker/charm, depois do título.
    const money = [];
    L.forEach((x, i) => { if (MONEY_RE.test(x)) money.push(i); });
    const usable = money.filter((i) => !isExtra(i) && !struck(i));
    const after = usable.filter((i) => i > iT);
    const iPrice = (after.length ? after : usable)[0];
    if (iPrice === undefined) return fail('preço atual não encontrado');
    let price = parseMoney(L[iPrice]);
    if (!(price > 0)) return fail('preço atual inválido');

    // Validação contra "preço riscado × (1 − desconto%)" (só checagem; não entra nos cálculos).
    let priceCheck = 'unverified';
    const iOld = money.find((i) => struck(i) && !isExtra(i));
    const dm = L.map((x) => x.match(/^-?\s*(\d+(?:[.,]\d+)?)\s*%\s*OFF$/i)).find(Boolean);
    if (iOld !== undefined && dm) {
      const exp = parseMoney(L[iOld]) * (1 - Number(dm[1].replace(',', '.')) / 100);
      if (exp > 0) {
        const near = (v) => Math.abs(v - exp) / exp <= 0.06;
        if (near(price)) priceCheck = 'ok';
        else {
          const alt = usable.find((i) => near(parseMoney(L[i])));
          if (alt !== undefined) { price = parseMoney(L[alt]); priceCheck = 'ok'; } else priceCheck = 'suspect';
        }
      }
    }

    // Float: opcional neste site.
    let fl = NaN;
    for (const x of L) {
      if (FLOAT_RE.test(x)) { fl = Number(x); break; }
      const fm = x.match(/float\D{0,3}([01]\.\d{2,})/i);
      if (fm) { fl = Number(fm[1]); break; }
    }

    return {
      ok: true,
      data: {
        name, group, item, exterior: ext ? ext.code : null, price, float: fl, statTrak, souvenir, priceCheck,
        currency: /^R\$/i.test(L[iPrice]) ? 'BRL' : 'USD'
      }
    };
  }

  // Card real do .com.br (conferido em 25/12/2026). O bloco do card contém:
  //   a[href*="/item/"]  -> categoria, trava de troca, nome traduzido, desgaste, fase ("P2"), preço, desconto e float
  //   a[href*="steamcommunity.com/market/listings/730/"] -> nome exato em INGLÊS + "Preço sugerido"
  // Por isso funciona com o site em português ou em inglês.
  const STEAM_LINK = 'a[href*="steamcommunity.com/market/listings/730/"]';
  const PHASE_BADGE = { p1: 'phase 1', p2: 'phase 2', p3: 'phase 3', p4: 'phase 4', ruby: 'ruby', rubi: 'ruby', sapphire: 'sapphire', safira: 'sapphire',
    emerald: 'emerald', esmeralda: 'emerald', 'black pearl': 'black pearl', bp: 'black pearl', 'pérola negra': 'black pearl' };

  function parseSteamCard(link) {
    let el = link.parentElement;
    for (let k = 0; el && k < 4 && !el.querySelector('a[href*="/item/"]'); k++) el = el.parentElement;
    if (!el || !el.querySelector('a[href*="/item/"]')) return { el: link, result: fail('link do item não encontrado') };
    if (el.querySelectorAll(STEAM_LINK).length > 1) return { el, result: fail('mais de um card no mesmo elemento') };
    let mhn = link.getAttribute('href').split('/listings/730/')[1].split(/[?#]/)[0];
    try { mhn = decodeURIComponent(mhn); } catch { /* já veio sem codificação */ }
    mhn = mhn.trim();

    const L = leafTexts(el), node = (i) => L.nodes[i];
    const iPrice = L.findIndex((x, i) => MONEY_RE.test(x) && node(i).closest('a[href*="/item/"]') && !node(i).closest(STRUCK) &&
      !node(i).closest('[class*="sticker"],[class*="charm"],[class*="keychain"]'));
    if (iPrice < 0) return { el, result: fail('preço atual não encontrado') };
    const price = parseMoney(L[iPrice]);
    if (!(price > 0)) return { el, result: fail('preço atual inválido') };

    // Checagem (não entra na conta): preço ≈ preço sugerido × (1 − desconto).
    let priceCheck = 'unverified';
    const off = L.map((x) => x.match(/^-?\s*(\d+(?:[.,]\d+)?)\s*%\s*OFF$/i)).find(Boolean);
    const ref = link.textContent.match(/(?:US|R)?\s*\$\s*\d[\d.,]*/i);
    if (off && ref) {
      const exp = parseMoney(ref[0]) * (1 - Number(off[1].replace(',', '.')) / 100);
      priceCheck = exp > 0 && Math.abs(price - exp) / exp <= 0.06 ? 'ok' : 'suspect';
    }
    const flText = L.find((x) => FLOAT_RE.test(x));
    const phase = L.map((x) => PHASE_BADGE[x.toLowerCase()]).find(Boolean) || null;
    const lock = L.map((x) => (/libera|unlock|releas|available in|tradable in/i.test(x) ? x.match(/(\d+)\s*(d|h)/i) : null)).find(Boolean);
    const id = FF.identity.fromElement(el);
    const data = { mhn, name: mhn, group: '', item: '', exterior: null, price, float: flText ? Number(flText) : NaN, statTrak: /StatTrak/.test(mhn),
      souvenir: /^Souvenir /.test(mhn), priceCheck, currency: /^R\$/i.test(L[iPrice]) ? 'BRL' : 'USD', phaseText: phase, inspect: id.inspect, icon: id.icon,
      lockDays: lock ? (/h/i.test(lock[2]) ? 1 : Number(lock[1])) : 0,
      canOffer: !!el.querySelector('button[id$="-make-offer"],button[aria-label="Fazer proposta"]') };
    if (id.inspect && id.inspect.float !== null) data.float = id.inspect.float;
    return { el, anchor: node(iPrice), result: { ok: true, data } };
  }

  function discoverBR(root) {
    const cards = [], seen = new Set(), reasons = {};
    FF.parser.lastReasons = reasons;
    for (const link of root.querySelectorAll(STEAM_LINK)) {
      const c = parseSteamCard(link);
      if (c.result.ok) { if (!seen.has(c.el)) { seen.add(c.el); cards.push(c); } }
      else reasons[c.result.reason] = (reasons[c.result.reason] || 0) + 1;
    }
    if (cards.length) return cards;
    // Se o site mudar: heurística antiga, pelo texto do card (precisa do site em inglês).
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const t = n.nodeValue.trim();
      if (!/(R\$|\$)\s*\d/.test(t) && !/^\d{1,3}(\.\d{3})*,\d{2}$/.test(t)) continue;
      const p = n.parentElement;
      if (!p || p.closest('[data-ff-host]') || p.closest(STRUCK)) continue;
      if (cards.some((c) => c.el.contains(p))) continue;
      let el = p;
      for (let depth = 0; el && depth < 10; depth++, el = el.parentElement) {
        let r = parseElement(el);
        if (r.ok) {
          // O menor bloco com título+preço pode deixar de fora a imagem, o float e o botão de inspecionar:
          // sobe enquanto o pai ainda contiver um único card (e tiver largura de card).
          for (let up = el.parentElement, k = 0; up && up !== document.body && k < 6; up = up.parentElement, k++) {
            if (up.getBoundingClientRect().width > 640) break;
            const ru = parseElement(up);
            if (!ru.ok || ru.data.name !== r.data.name || ru.data.price !== r.data.price) break;
            el = up; r = ru;
          }
          if (!seen.has(el)) { seen.add(el); cards.push({ el, result: r }); }
          break;
        }
        if (!/mais de um/.test(r.reason)) reasons[r.reason] = (reasons[r.reason] || 0) + 1;
        if (el === document.body) break;
      }
    }
    return cards;
  }


  // Refinos específicos do DOM da DashSkins (Next.js + CSS modules "itemCard_*"):
  //  - o container da barra de float traz o float COMPLETO em data-tooltip-content
  //    (ex.: "0.27786481380462646"), enquanto o texto do card mostra só 3 casas;
  //  - selos StatTrak™/Souvenir em tooltips/title (fora dos blocos de stickers).
  function enrich(el, data) {
    for (const n of el.querySelectorAll('[data-tooltip-content]')) {
      const v = n.getAttribute('data-tooltip-content') || '';
      if (/^[01]\.\d{4,}$/.test(v)) {
        const f = Number(v);
        if (!Number.isFinite(data.float) || Math.abs(f - data.float) < 0.0015) data.float = f; // confere com o valor exibido
        break;
      }
    }
    for (const n of el.querySelectorAll('[data-tooltip-content],[title]')) {
      if (n.closest('[class*="sticker_"]')) continue;
      const v = (n.getAttribute('data-tooltip-content') || n.getAttribute('title') || '').trim();
      if (ST_RE.test(v)) data.statTrak = true;
      if (SV_RE.test(v)) data.souvenir = true;
    }
  }

  function parseElement(el) {
    const L = leafTexts(el);
    const id = FF.identity.fromElement(el);
    let r = parseLeaves(L);
    if (!r.ok && FF.site === 'br') r = parseTitleBased(L, !!(id.inspect && FF.KNIVES[id.inspect.defIndex]));
    if (r.ok) {
      enrich(el, r.data);
      r.data.inspect = id.inspect; r.data.icon = id.icon;
      if (id.inspect && id.inspect.float !== null) r.data.float = id.inspect.float; // float exato
      const ph = L.find((x) => x.length <= 24 && FF.identity.PHASE_RE.test(x));
      r.data.phaseText = ph ? FF.identity.splitPhase('doppler ' + ph).phase : null;
    }
    return r;
  }

  // Descoberta automática: parte de cada float e sobe até o menor ancestral com um card válido.
  function discover(root) {
    root = root || document.body;
    if (FF.site === 'br') return discoverBR(root);
    const cards = [], seen = new Set();

    // 1) Caminho específico: cada card é o ancestral "itemCard_*" de um link /item/...
    for (const a of root.querySelectorAll('a[href^="/item/"]')) {
      const el = a.closest('[class*="itemCard_"]');
      if (!el || seen.has(el)) continue;
      const r = parseElement(el);
      if (r.ok) { seen.add(el); cards.push({ el, result: r }); }
    }
    if (cards.length) return cards;

    // 2) Fallback estrutural (se a DashSkins mudar as classes): parte de cada float e sobe.
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (!FLOAT_RE.test(n.nodeValue.trim())) continue;
      const start = n.parentElement;
      if (!start || start.closest('[data-ff-host]')) continue;
      let el = start;
      for (let depth = 0; el && depth < 10; depth++, el = el.parentElement) {
        const r = parseElement(el);
        if (r.ok) { if (!seen.has(el)) { seen.add(el); cards.push({ el, result: r }); } break; }
        if (el === document.body) break;
      }
    }
    return cards;
  }

  FF.parser = { discover, parseElement, signature, parseMoney };
})();
