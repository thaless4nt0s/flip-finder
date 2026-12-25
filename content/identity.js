// Identidade exata do item, sem depender do idioma do site:
//  1. link "Inspecionar no jogo" (csgo_econ_action_preview <hex>): traz def_index, paint_index (= fase),
//     paint_seed e float. Decodificado localmente, sem nenhuma requisição;
//  2. imagem do item: cada fase tem uma imagem própria (o background compara com as do CSFloat);
//  3. texto do card ("Phase 2", "Ruby"...).
(function () {
  'use strict';
  const FF = globalThis.__FF;

  const DOPPLER = { ruby: 415, sapphire: 416, 'black pearl': 417, 'phase 1': 418, 'phase 2': 419, 'phase 3': 420, 'phase 4': 421 };
  const GAMMA = { emerald: 568, 'phase 1': 569, 'phase 2': 570, 'phase 3': 571, 'phase 4': 572 };
  const ALT = { ...DOPPLER, 'black pearl': 617, 'phase 2': 618, sapphire: 619 };
  const BY_KNIFE = {
    'Butterfly Knife': ALT, 'Shadow Daggers': ALT,
    'Talon Knife': { ...DOPPLER, 'phase 1': 852, 'phase 2': 853, 'phase 3': 854, 'phase 4': 855 }
  };
  // Números novos da Valve para pinturas antigas (o CSFloat usa os antigos); conferido em 25/12/2026.
  const PAINT_ALIAS = { 1478: 5, 1479: 12, 1480: 42, 1481: 43, 1482: 44, 1483: 77 };
  const NAMES = {};
  for (const t of [DOPPLER, GAMMA, ALT, BY_KNIFE['Talon Knife']]) {
    for (const [n, i] of Object.entries(t)) NAMES[i] = n.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }
  const PHASE_RE = /\b(phase\s*[1-4]|fase\s*[1-4]|ruby|sapphire|black pearl|emerald)\b/i;

  function decodeInspect(hex) {
    if (!/^[0-9a-f]{24,}$/i.test(hex) || hex.length % 2) return null;
    const raw = hex.match(/../g).map((h) => parseInt(h, 16));
    // 1º byte = máscara XOR; últimos 4 = checksum; no meio, protobuf CEconItemPreviewDataBlock.
    const b = raw.map((x) => x ^ raw[0]).slice(1, -4);
    let i = 0;
    const varint = () => {
      let r = 0, m = 1;
      for (;;) { if (i >= b.length) throw new Error('fim'); const c = b[i++]; r += (c & 127) * m; m *= 128; if (c < 128) return r; }
    };
    const f = {};
    try {
      while (i < b.length) {
        const tag = varint(), field = Math.floor(tag / 8), type = tag % 8;
        if (type === 0) f[field] = varint();
        else if (type === 2) { const n = varint(); i += n; f[field] = true; }
        else if (type === 5) { i += 4; f[field] = true; }
        else if (type === 1) { i += 8; f[field] = true; }
        else return null;
      }
    } catch { return null; }
    if (!f[3]) return null;
    const dv = new DataView(new ArrayBuffer(4));
    dv.setUint32(0, f[7] || 0);
    const float = f[7] ? dv.getFloat32(0) : null;
    if (float !== null && !(float >= 0 && float <= 1)) return null;
    return { defIndex: f[3], paintIndex: PAINT_ALIAS[f[4]] || f[4] || 0, paintSeed: f[8] ?? null, float, statTrak: f[9] !== undefined || f[10] !== undefined };
  }

  function fromElement(el) {
    const out = { inspect: null, icon: null };
    for (const a of el.querySelectorAll('[href*="csgo_econ_action_preview"]')) {
      const m = a.getAttribute('href').match(/csgo_econ_action_preview(?:%20|\+|\s)+([0-9A-F]+)/i);
      if (m && (out.inspect = decodeInspect(m[1]))) break;
    }
    for (const img of el.querySelectorAll('img')) {
      if (img.closest('[class*="sticker"],[class*="charm"],[class*="keychain"]')) continue;
      let s = (img.getAttribute('src') || '') + ' ' + (img.getAttribute('srcset') || '');
      try { s = decodeURIComponent(s); } catch { /* usa como está */ }
      const m = s.match(/[A-Za-z0-9_-]{120,}/);
      if (m) { out.icon = m[0]; break; }
    }
    return out;
  }

  // Ex.: "Doppler Phase 2" / "Doppler (Ruby)" -> { skin: 'Doppler', phase: 'phase 2' }
  function splitPhase(name) {
    const m = name.match(PHASE_RE);
    if (!m || !/doppler/i.test(name)) return { skin: name, phase: null };
    return { skin: /gamma/i.test(name) ? 'Gamma Doppler' : 'Doppler', phase: m[1].toLowerCase().replace(/^fase/, 'phase').replace(/\s+/g, ' ') };
  }

  function phaseToIndex(knife, skin, phase) {
    if (!phase) return null;
    const t = /^gamma doppler$/i.test(skin) ? GAMMA : /^doppler$/i.test(skin) ? BY_KNIFE[knife] || DOPPLER : {};
    return t[phase] ?? null;
  }

  FF.identity = { decodeInspect, fromElement, splitPhase, phaseToIndex, PHASE_RE, phaseName: (i) => NAMES[i] || null };
})();
