// Responde sobre um card. Modos, do mais barato ao mais caro:
//   peek   só o que já está guardado (a página inteira de uma vez, sem rede);
//   sales  histórico de vendas: descarta prejuízo certo ou aponta "pode dar lucro";
//   verify confere os anúncios de quem pode dar lucro (gasta a cota escassa, uso automático);
//   force  clique do usuário: análise completa, usando a parte da cota reservada para cliques.
import { getSettings, getApiKey } from './settings.js';
import { cacheGet, cachePreload, cacheSet } from './cache.js';
import { limiter, salesLimiter } from './limiter.js';
import { fetchListings, fetchSales, ApiError } from './csfloat-api.js';
import { analyze, resolvePhase, screen, DEPTH_LIMIT } from './market.js';
import { icons } from './icons.js';

const HOUR = 3600e3, CLICK_MS = 60e3, ERR_TTL_MS = 60e3, REFETCH_MS = 20 * 60e3;
const BLIND_AUTO = 75; // sem histórico de vendas, conferir só por anúncios gasta mais: metade do teto automático
const MISS = Symbol('não está guardado');
const inflight = new Map(), inflightHttp = new Map(), errors = new Map();
let lastKey = null;
const isLimit = (e) => e instanceof ApiError && ['budget', 'paused', 'rate_limit'].includes(e.kind);
const r6 = (f) => (f === null ? null : Math.round(f * 1e6) / 1e6);

// Por quanto tempo um dado serve, conforme a distância até o lucro mínimo (r = preço de venda / preço necessário).
// Em 40 facas reais, a chance de um descarte virar lucro dentro do prazo ficou em 0,08% (72 h), 0,26% (24 h) e 1,4% (12 h).
export const validity = (r) => (r < 0.8 ? 72 : r < 0.9 ? 24 : r < 0.95 ? 12 : 1) * HOUR;

const salesKey = (p, pi) => `s8|${p.mhn}|${pi ?? ''}`;
const listKey = (p, q) => ['l8', p.mhn, p.category, q.paintIndex ?? '', q.minFloat ?? '', q.maxFloat ?? '', q.limit, q.sort].join('|');

function validate(p) {
  return p && typeof p.mhn === 'string' && p.mhn.length >= 3 && p.mhn.length <= 200 && [1, 2, 3].includes(p.category) &&
    (p.float === null || (Number.isFinite(p.float) && p.float >= 0 && p.float <= 1)) &&
    (p.paintIndex === null || Number.isInteger(p.paintIndex)) &&
    (p.icon === null || (typeof p.icon === 'string' && p.icon.length <= 2000)) &&
    (p.minTargetCents === null || (Number.isFinite(p.minTargetCents) && p.minTargetCents >= 0)) &&
    ['peek', 'sales', 'verify', 'force'].includes(p.mode);
}

// Uma requisição por vez para cada chave: cards da mesma faca, de qualquer vendedor ou aba, dividem a resposta.
function http(key, lane, opts, fetcher) {
  const e = errors.get(key);
  if (e && Date.now() - e.t < ERR_TTL_MS && !opts.manual) return Promise.reject(e.err);
  const pending = inflightHttp.get(key);
  // Um clique que pega carona num pedido automático recusado por cota tenta de novo com a reserva dos cliques.
  if (pending) return opts.manual ? pending.catch((err) => { if (err.kind === 'budget') return http(key, lane, opts, fetcher); throw err; }) : pending;
  const job = lane.run(fetcher, opts).then(({ slim, ageMs = 0 }) => {
    errors.delete(key);
    cacheSet(key, slim, Date.now() - ageMs);
    return { t: Date.now() - ageMs, f: Date.now(), v: slim };
  }).catch((err) => { // 403 no histórico é "sem histórico"; nos anúncios é problema de chave, que o usuário pode corrigir já
    if (!isLimit(err) && err.status !== 401 && !(lane === limiter && err.kind === 'auth')) errors.set(key, { t: Date.now(), err });
    throw err;
  })
    .finally(() => inflightHttp.delete(key));
  inflightHttp.set(key, job);
  return job;
}

