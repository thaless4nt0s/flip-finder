// Rodar: node --test tests/unit.test.js   (não acessa a internet)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FF } from './setup.js';
import { DEFAULTS, sanitize } from '../background/settings.js';
import { analyze, resolvePhase } from '../background/market.js';
import { salesStats, score } from '../background/liquidity.js';
import { icons } from '../background/icons.js';

const par = JSON.parse(fs.readFileSync(new URL('./referencia.json', import.meta.url)));
const card = (o) => ({ name: 'Doppler', group: 'Knives', item: 'Karambit', exterior: 'FN', price: 1, statTrak: false, souvenir: false, inspect: null, icon: null, phaseText: null, ...o });

test('padrões iguais nos dois lados', () => assert.deepEqual(DEFAULTS, FF.DEFAULTS));
test('configuração inválida volta ao padrão', () => { const s = sanitize({ iofPct: 'x', minLiquidity: 500 }); assert.equal(s.iofPct, 0.38); assert.equal(s.minLiquidity, 100); });

test('liquidez bate com os valores de referência', () => {
  for (const c of par.liq) {
    const { perDay } = salesStats(c.sales.map((at) => ({ at })), c.now);
    const l = c.prices.map((priceCents) => ({ priceCents }));
    const r = score({ perDay, depth: l, comparables: l, targetCents: c.target });
    assert.ok(Math.abs(r.score - c.score) <= 0.11, `${r.score} x ${c.score}`);
    assert.ok(r.estDays === c.est || Math.abs(r.estDays - c.est) <= 0.11);
  }
});
test('lucro bate com os valores de referência', () => {
  for (const [p, c, fx, profit, roi, be] of par.money) {
    const m = FF.calc.compute(p, c, fx, FF.DEFAULTS);
    assert.ok(Math.abs(m.profit - profit) < 0.011 && Math.abs(m.roi - roi) < 0.011 && Math.abs(m.breakevenUsd - be) < 0.011);
  }
});

test('link de inspeção: faca, fase, padrão e float exatos', () => {
  const d = FF.identity.decodeInspect('C8D82677301B0CC9D048CCE873CCE0CEF8CBF02C16052ACB884ACDA0DDB8CCB268930F');
  assert.deepEqual({ ...d }, { defIndex: 512, paintIndex: 571, paintSeed: 642, float: 0.012904975563287735, statTrak: false });
  assert.equal(FF.identity.decodeInspect('zz'), null);
  assert.equal(FF.identity.decodeInspect('00'.repeat(20)), null);
  // mesmo com o card em português, o link dá o nome certo
  const n = FF.naming.build(card({ name: 'Doppler Gama', item: 'Canivete Falchion', inspect: d }));
  assert.equal(n.mhn, '★ Falchion Knife | Gamma Doppler (Factory New)');
  assert.equal(n.paintIndex, 571); assert.equal(n.phase, 'Phase 3');
});
test('número novo de pintura vira o antigo usado pelo CSFloat', () => {
  const d = FF.identity.decodeInspect('0010AEEEDAC6CB0118FB0320CA0B280630033896C2FEF60340DC0100000000');
  assert.equal(d.paintIndex, 44);
  assert.equal(FF.naming.build(card({ exterior: 'WW', inspect: d })).mhn, '★ Karambit | Case Hardened (Well-Worn)');
});
test('fase pelo texto depende da faca', () => {
  const f = (item, name) => FF.naming.build(card({ item, name })).paintIndex;
  assert.deepEqual([f('Karambit', 'Doppler Phase 2'), f('Butterfly Knife', 'Doppler (Phase 2)'), f('Talon Knife', 'Doppler Phase 2'), f('Karambit', 'Gamma Doppler Emerald')], [419, 618, 853, 568]);
  const u = FF.naming.build(card({})); assert.equal(u.paintIndex, null); assert.equal(u.needsPhase, true);
});
test('nome vindo do link do Steam (card real do .com.br)', () => {
  const b = (mhn, phaseText = null) => FF.naming.build({ mhn, phaseText, statTrak: /StatTrak/.test(mhn), souvenir: false, inspect: null });
  const g = b('★ Gut Knife | Gamma Doppler (Factory New)', 'phase 2');
  assert.deepEqual([g.paintIndex, g.phase, g.category], [570, 'Phase 2', 1]);
  assert.equal(b('★ StatTrak™ Talon Knife | Urban Masked (Field-Tested)').category, 2);
  assert.equal(b('★ Karambit').vanilla, true);
  assert.equal(b('★ Talon Knife | Fade (Minimal Wear)').seedCritical, true);
  const k = (mhn) => FF.naming.isKnife({ mhn });
  assert.deepEqual([k('★ Karambit'), k('★ Shadow Daggers | Doppler (Factory New)'), k('★ Sport Gloves | Vice (Field-Tested)'), k('AK-47 | Redline (Field-Tested)')], [true, true, false, false]);
});
test('Vanilla, StatTrak e nome em português', () => {
  assert.equal(FF.naming.build(card({ name: 'Vanilla', exterior: null, statTrak: true })).mhn, '★ StatTrak™ Karambit');
  assert.equal(FF.naming.build(card({ item: 'Faca Nômade' })).ok, false);
});

