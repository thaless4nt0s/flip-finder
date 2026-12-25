// Orquestra uma consulta: cache -> deduplicação -> fase -> mercado -> fila/limitador -> API.
import { getSettings, getApiKey } from './settings.js';
import { cacheGet, cacheSet } from './cache.js';
import { limiter, salesLimiter } from './limiter.js';
import { fetchListings, fetchSales, ApiError } from './csfloat-api.js';
import { analyze, resolvePhase } from './market.js';
import { icons } from './icons.js';

const inflight = new Map(), inflightHttp = new Map(), errCache = new Map();
const ERR_TTL_MS = 60_000; // não martelar a API quando algo está falhando

function validate(p) {
  return p && typeof p.mhn === 'string' && p.mhn.length >= 3 && p.mhn.length <= 200 && [1, 2, 3].includes(p.category) &&
    (p.float === null || (Number.isFinite(p.float) && p.float >= 0 && p.float <= 1)) &&
    (p.paintIndex === null || Number.isInteger(p.paintIndex)) &&
    (p.icon === null || (typeof p.icon === 'string' && p.icon.length <= 2000));
}

export async function lookup(p) {
  if (!validate(p)) return { status: 'error', message: 'Requisição inválida' };
  const [settings, apiKey] = await Promise.all([getSettings(), getApiKey()]);
  if (!apiKey) return { status: 'no_key' };

  const ttl = settings.cacheMinutes * 60_000, force = p.force === true;
  const resKey = ['r7', p.mhn, p.category, p.paintIndex ?? (p.needsPhase ? 'img' + (p.icon || '').slice(-48) : ''),
    p.float === null ? 'nofloat' : p.float.toFixed(4), settings.maxTolerance, settings.useSales].join('|');
  const cached = force ? undefined : await cacheGet(resKey, ttl);
  if (cached) return { ...cached, cached: true };
  const e = force ? undefined : errCache.get(resKey);
  if (e && Date.now() - e.t < ERR_TTL_MS) return e.res;
  const jobKey = force ? resKey + '|force' : resKey;
  if (inflight.has(jobKey)) return inflight.get(jobKey);

  const opts = { max: settings.maxConcurrent, maxPerHour: settings.maxRequestsPerHour };
  // Cards diferentes da mesma faca pedem a mesma lista ao mesmo tempo: compartilha a requisição.
  const http = async (key, fetcher, lim) => {
    const hit = force ? undefined : await cacheGet(key, ttl);
    if (hit) return hit;
    if (inflightHttp.has(key)) return inflightHttp.get(key);
    const job = lim.run(fetcher, opts).then(async (r) => { const { rate, ...v } = r; await cacheSet(key, v); return v; })
      .finally(() => inflightHttp.delete(key));
    inflightHttp.set(key, job);
    return job;
  };
  const listings = (q) => http(['l6', p.mhn, p.category, q.paintIndex ?? '', q.minFloat ?? '', q.maxFloat ?? '', q.limit, q.sort].join('|'),
    () => fetchListings({ apiKey, marketHashName: p.mhn, category: p.category, ...q }), limiter);

  const job = (async () => {
    try {
      let paintIndex = p.paintIndex;
      if (p.needsPhase && paintIndex === null) {
        paintIndex = await resolvePhase({ icon: p.icon, icons, listings });
        if (paintIndex === null) { const r = { status: 'phase_unknown', at: Date.now() }; await cacheSet(resKey, r); return r; }
      }
      let salesFailed = false;
      const sales = async () => {
        if (!settings.useSales) return null;
        try { return (await http(`s6|${p.mhn}|${paintIndex ?? ''}`, () => fetchSales({ apiKey, marketHashName: p.mhn, paintIndex }), salesLimiter)).sales; }
        catch { salesFailed = true; return null; } // sem histórico ainda dá para calcular o lucro (nota parcial)
      };
      const res = { ...(await analyze({ float: p.float, vanilla: p.vanilla === true, paintIndex, maxTol: settings.maxTolerance, listings, sales })), paintIndex };
      if (!salesFailed) await cacheSet(resKey, res); // falha passageira no histórico não fica guardada
      return res;
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.kind === 'budget') return { status: 'rate_limited', reason: 'budget', retryAt: err.retryAt };
        if (err.kind === 'paused' || err.kind === 'rate_limit') return { status: 'rate_limited', reason: '429', retryAt: err.retryAt ?? limiter.pausedUntil };
        if (err.kind === 'auth') return { status: 'auth_error' };
      }
      const res = { status: 'error', message: err instanceof ApiError ? err.message : 'Erro inesperado' };
      errCache.set(resKey, { t: Date.now(), res });
      return res;
    }
  })().finally(() => inflight.delete(jobKey));

  inflight.set(jobKey, job);
  return job;
}

export async function testKey() {
  const apiKey = await getApiKey();
  if (!apiKey) return { ok: false, message: 'Nenhuma chave salva.' };
  const settings = await getSettings();
  try {
    await limiter.run(() => fetchListings({ apiKey, marketHashName: '★ Karambit', category: 1, limit: 1, sort: 'lowest_price' }),
      { max: settings.maxConcurrent, maxPerHour: settings.maxRequestsPerHour });
    return { ok: true, message: 'Chave aceita pelo CSFloat.', quota: await limiter.snapshot() };
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.kind === 'auth') return { ok: false, message: 'Chave recusada (HTTP ' + e.status + ').' };
      if (e.kind === 'budget' || e.kind === 'paused' || e.kind === 'rate_limit') return { ok: false, message: 'Limite de requisições atingido. Tente mais tarde.', quota: await limiter.snapshot() };
      return { ok: false, message: e.message };
    }
    return { ok: false, message: 'Erro inesperado.' };
  }
}

export const quota = () => limiter.snapshot();