async function evaluate(p, settings, apiKey) {
  if (p.retry) errors.clear(); // o usuário mandou tentar de novo
  const { mode } = p, manual = mode === 'force', offline = mode === 'peek', now = Date.now();
  const maxTol = settings.maxTolerance, keepMs = settings.cacheMinutes * 60e3;
  // Serve se ainda está no prazo, ou se acabou de ser buscado (o CSFloat pode devolver uma cópia já antiga).
  const usable = (e, r) => (manual ? now - e.f <= CLICK_MS : now - e.t <= Math.min(keepMs, validity(r)) || now - e.f <= REFETCH_MS);
  const ratio = (cents) => (cents === null || p.minTargetCents === null ? 1 : p.minTargetCents > 0 ? cents / p.minTargetCents : 1);

  const getSales = (paintIndex) => http(salesKey(p, paintIndex), salesLimiter, { manual }, async () => {
    const r = await fetchSales({ apiKey, marketHashName: p.mhn, paintIndex });
    if (p.needsPhase) await icons.learn(r.sales);
    return { rate: r.rate, ageMs: r.ageMs, slim: r.sales.map((s) => ({ priceCents: s.priceCents, float: r6(s.float), at: s.at })) };
  });
  const listOpts = (blind) => ({ manual, max: settings.maxConcurrent, autoPerHour: blind ? Math.min(BLIND_AUTO, settings.maxRequestsPerHour) : settings.maxRequestsPerHour });
  const getListings = (q, blind) => http(listKey(p, q), limiter, listOpts(blind), async () => {
    const r = await fetchListings({ apiKey, marketHashName: p.mhn, category: p.category, ...q });
    if (p.needsPhase) await icons.learn(r.listings);
    return { rate: r.rate, slim: { listings: r.listings.map((l) => ({ priceCents: l.priceCents, float: r6(l.float) })), rawCount: r.rawCount } };
  });

  // ---- fase (Doppler) ----
  let paintIndex = p.paintIndex, phaseErr = null;
  if (p.needsPhase && paintIndex === null) {
    paintIndex = p.icon ? await icons.get(p.icon) : null;
    if (!paintIndex && p.icon && settings.useSales && !(await cacheGet(salesKey(p, null)))) { // as vendas de todas as fases ensinam as imagens
      if (offline) throw MISS;
      try { await getSales(null); } catch (e) { if (isLimit(e) || e.status === 401) throw e; if (e.kind !== 'auth') phaseErr = e; }
      paintIndex = await icons.get(p.icon);
    }
    if (!paintIndex && (manual || (!settings.useSales && mode === 'verify'))) {
      paintIndex = await resolvePhase({ icon: p.icon, icons, listings: async (q) => (await cacheGet(listKey(p, q)))?.v ?? (await getListings(q, false)).v });
    }
    if (!paintIndex && phaseErr && !manual) throw phaseErr;
    if (!paintIndex) return { status: settings.useSales || mode === 'verify' || manual ? 'phase_unknown' : 'no_sales', at: now };
  }

  // ---- vendas ----
  let st = null, salesAt = now, stale = false, salesErr = null;
  if (settings.useSales) {
    const judge = (e) => screen({ sales: e.v, float: p.float, vanilla: p.vanilla === true, maxTol, now: e.t });
    const e = await cacheGet(salesKey(p, paintIndex));
    if (e) { st = judge(e); salesAt = e.t; }
    if (!e || !usable(e, ratio(st.est))) {
      if (offline) throw MISS;
      try { const n = await getSales(paintIndex); st = judge(n); salesAt = n.t; } catch (err) {
        if (err.status === 401) throw err;
        if (e) stale = true; else salesErr = err; // sem dado novo: usa o guardado e avisa a idade
      }
    }
  }
  // Pausa curta nas vendas: espera, em vez de gastar anúncios às cegas. Fora do ar por mais tempo: confere pelos anúncios.
  if (salesErr && !manual && isLimit(salesErr) && salesErr.retryAt - now < 35 * 60e3) throw salesErr;
  const base = st && { paintIndex, salesAt, estCents: st.est, raw: st.raw, slow: st.slow, oldSales: st.old, lastSaleAt: st.lastAt,
    perDay: Math.round(st.perDay * 100) / 100, stale };
  // Pelas vendas não atinge o lucro mínimo: os anúncios só poderiam baixar o preço, então não gasta cota.
  if (st && st.est !== null && p.minTargetCents !== null && st.est < p.minTargetCents && !manual) {
    return { status: 'ok', quick: true, targetCents: st.est, ...base, at: salesAt };
  }
  const hasSales = !!st && st.est !== null;
  if (!hasSales && st && !manual) return { status: 'few_sales', at: salesAt }; // quase nunca vendeu: só confere se o usuário pedir

  // ---- anúncios ----
  const run = async (listings) => {
    let askAt = now, used = [];
    const r = await analyze({ float: p.float, vanilla: p.vanilla === true, paintIndex, maxTol, st: hasSales ? st : null,
      listings: async (q) => { const e = await listings(q); used.push(e); askAt = Math.min(askAt, e.t); return e.v; } });
    return { res: { ...r, ...(base || { paintIndex }), askAt, at: hasSales ? Math.min(askAt, salesAt) : askAt }, ok: used.every((e) => usable(e, r.isolated ? 1 : ratio(r.targetCents ?? null))) };
  };
  const guarded = async (q) => { const e = await cacheGet(listKey(p, q)); if (!e || now - e.t > 24 * HOUR) throw MISS; return e; };
  try { const c = await run(guarded); if (c.ok) return c.res; } catch (e) { if (e !== MISS) throw e; }

  // Num clique em faca descartada (force), sem anúncios ela volta a ser só o que as vendas dizem: não vira candidata.
  const candidate = (x) => ({ status: 'ok', quick: true, candidate: p.minTargetCents === null || st.est >= p.minTargetCents, targetCents: st.est, ...base, at: salesAt, ...x });
  if (mode === 'peek' || mode === 'sales') {
    if (hasSales) return candidate();
    if (offline) throw MISS;
    return { status: 'no_sales', at: now, retryAt: salesErr?.retryAt ?? null };
  }
  try {
    return (await run(async (q) => { // o que estiver no prazo de 1 h é reaproveitado; o resto é buscado
      const e = await cacheGet(listKey(p, q));
      return e && usable(e, 1) ? e : getListings(q, !hasSales);
    })).res;
  } catch (err) {
    if (!hasSales || err.kind === 'auth') throw err;
    return candidate({ waiting: isLimit(err) ? 'quota' : 'error', retryAt: err.retryAt ?? now + 5 * 60e3 }); // mantém a estimativa
  }
}