const L = (n, base = 10000) => Array.from({ length: n }, (_, i) => ({ priceCents: base + i * 100, float: 0.01 + i * 0.001, paintIndex: 419, icon: 'x'.repeat(100) + (i % 2 ? 'A' : 'B').repeat(48) }));
const sold = (n, p) => Array.from({ length: n }, (_, i) => ({ priceCents: p, float: 0.012, at: Date.now() - i * 86400e3 }));
const run = (o) => analyze({ float: 0.012, vanilla: false, paintIndex: 419, maxTol: 0.08, sales: async () => sold(10, 9000), ...o });

test('uma consulta basta quando há anúncio com float parecido', async () => {
  let calls = 0;
  const r = await run({ listings: async () => { calls++; return { listings: L(50), rawCount: 50 }; } });
  assert.equal(calls, 1); assert.equal(r.targetCents, 9000); assert.equal(r.basis, 'sales'); assert.equal(r.tolerance, 0.005);
});
test('anúncio caro com poucas vendas parecidas não vira lucro falso', async () => {
  // Caso real de 25/12/2026: Navaja Case Hardened, anúncio parecido caro e vendas gerais bem mais baratas.
  const r = await run({ float: 0.371, listings: async () => ({ listings: [{ priceCents: 9270, float: 0.37 }, { priceCents: 5790, float: 0.2 }], rawCount: 2 }),
    sales: async () => Array.from({ length: 10 }, (_, i) => ({ priceCents: 5600 + i, float: 0.2, at: Date.now() - i * 86400e3 })) });
  assert.equal(r.compSales, 0); assert.equal(r.targetCents, 5604); assert.equal(r.basis, 'sales');
});
test('menos de 3 vendas parecidas: usa o anúncio e marca para conferir', async () => {
  const r = await run({ listings: async () => ({ listings: L(20), rawCount: 20 }), sales: async () => sold(2, 5000) });
  assert.equal(r.targetCents, 9999); assert.equal(r.compSales, 2);
  const v = FF.calc.verdict(r, { profit: 500, roi: 20 }, FF.DEFAULTS, {});
  assert.equal(v.tone, 'warn');
});
test('sem anúncio na tolerância: só consulta de novo se a lista veio cortada', async () => {
  let calls = 0;
  const far = L(10).map((l) => ({ ...l, float: 0.3 }));
  assert.equal((await run({ listings: async () => { calls++; return { listings: far, rawCount: 10 }; } })).status, 'none');
  assert.equal(calls, 1);
});
test('fase pela imagem: aprende e não consulta de novo', async () => {
  let calls = 0; const listings = async () => { calls++; return { listings: L(4), rawCount: 4 }; };
  const icon = 'y'.repeat(100) + 'A'.repeat(48);
  assert.equal(await resolvePhase({ icon, icons, listings }), 419);
  assert.equal(await resolvePhase({ icon, icons, listings }), 419); assert.equal(calls, 1);
  assert.equal(await resolvePhase({ icon: 'z'.repeat(150), icons, listings }), null); assert.equal(calls, 3);
});
test('veredito: verde, prejuízo e baixa liquidez', () => {
  const m = { liq: { score: 80, partial: false }, compSales: 5, isolated: false };
  const v = (mo, mm = m, x = {}) => FF.calc.verdict(mm, mo, FF.DEFAULTS, x).tone;
  assert.equal(v({ profit: 100, roi: 10 }), 'pos'); assert.equal(v({ profit: -1, roi: -1 }), 'neg'); assert.equal(v({ profit: 5, roi: 1 }), 'neu');
  assert.equal(v({ profit: 100, roi: 10 }, { ...m, liq: { score: 20 } }), 'warn'); assert.equal(v({ profit: 100, roi: 10 }, m, { seedCritical: true }), 'warn');
});
