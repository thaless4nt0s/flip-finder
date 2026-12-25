// Teste com a API real (gasta ~8 requisições). Rodar: node tests/api-real.js   (chave: veja tests/chave.js)
import { FF } from './setup.js';
import { apiKey } from './chave.js';
const { lookup, quota } = await import('../background/lookup.js');
const key = apiKey();
await chrome.storage.local.set({ ffApiKey: key });
let n = 0; const real = fetch; globalThis.fetch = (...a) => { n++; return real(...a); };
const go = async (label, d, rate = 5.6487) => {
  const before = n, nm = FF.naming.build({ group: 'Knives', exterior: 'FN', statTrak: false, souvenir: false, phaseText: null, inspect: null, icon: null, ...d });
  if (!nm.ok) return console.log(label, nm);
  const m = await lookup({ mhn: nm.mhn, category: nm.category, float: nm.vanilla ? null : d.float ?? null, vanilla: nm.vanilla, paintIndex: nm.paintIndex, needsPhase: nm.needsPhase, icon: d.icon ?? null, minTargetCents: null, mode: 'force' });
  if (m.status !== 'ok') return console.log(label, m, 'req', n - before);
  const mo = FF.calc.compute(d.price, m.targetCents, rate, FF.DEFAULTS);
  console.log(label, '|', nm.mhn, FF.identity.phaseName(m.paintIndex) || '', '| alvo', m.targetCents / 100, m.basis, '| menor', m.lowestCents / 100, '| lucro', mo.profit, mo.roi + '%', '| liq', m.liq.score, m.liq.perDay + '/dia', '|', FF.calc.verdict(m, mo, FF.DEFAULTS, { seedCritical: nm.seedCritical }).tone, '| req', n - before);
};
const falchion = FF.identity.decodeInspect('C8D82677301B0CC9D048CCE873CCE0CEF8CBF02C16052ACB884ACDA0DDB8CCB268930F');
await go('inspeção', { name: 'Doppler Gama', item: 'Canivete Falchion', inspect: falchion, float: falchion.float, price: 1097.23 });
const icon = 'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL6kJ_m-B1Y7vyne5tsLc-XAXeAzetkj_FhTjq2xiIrujqNjsH_IHmVbw4gDpIlF7Nb5kO4k9CzZr_q5FbaiopNyyqoii0cvSZjsOcKT-N7rcPcFrXZ';
await go('imagem  ', { name: 'Doppler', item: 'Survival Knife', icon, float: 0.0078, price: 825.5 });
await go('repetido', { name: 'Doppler', item: 'Survival Knife', icon, float: 0.012, price: 825.5 });
await go('vanilla ', { name: 'Vanilla', item: 'Karambit', price: 4500 });
await go('sem fase', { name: 'Doppler', item: 'Karambit', float: 0.01, price: 5000 });
console.log(n, 'requisições', await quota());
// StatTrak no link de inspeção (campos do contador de abates)
const b = await (await real('https://csfloat.com/api/v1/listings?limit=3&category=2&def_index=506&type=buy_now', { headers: { Authorization: key } })).json();
for (const l of b.data) { const h = l.item.serialized_inspect?.match(/preview%20([0-9A-F]+)/)?.[1]; const d = h && FF.identity.decodeInspect(h); console.log(l.item.market_hash_name, l.item.is_stattrak, d && { st: d.statTrak, pi: d.paintIndex === l.item.paint_index, seed: d.paintSeed === l.item.paint_seed, fl: Math.abs(d.float - l.item.float_value) < 1e-9 }); }