// p.minTargetCents = preço de venda a partir do qual o card atinge o lucro mínimo (calculado na página).
export async function lookup(p) {
  if (!validate(p)) return { status: 'error', message: 'Requisição inválida' };
  const [settings, apiKey] = await Promise.all([getSettings(), getApiKey()]);
  if (!apiKey) return { status: 'no_key' };
  if (apiKey !== lastKey) { errors.clear(); lastKey = apiKey; } // erro de outra chave não vale para esta
  const jobKey = JSON.stringify(p);
  if (inflight.has(jobKey)) return inflight.get(jobKey);
  const job = evaluate(p, settings, apiKey).catch((err) => {
    if (err === MISS) return { status: 'miss' };
    if (isLimit(err)) return { status: 'rate_limited', retryAt: err.retryAt ?? Date.now() + 60e3, burst: err.kind !== 'budget' };
    if (err instanceof ApiError && err.kind === 'auth') return { status: 'auth_error' };
    return { status: 'error', message: err instanceof ApiError ? err.message : 'Erro inesperado' };
  }).finally(() => inflight.delete(jobKey));
  inflight.set(jobKey, job);
  return job;
}

// A página inteira de uma vez, só com o que está guardado.
export async function peekAll(payloads) {
  const list = payloads.filter((p) => validate({ ...p, mode: 'peek' })).map((p) => ({ ...p, mode: 'peek' }));
  await cachePreload(list.flatMap((p) => [salesKey(p, p.paintIndex), listKey(p, { paintIndex: p.paintIndex, limit: DEPTH_LIMIT, sort: 'lowest_price' })]));
  const byKey = new Map(await Promise.all(list.map(async (p) => [JSON.stringify(p), await lookup(p)])));
  return payloads.map((p) => byKey.get(JSON.stringify({ ...p, mode: 'peek' })) ?? { status: 'miss' });
}

export async function testKey() {
  const apiKey = await getApiKey();
  if (!apiKey) return { ok: false, message: 'Nenhuma chave salva.' };
  try {
    await limiter.run(() => fetchListings({ apiKey, marketHashName: '★ Karambit', category: 1, limit: 1, sort: 'lowest_price' }), { manual: true });
    return { ok: true, message: 'Chave aceita pelo CSFloat.', quota: await quota() };
  } catch (e) {
    if (e instanceof ApiError && e.kind === 'auth') return { ok: false, message: 'Chave recusada (HTTP ' + e.status + ').' };
    if (isLimit(e)) return { ok: false, message: 'Limite de consultas atingido. Tente mais tarde.', quota: await quota() };
    return { ok: false, message: e instanceof ApiError ? e.message : 'Erro inesperado.' };
  }
}

export const quota = async () => ({ listings: await limiter.snapshot(), sales: await salesLimiter.snapshot() });
