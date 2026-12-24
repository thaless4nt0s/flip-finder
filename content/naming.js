// Identificação da skin: monta o Market Hash Name do Steam/CSFloat.
//   Arma comum : "[StatTrak™ |Souvenir ]AK-47 | Redline (Field-Tested)"
//   Faca       : "★ [StatTrak™ ]Butterfly Knife | Case Hardened (Field-Tested)"
//   Luvas      : "★ Hand Wraps | Cobalt Skulls (Field-Tested)"
// category do CSFloat: 1 = normal, 2 = StatTrak, 3 = Souvenir.
(function () {
  'use strict';
  const FF = globalThis.__FF;
  const KNIVES = new Set(['knives', 'knife', 'facas', 'faca']);
  const GLOVES = new Set(['gloves', 'glove', 'luvas', 'luva']);

  // Skins cujo preço varia muito por pattern/fase (não só pelo float). O CSFloat filtra por float,
  // então o menor anúncio pode ser de um pattern/fase diferente: avisamos no selo.
  const PATTERN_RE = /^(case hardened|heat treated|fade|marble fade|doppler|gamma doppler|crimson web|blue steel|slaughter|hydra)\b/i;

  FF.naming = {
    build(d) {
      const ext = FF.EXTERIOR_NAMES[d.exterior];
      if (!ext) return { ok: false, reason: 'exterior desconhecido: ' + d.exterior };
      if (/^vanilla$/i.test(d.name)) return { ok: false, reason: 'faca Vanilla ainda não suportada' };
      const g = d.group.toLowerCase();
      const isKnife = KNIVES.has(g), isGloves = GLOVES.has(g);
      if (d.statTrak && d.souvenir) return { ok: false, reason: 'StatTrak e Souvenir ao mesmo tempo' };
      if (isGloves && (d.statTrak || d.souvenir)) return { ok: false, reason: 'luvas não têm StatTrak/Souvenir' };

      const st = d.statTrak ? 'StatTrak™ ' : '';
      const sv = d.souvenir ? 'Souvenir ' : '';
      let mhn;
      if (isKnife) mhn = `★ ${st}${d.item} | ${d.name} (${ext})`;
      else if (isGloves) mhn = `★ ${d.item} | ${d.name} (${ext})`;
      else mhn = `${st}${sv}${d.item} | ${d.name} (${ext})`;
      return { ok: true, mhn, category: d.statTrak ? 2 : d.souvenir ? 3 : 1, patternSensitive: PATTERN_RE.test(d.name) };
    }
  };
})();
