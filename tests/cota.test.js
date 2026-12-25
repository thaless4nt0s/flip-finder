// Conta quantas consultas cada situação gasta, com um CSFloat simulado e o relógio acelerado. Rodar: node --test tests/cota.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { FF } from './setup.js';
const HOUR = 3600e3; let now = Date.now(); Date.now = () => now;
const realTimeout = setTimeout; globalThis.setTimeout = (f, ms = 0, ...a) => { if (ms <= 5000) now += ms; return realTimeout(f, 0, ...a); }; // sem esperar de verdade
const { lookup, peekAll, quota, validity } = await import('../background/lookup.js');
const { Limiter, limiter, salesLimiter } = await import('../background/limiter.js');
const { ApiError } = await import('../background/csfloat-api.js');
const cache = await import('../background/cache.js');
await chrome.storage.local.set({ ffApiKey: 'teste' });

const n = { listings: 0, sales: 0 };
const srv = {}; const reset = () => Object.assign(srv, { left: 200, salesLeft: 500, sales: 200, listings: 200, hit: true, age: 0, headers: true, skew: 0, retryAfter: null });
reset();
const ask = {}, sold = {}, count40 = {}; // preços (centavos) e nº de vendas por faca
globalThis.fetch = async (url) => {
  url = new URL(url);
  const head = (h) => ({ get: (k) => (k === 'date' ? new Date(now + (srv.skew ?? 0)).toUTCString() : h[k] ?? null) }), sec = (ms) => String(Math.floor((now + ms) / 1000));
  if (url.pathname.includes('/history/')) {
    n.sales++; if (!srv.hit) srv.salesLeft--;
    const mhn = decodeURIComponent(url.pathname.split('/')[4]), pi = url.searchParams.get('paint_index');
    return { ok: srv.sales === 200, status: srv.sales, headers: head({ 'cf-cache-status': srv.hit ? 'HIT' : 'MISS', age: srv.age ? String(srv.age) : null, 'x-ratelimit-limit': '500', 'x-ratelimit-remaining': String(srv.hit ? 3 : srv.salesLeft), 'x-ratelimit-reset': sec(20 * HOUR) }),
      json: async () => Array.from({ length: count40[mhn] ?? 20 }, (_, i) => ({ price: sold[mhn], sold_at: new Date(now - i * 24 * HOUR).toISOString(), item: { float_value: 0.02, paint_index: pi ? +pi : 418 + (i % 4), icon_url: 'i'.repeat(200) + String(pi ? pi : 418 + (i % 4)).padStart(48, '_') } })) };
  }
  n.listings++; srv.left--;
  const mhn = url.searchParams.get('market_hash_name');
  return { ok: srv.listings === 200, status: srv.listings, headers: head(srv.headers ? { 'x-ratelimit-limit': '200', 'x-ratelimit-remaining': String(srv.left), 'x-ratelimit-reset': String(Math.floor(srv.resetAt / 1000)), 'retry-after': srv.retryAfter ?? null } : {}),
    json: async () => ({ data: Array.from({ length: 20 }, (_, i) => ({ id: i, price: ask[mhn] + i * 10, item: { market_hash_name: mhn, float_value: 0.02 } })) }) };
};
srv.resetAt = now + HOUR;
const knife = (i, soldUsd = 100, askUsd = 110) => { const m = `★ Karambit | Teste ${i} (Factory New)`; sold[m] = soldUsd * 100; ask[m] = askUsd * 100; return m; };
const pay = (mhn, brl, mode, x = {}) => ({ mhn, category: 1, float: 0.02, vanilla: false, paintIndex: null, needsPhase: false, icon: null, minTargetCents: FF.calc.minTargetCents(brl, 5.65, FF.DEFAULTS), mode, ...x });
// Como a página faz: olha o que está guardado, depois vendas, depois confere quem pode dar lucro.
async function see(mhn, brl, x) {
  let r = (await peekAll([pay(mhn, brl, 'peek', x)]))[0];
  if (['miss', 'error', 'rate_limited'].includes(r.status)) r = await lookup(pay(mhn, brl, 'sales', x));
  return r.candidate || r.status === 'no_sales' ? lookup(pay(mhn, brl, 'verify', x)) : r;
}
const spent = async (f) => { const a = { ...n }; const r = await f(); return [n.listings - a.listings, n.sales - a.sales, r]; };
// Zera as travas entre cenários (como se fosse outra sessão, horas depois).
async function fresh(h = 2) { now += h * HOUR; reset(); srv.resetAt = now + HOUR; for (const l of [limiter, salesLimiter]) Object.assign(l.state, { auto: [], manual: [], limit: null, remaining: null, resetAt: null, pausedUntil: 0, level: 0, last429: 0 }); }

