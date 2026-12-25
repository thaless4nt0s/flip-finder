// Rodar: node --test tests/unit.test.js   (não acessa a internet)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FF } from './setup.js';
import { DEFAULTS, migrate, sanitize } from '../background/settings.js';
import { analyze, resolvePhase, screen } from '../background/market.js';
import { quantile, salesStats, score } from '../background/liquidity.js';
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

const DAY = 86400e3, S = FF.DEFAULTS;
const L = (n, base = 10000) => Array.from({ length: n }, (_, i) => ({ priceCents: base + i * 100, float: 0.01 + i * 0.001, paintIndex: 419, icon: 'x'.repeat(100) + (i % 2 ? 'A' : 'B').repeat(48) }));
const sold = (n, p, every = 1, float = 0.012) => Array.from({ length: n }, (_, i) => ({ priceCents: p, float, at: Date.now() - i * every * DAY }));
// Faz as duas etapas como o lookup: vendas e depois anúncios.
async function full({ sales = sold(20, 9000), list = L(50), rawCount, float = 0.012, vanilla = false, onCall = () => {} }) {
  const st = screen({ sales, float, vanilla, maxTol: 0.08 });
  const r = await analyze({ float, vanilla, paintIndex: null, maxTol: 0.08, st: st.est === null ? null : st, listings: async () => { onCall(); return { listings: list, rawCount: rawCount ?? list.length }; } });
  return { ...r, st, estCents: st.est, raw: st.raw, slow: st.slow, oldSales: st.old, lastSaleAt: st.lastAt, askAt: Date.now(), salesAt: Date.now(), at: Date.now() };
}
const judge = (m, price, x = {}, rate = 5.65) => { const mo = FF.calc.compute(price, m.targetCents, rate, S); return FF.calc.verdict(m, mo, S, { fxOk: true, cover: FF.calc.coverage(m, price, rate, S), ...x }); };

