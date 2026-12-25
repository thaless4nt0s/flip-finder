// Monta o Market Hash Name do Steam/CSFloat e a fase/padrão do item.
//   Faca         : "★ [StatTrak™ ]Butterfly Knife | Case Hardened (Field-Tested)"
//   Faca Vanilla : "★ [StatTrak™ ]Karambit"
//   Luvas        : "★ Hand Wraps | Cobalt Skulls (Field-Tested)"
//   Arma comum   : "[StatTrak™ |Souvenir ]AK-47 | Redline (Field-Tested)"
// category do CSFloat: 1 = normal, 2 = StatTrak, 3 = Souvenir.
(function () {
  'use strict';
  const FF = globalThis.__FF;
  const KNIVES = new Set(['knives', 'knife', 'facas', 'faca']);
  const GLOVES = new Set(['gloves', 'glove', 'luvas', 'luva']);
  const KNIFE_NAMES = new Map(Object.values(FF.KNIVES).map((k) => [k.n.toLowerCase(), k.n]));

  // O preço destas depende muito do padrão (seed), que não é comparado aqui: o selo avisa.
  const SEED_RE = /^(case hardened|heat treated|fade|marble fade|amber fade|crimson web|slaughter)$/i;
  const exteriorOf = (f) => (f < 0.07 ? 'FN' : f < 0.15 ? 'MW' : f < 0.38 ? 'FT' : f < 0.45 ? 'WW' : 'BS');

  // "★ StatTrak™ Karambit | Doppler (Factory New)" -> partes; Vanilla não tem " | ".
  function parseMhn(mhn) {
    const m = mhn.match(/^(★ )?(StatTrak™ |Souvenir )?(.+?)(?: \| (.+?))?(?: \((Factory New|Minimal Wear|Field-Tested|Well-Worn|Battle-Scarred)\))?$/);
    if (!m) return null;
    return { star: !!m[1], item: m[3], skin: m[4] || (m[1] ? 'Vanilla' : ''), ext: m[5] || null, knife: !!m[1] && KNIFE_NAMES.has(m[3].toLowerCase()) };
  }

  function isKnife(d) {
    if (d.mhn) { const p = parseMhn(d.mhn); return !!p && p.knife; }
    return !!(d.inspect && FF.KNIVES[d.inspect.defIndex]) || KNIVES.has(d.group.toLowerCase());
  }

  function build(d) {
    if (d.mhn) { // nome exato vindo do link do Steam
      const p = parseMhn(d.mhn);
      if (!p) return { ok: false, reason: 'nome não reconhecido: ' + d.mhn };
      const doppler = p.knife && /^(gamma )?doppler$/i.test(p.skin);
      const table = d.inspect && FF.KNIVES[d.inspect.defIndex];
      const pi = !doppler ? null : table && table.n === p.item && table.p[d.inspect.paintIndex] === p.skin ? d.inspect.paintIndex
        : FF.identity.phaseToIndex(p.item, p.skin, d.phaseText);
      return { ok: true, mhn: d.mhn, category: d.statTrak ? 2 : d.souvenir ? 3 : 1, vanilla: p.knife && p.skin === 'Vanilla', paintIndex: pi,
        needsPhase: doppler, phase: pi ? FF.identity.phaseName(pi) : null, seedCritical: SEED_RE.test(p.skin) };
    }
    const g = d.group.toLowerCase(), id = d.inspect, table = id && FF.KNIVES[id.defIndex];
    const knife = isKnife(d), gloves = GLOVES.has(g);
    if (d.statTrak && d.souvenir) return { ok: false, reason: 'StatTrak e Souvenir ao mesmo tempo' };
    let item = d.item, skin, phase = null, paintIndex = null, statTrak = d.statTrak;

    if (table && (id.paintIndex === 0 || table.p[id.paintIndex])) { // identidade exata pelo link de inspeção
      item = table.n; skin = id.paintIndex === 0 ? 'Vanilla' : table.p[id.paintIndex];
      paintIndex = id.paintIndex || null; statTrak = statTrak || id.statTrak;
    } else {
      ({ skin, phase } = FF.identity.splitPhase(d.name));
      phase = phase || d.phaseText || null;
      if (table) statTrak = statTrak || id.statTrak;
      if (knife) {
        item = table ? table.n : KNIFE_NAMES.get(d.item.toLowerCase());
        if (!item) return { ok: false, reason: `faca "${d.item}" não reconhecida; troque o idioma do site para English` };
        paintIndex = FF.identity.phaseToIndex(item, skin, phase);
      }
    }
    if (gloves && (statTrak || d.souvenir)) return { ok: false, reason: 'luvas não têm StatTrak/Souvenir' };

    const vanilla = knife && /^vanilla$/i.test(skin);
    const doppler = /^(gamma )?doppler$/i.test(skin);
    const st = statTrak ? 'StatTrak™ ' : '', sv = d.souvenir ? 'Souvenir ' : '';
    const base = { ok: true, category: statTrak ? 2 : d.souvenir ? 3 : 1, vanilla, paintIndex: doppler ? paintIndex : null,
      needsPhase: doppler, phase: doppler && paintIndex ? FF.identity.phaseName(paintIndex) : null, seedCritical: SEED_RE.test(skin) };
    if (vanilla) return { ...base, mhn: `★ ${st}${item}` };

    const code = d.exterior || (id && id.float !== null ? exteriorOf(id.float) : null);
    const ext = FF.EXTERIOR_NAMES[code];
    if (!ext) return { ok: false, reason: 'desgaste desconhecido: ' + code };
    const prefix = knife ? `★ ${st}` : gloves ? '★ ' : `${st}${sv}`;
    return { ...base, mhn: `${prefix}${item} | ${skin} (${ext})` };
  }

  FF.naming = { build, isKnife };
})();