const page = Array.from({ length: 36 }, (_, i) => knife(i));
test('página de 36 facas em prejuízo: nenhuma consulta de anúncios', async () => {
  const [l, s, r] = await spent(() => Promise.all(page.map((m) => see(m, 700))));
  assert.deepEqual([l, s], [0, 36]); assert.ok(r.every((x) => x.quick && !x.candidate && x.targetCents === 10000));
});
test('rever a página 2 dias depois, ou o item de outro vendedor: zero consultas', async () => {
  now += 50 * HOUR;
  assert.deepEqual((await spent(() => peekAll(page.map((m) => pay(m, 700, 'peek'))))).slice(0, 2), [0, 0]);
  assert.deepEqual((await spent(() => see(page[0], 660, { float: 0.031 }))).slice(0, 2), [0, 0]);
});
test('os dados sobrevivem ao service worker dormir', async () => {
  await cache._flushForTests(); cache._resetForTests();
  const [l, s, r] = await spent(() => peekAll(page.map((m) => pay(m, 700, 'peek'))));
  assert.deepEqual([l, s], [0, 0]); assert.ok(r.every((x) => x.status === 'ok'));
});
test('prazo menor quanto mais perto do lucro', () => {
  assert.deepEqual([0.5, 0.85, 0.92, 0.97, 1.3].map((r) => validity(r) / HOUR), [72, 24, 12, 1, 1]);
});
test('vendedor baixou o preço e passou a dar lucro: atualiza as vendas antes de gastar anúncio', async () => {
  const [l, s, r] = await spent(() => see(page[1], 400));
  assert.deepEqual([l, s], [1, 1]); assert.ok(!r.quick); assert.equal(r.targetCents, 10000);
  sold[page[2]] = 5000; // o preço caiu desde a última vez: com vendas novas nem precisa olhar anúncios
  assert.deepEqual((await spent(() => see(page[2], 400))).slice(0, 2), [0, 1]);
});
test('faca com lucro: vale por 1 h, depois é refeita', async () => {
  now += HOUR / 2; assert.equal((await spent(() => see(page[1], 400)))[0], 0);
  now += HOUR; assert.equal((await spent(() => see(page[1], 400)))[0], 1);
});
test('clique faz a análise completa; clicar de novo em seguida não gasta', async () => {
  const [l, , r] = await spent(() => lookup(pay(page[3], 700, 'force'))); assert.equal(l, 1); assert.ok(!r.quick);
  assert.equal((await spent(() => lookup(pay(page[3], 700, 'force'))))[0], 0);
});
test('seis vendedores da mesma faca ao mesmo tempo: uma consulta de cada', async () => {
  const m = knife(50); assert.deepEqual((await spent(() => Promise.all([400, 401, 402, 403, 404, 405].map((b) => see(m, b))))).slice(0, 2), [1, 1]);
});
test('uso automático para com 50 sobrando; prejuízos seguem saindo e o clique usa a reserva', async () => {
  await fresh(); srv.left = 53;
  const r = []; for (let i = 0; i < 8; i++) r.push(await see(knife(100 + i), 400));
  assert.equal(srv.left, 50); const w = r.at(-1);
  assert.ok(w.candidate && w.waiting === 'quota' && w.retryAt > now && w.targetCents === 10000);
  assert.ok(!(await see(knife(120), 700)).candidate);
  assert.ok(!(await lookup(pay(knife(107), 400, 'force'))).quick); assert.equal(srv.left, 49);
  srv.left = 11; for (let i = 0; i < 4; i++) await lookup(pay(knife(130 + i), 400, 'force')); assert.ok(srv.left >= 10, String(srv.left));
});
test('clique sem cota numa faca de prejuízo não a transforma em candidata', async () => {
  const r = await lookup(pay(page[5], 700, 'force')); assert.equal(r.waiting, 'quota'); assert.equal(r.candidate, false);
});
test('teto automático de 150 por hora vale mesmo com cota sobrando; sem cabeçalhos, 100', async () => {
  await fresh(); srv.resetAt = now + 100 * HOUR; srv.left = 1e6;
  const many = async (from) => (await spent(() => Promise.all(Array.from({ length: 220 }, (_, i) => see(knife(from + i), 400)))))[0];
  assert.equal(await many(1000), 150);
  await fresh(); srv.headers = false; assert.equal(await many(2000), 100);
});
test('cota de vendas: cópia do cache público não conta; a nossa para com 75 sobrando', async () => {
  await fresh(); for (let i = 0; i < 5; i++) await see(knife(3000 + i), 700); assert.equal(salesLimiter.state.remaining, null); // "3 restantes" era de outra pessoa
  srv.hit = false; srv.salesLeft = 78; const r = []; for (let i = 0; i < 6; i++) r.push(await see(knife(3100 + i), 700));
  assert.equal(srv.salesLeft, 75);
});
test('idade informada pelo CSFloat aparece no resultado e não causa consultas em laço', async () => {
  await fresh(); srv.age = 5 * 3600; const m = knife(3200), r = await see(m, 400);
  assert.ok(now - r.at > 4.9 * HOUR); assert.equal((await spent(() => see(m, 400)))[1], 0);
});
test('429 nas vendas: pausa só a fila de vendas, com horário, e o que está guardado continua saindo', async () => {
  await fresh(); srv.sales = 429; const [l, , r] = await spent(() => see(knife(4000), 700));
  assert.equal(l, 0); assert.equal(r.status, 'rate_limited'); assert.ok(r.retryAt > now); assert.ok(salesLimiter.state.pausedUntil > now); assert.equal(limiter.state.pausedUntil, 0);
  assert.equal((await peekAll([pay(page[6], 700, 'peek')]))[0].status, 'ok');
});
test('vendas fora do ar: confere só por anúncios, no máximo 75 por hora', async () => {
  await fresh(); srv.sales = 500; srv.resetAt = now + 100 * HOUR; srv.left = 1e6;
  assert.equal((await spent(() => Promise.all(Array.from({ length: 120 }, (_, i) => see(knife(5000 + i), 700)))))[0], 75);
});
test('erro nos anúncios: mantém a estimativa e não insiste a cada vendedor', async () => {
  await fresh(); srv.listings = 500; const m = knife(6000);
  const [l, , r] = await spent(async () => { const o = []; for (const b of [400, 401, 402, 403]) o.push(await see(m, b)); return o; });
  assert.equal(l, 1); assert.ok(r.every((x) => x.candidate && x.waiting === 'error' && x.targetCents === 10000));
});
test('atualização que falha não apaga o resultado antigo', async () => {
  await fresh(); const m = knife(6100); await see(m, 700); now += 73 * HOUR - 3 * HOUR; srv.sales = 500;
  const r = await lookup(pay(m, 640, 'sales')); assert.equal(r.status, 'ok'); assert.ok(r.stale);
});
test('menos de 3 vendas no histórico: não gasta anúncio sozinha, só no clique', async () => {
  await fresh(); const m = knife(6200); count40[m] = 2; const [l, , r] = await spent(() => see(m, 400));
  assert.equal(l, 0); assert.equal(r.status, 'few_sales'); assert.equal((await lookup(pay(m, 400, 'force'))).basis, 'ask');
});
test('Doppler sem fase no card: as vendas ensinam a imagem, sem gastar anúncio', async () => {
  await fresh(); const m = '★ Karambit | Doppler (Factory New)'; sold[m] = 10000; ask[m] = 11000;
  const icon = 'i'.repeat(200) + '420'.padStart(48, '_'), [l, s, r] = await spent(() => see(m, 700, { needsPhase: true, icon }));
  assert.deepEqual([l, s, r.paintIndex], [0, 2, 420]);
  const u = await spent(() => see(m, 700, { needsPhase: true, icon: 'q'.repeat(300) })); assert.deepEqual([u[0], u[1], u[2].status], [0, 0, 'phase_unknown']);
});
test('limitador: rajada espera o Retry-After; a segunda 429 na hora espera a renovação; estado é salvo antes de enviar', async () => {
  const l = new Limiter('tst', { max: 1, gap: 0, autoReserve: 50, manualReserve: 10, autoPerHour: 150, totalPerHour: 190 });
  const e429 = (left) => { throw new ApiError('rate_limit', '429', { retryAfterMs: 10e3, rate: { limit: 200, remaining: left, resetAt: now + HOUR / 2 } }); };
  await assert.rejects(l.run(async () => { assert.equal((await chrome.storage.local.get('tst')).tst.auto.length, 1); e429(149); }));
  assert.ok(l.state.pausedUntil - now <= 10e3); now += 11e3;
  await assert.rejects(l.run(async () => e429(149))); assert.ok(l.state.pausedUntil - now > 25 * 60e3);
});
test('relógio do PC adiantado: a reserva vale até a renovação de verdade no servidor', async () => {
  await fresh(); srv.skew = -60e3; srv.left = 51; srv.resetAt = now + 10 * 60e3; // o servidor está 60 s atrás do PC
  await see(knife(7000), 400); assert.equal(srv.left, 50); now += 10 * 60e3 + 30e3; // já passou pelo relógio do PC, não pelo do servidor
  assert.equal((await see(knife(7001), 400)).waiting, 'quota'); assert.equal(srv.left, 50);
});
test('relógio corrigido para trás: nem cache nem limitador ficam presos no futuro', async () => {
  await fresh(); const m = knife(7100); now += 24 * HOUR; srv.left = 51; srv.resetAt = now + HOUR; await see(m, 400); await see(knife(7101), 400);
  now -= 24 * HOUR; reset(); srv.resetAt = now + HOUR; const [l, s] = await spent(() => see(m, 400)); assert.deepEqual([l, s], [1, 1]);
});
test('429 respeita Retry-After longo e nunca fica sem pausa', async () => {
  const cfg = { max: 1, gap: 0, autoReserve: 0, manualReserve: 0, autoPerHour: 99, totalPerHour: 99 }, a = new Limiter('ta', { ...cfg, pauses: [120e3] }), b = new Limiter('tb', cfg);
  await assert.rejects(a.run(async () => { throw new ApiError('rate_limit', '429', { retryAfterMs: 900e3 }); })); assert.ok(a.state.pausedUntil - now >= 900e3);
  await assert.rejects(b.run(async () => { throw new ApiError('rate_limit', '429', { rate: { limit: 200, remaining: 0, resetAt: now - 1000 } }); })); assert.ok(b.state.pausedUntil - now >= 59e3);
});
test('403 no histórico é lembrado por 1 min; "Tentar novamente" pergunta de novo na hora', async () => {
  await fresh(); srv.sales = 403; const m = knife(7200); assert.equal((await spent(async () => { for (const b of [700, 701, 702]) await see(m, b); }))[1], 1);
  srv.sales = 200; const [, s, r] = await spent(() => lookup(pay(m, 700, 'sales', { retry: true }))); assert.equal(s, 1); assert.equal(r.status, 'ok');
});
test('Doppler sem fase com o histórico falhando: erro (dá para tentar de novo), não "fase não identificada"', async () => {
  await fresh(); srv.sales = 500; const m = '★ Flip Knife | Doppler (Factory New)'; sold[m] = 10000; ask[m] = 11000;
  assert.equal((await see(m, 700, { needsPhase: true, icon: 'w'.repeat(300) })).status, 'error');
});
test('anúncio isolado e barato não marca prejuízo por mais de 1 h', async () => {
  await fresh(); const m = knife(7300, 100, 70), cheap = globalThis.fetch;
  globalThis.fetch = async (u) => { const r = await cheap(u); if (!String(u).includes('/listings')) return r; const d = await r.json(); d.data.forEach((x, i) => { if (i) x.price = 10600 + i; }); return { ...r, json: async () => d }; };
  assert.equal((await see(m, 400)).targetCents, 6999); globalThis.fetch = cheap; ask[m] = 10600;
  now += 1.5 * HOUR; assert.equal((await see(m, 400)).targetCents, 10000);
});
test('cache: limpa o que venceu, respeita o tamanho e remove o formato antigo', async () => {
  await chrome.storage.local.set({ ffCache: { x: 1 }, 's8|velho|': { t: now - 80 * HOUR, f: now, v: [] }, 's8|novo|': { t: now, f: now + 1, v: [] } });
  await cache.clean(1); const d = chrome.storage.local.data;
  assert.ok(!('ffCache' in d) && !('s8|velho|' in d) && 's8|novo|' in d && 'ffApiKey' in d);
  assert.equal(Object.keys(d).filter((k) => /^[sl]8/.test(k)).length, 1);
});
test('quota para o popup', async () => { const q = await quota(); assert.ok('auto' in q.listings && 'manual' in q.sales); });