test('uma consulta basta quando há anúncio com float parecido', async () => {
  let calls = 0; const r = await full({ onCall: () => calls++ });
  assert.equal(calls, 1); assert.equal(r.targetCents, 9000); assert.equal(r.basis, 'sales'); assert.equal(r.tolerance, 0.005);
});
test('anúncio caro com poucas vendas parecidas não vira lucro falso', async () => {
  const r = await full({ float: 0.371, sales: sold(20, 5600, 1, 0.2), list: [{ priceCents: 9270, float: 0.37 }] });
  assert.equal(r.targetCents, 5600); assert.equal(r.basis, 'sales');
});
test('muitas vendas, mas só 1 recente: usa as 5 últimas, não o anúncio (Talon Fade, caso real)', async () => {
  const sales = [...sold(1, 70000), ...Array.from({ length: 39 }, (_, i) => ({ priceCents: 65000 + i * 10, float: 0.012, at: Date.now() - (40 + i * 5) * DAY }))];
  const r = await full({ sales, list: [{ priceCents: 90000, float: 0.012 }] });
  assert.ok(r.targetCents <= 70000, String(r.targetCents)); assert.ok(r.slow && r.oldSales);
  assert.equal(judge(r, 1000).tone, 'warn');
});
test('giro lento: quartil inferior e nunca verde', async () => {
  const sales = Array.from({ length: 10 }, (_, i) => ({ priceCents: 10000 + i * 100, float: 0.012, at: Date.now() - i * 2 * DAY }));
  const r = await full({ sales, list: L(20, 30000) });
  assert.equal(r.targetCents, Math.floor(quantile(sales.map((x) => x.priceCents), 0.25)));
  const v = judge(r, 300); assert.equal(v.tone, 'warn'); assert.match(v.reasons[0], /giro lento/);
});
test('sem anúncio parecido: preço pelas vendas, em âmbar; sem vendas nem anúncio: "none"', async () => {
  const r = await full({ list: L(10).map((l) => ({ ...l, float: 0.3 })) });
  assert.equal(r.targetCents, 9000); assert.ok(r.noAsk); assert.equal(judge(r, 300).tone, 'warn');
  assert.equal((await full({ sales: [], list: [] })).status, 'none');
});
test('Float Smart só roda se um anúncio não visto puder baixar o preço', async () => {
  const far = (base) => L(50, base).map((l) => ({ ...l, float: 0.3 }));
  let calls = 0; await full({ list: far(10000), onCall: () => calls++ }); assert.equal(calls, 1);       // 50º anúncio acima das vendas
  calls = 0; await full({ list: far(1000), onCall: () => calls++ }); assert.ok(calls > 1);                // ainda pode haver mais barato
});
test('só anúncios, sem vendas: nunca verde', async () => {
  const r = await full({ sales: sold(2, 9000) });
  assert.equal(r.basis, 'ask'); const v = judge(r, 200); assert.equal(v.tone, 'warn'); assert.match(v.reasons[0], /sem vendas/);
});
test('verde vence com o tempo: anúncios com mais de 1 h ou vendas com mais de 12 h pedem conferência', async () => {
  const r = await full({ list: L(30, 10100) }), old = (h) => Date.now() - h * 3600e3;
  assert.equal(judge(r, 400).tone, 'pos');
  assert.match(judge({ ...r, askAt: old(2) }, 400).reasons[0], /mais de 1 hora/);
  assert.equal(judge({ ...r, salesAt: old(5) }, 400).tone, 'pos'); assert.match(judge({ ...r, salesAt: old(13) }, 400).reasons[0], /12 horas/);
});
test('faixa de float com poucas vendas não puxa o preço para cima da estimativa', async () => {
  const sales = [...sold(17, 10000, 1, 0.01), ...sold(3, 8000, 1, 0.06)];
  const r = await full({ sales, float: 0.068, list: [{ priceCents: 12000, float: 0.069 }] });
  assert.equal(r.estCents, 8000); assert.equal(r.targetCents, 8000);
});
test('verde exige 80% das vendas recentes cobrindo o custo, câmbio em dia e nada a conferir', async () => {
  const mix = (low) => Array.from({ length: 20 }, (_, i) => ({ priceCents: i < low ? 7000 : 10000, float: 0.012, at: Date.now() - i * DAY }));
  const good = await full({ sales: mix(4), list: L(30, 10100) }), bad = await full({ sales: mix(5), list: L(30, 10100) });
  assert.equal(judge(good, 450).tone, 'pos'); assert.equal(judge(bad, 450).tone, 'warn');
  assert.equal(judge(good, 450, { fxOk: false }).tone, 'warn'); assert.equal(judge(good, 450, { seedCritical: true }).tone, 'warn');
  assert.equal(judge(good, 900).tone, 'neg');
});
test('oferta máxima deixa o lucro mínimo e não perde na venda baixa', () => {
  const raw = Array.from({ length: 20 }, (_, i) => 9000 + i * 100), m = { raw, estCents: 9950, targetCents: 9900, slow: false };
  const o = FF.calc.maxOffer(m, 5.65, S), at = (c) => FF.calc.compute(o, c, 5.65, S).profit;
  assert.ok(at(9900) >= S.minProfit); assert.ok(at(raw[3]) >= 0); assert.ok(FF.calc.compute(o + 2, raw[3], 5.65, S).profit < 0);
  assert.ok(FF.calc.maxOffer({ ...m, slow: true }, 5.65, S) < o); assert.equal(FF.calc.maxOffer({ raw: [1, 2], estCents: null }, 5.65, S), null);
});
test('fase pela imagem: aprende e não consulta de novo', async () => {
  let calls = 0; const listings = async () => { calls++; return { listings: L(4), rawCount: 4 }; };
  const icon = 'y'.repeat(100) + 'A'.repeat(48);
  assert.equal(await resolvePhase({ icon, icons, listings }), 419);
  assert.equal(await resolvePhase({ icon, icons, listings }), 419); assert.equal(calls, 1);
  assert.equal(await resolvePhase({ icon: 'z'.repeat(150), icons, listings }), null); assert.equal(calls, 3);
});
test('padrões antigos são atualizados; escolhas do usuário ficam', () => {
  const m = (x) => { const s = sanitize(migrate(x)); return [s.cacheMinutes, s.maxRequestsPerHour, s.cfgV]; };
  assert.deepEqual(m({ cacheMinutes: 60, maxRequestsPerHour: 150 }), [4320, 150, 8]);   // v0.6
  assert.deepEqual(m({ cacheMinutes: 720, maxRequestsPerHour: 190, cfgV: 7 }), [4320, 150, 8]); // v0.7
  assert.deepEqual(m({ cacheMinutes: 30, maxRequestsPerHour: 80, cfgV: 7 }), [30, 80, 8]);
  assert.deepEqual(m({ cacheMinutes: 720, cfgV: 8 }), [720, 150, 8]);
});
test('o descarte pelas vendas nunca esconde um lucro (4.000 mercados aleatórios)', async () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let skipped = 0, profits = 0, offers = 0, slow = 0, old = 0;
  for (let i = 0; i < 4000; i++) {
    const base = 5000 + rnd() * 50000, float = rnd() * 0.07, vanilla = rnd() < 0.1, now = Date.now(), span = rnd() < 0.2 ? 300 : 40;
    const price = () => Math.round(base * (0.6 + rnd() * 0.9));
    const sales = Array.from({ length: Math.floor(rnd() * 41) }, () => ({ priceCents: price(), float: rnd() < 0.05 ? null : rnd() * 0.07, at: now - rnd() * span * DAY }));
    const list = Array.from({ length: Math.floor(rnd() * 51) }, () => ({ priceCents: price(), float: rnd() * 0.07 })).sort((a, b) => a.priceCents - b.priceCents);
    const r = await full({ sales, list, float, vanilla });
    if (r.estCents !== null && r.status === 'ok') assert.ok(r.targetCents <= r.estCents, `${r.targetCents} > ${r.estCents}`);
    if (r.st.slow) slow++; if (r.st.old) old++;
    if (r.status !== 'ok') continue;
    const o = FF.calc.maxOffer(r, 5.6, S);
    if (o) { offers++; assert.ok(FF.calc.reaches(FF.calc.compute(o, r.targetCents, 5.6, S), S), `oferta ${o} não deixa o lucro mínimo`); }
    const cost = base / 100 * 5.6 * (0.6 + rnd() * 0.5), need = FF.calc.minTargetCents(cost, 5.6, S), good = FF.calc.reaches(FF.calc.compute(cost, r.targetCents, 5.6, S), S);
    if (good) profits++;
    if (r.estCents !== null && r.estCents < need) { skipped++; assert.ok(!good, 'descartou uma faca com lucro'); }
  }
  assert.ok(skipped > 500 && profits > 300 && slow > 300 && old > 100 && offers > 2000, `amostra fraca: ${[skipped, profits, slow, old, offers]}`);
});
