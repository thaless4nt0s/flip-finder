// Orquestra uma consulta: cache -> deduplicação -> Float Smart -> fila/limitador -> API.
import { getSettings, getApiKey } from './settings.js';
import { cacheGet, cacheSet } from './cache.js';
import { limiter } from './limiter.js';
import { fetchListings, ApiError } from './csfloat-api.js';
import { floatSmart, cheapestOverall } from './floatsmart.js';

const inflight = new Map();
const errCache = new Map();
const ERR_TTL_MS = 60_000; // não martelar a API quando algo está falhando

function validate(p) {
  return p && typeof p.mhn === 'string' && p.mhn.length >= 3 && p.mhn.length <= 200 &&
    [1, 2, 3].includes(p.category) && (p.float === null || (Number.isFinite(p.float) && p.float >= 0 && p.float <= 1));
}

export async function lookup(p) {
  if (!validate(p)) return { status: 'error', message: 'Requisição inválida' };
  const [settings, apiKey] = await Promise.all([getSettings(), getApiKey()]);
  if (!apiKey) return { status: 'no_key' };

  const ttl = settings.cacheMinutes * 60_000;
  const force = p.force === true; // "Atualizar agora": ignora o cache (gasta cota)
  const resKey = `r|${p.mhn}|${p.category}|${p.float === null ? 'nofloat' : p.float.toFixed(4)}|${settings.maxTolerance}`;

  const cached = force ? undefined : await cacheGet(resKey, ttl);
  if (cached) return { ...cached, cached: true };
  const e = force ? undefined : errCache.get(resKey);
  if (e && Date.now() - e.t < ERR_TTL_MS) return e.res;
  const jobKey = force ? resKey + '|force' : resKey;
  if (inflight.has(jobKey)) return inflight.get(jobKey);

  const job = (async () => {
    const query = async ({ min, max, limit, sort }) => {
      const qk = `q|${p.mhn}|${p.category}|${min}|${max}|${limit}|${sort}`;
      const hit = force ? undefined : await cacheGet(qk, ttl);
      if (hit) return hit;
      const r = await limiter.run(
        () => fetchListings({ apiKey, marketHashName: p.mhn, category: p.category, minFloat: min, maxFloat: max, limit, sort }),
        { max: settings.maxConcurrent, maxPerHour: settings.maxRequestsPerHour }
      );
      const slim = { listings: r.listings, rawCount: r.rawCount };
      await cacheSet(qk, slim);
      return slim;
    };
    try {
      const r = p.float === null ? await cheapestOverall({ query }) : await floatSmart({ float: p.float, maxTol: settings.maxTolerance, query });
      const res = r.found
        ? { status: 'ok', csfPriceCents: r.listing.priceCents, csfFloat: r.listing.float, tolerance: r.tolerance, count: r.count, capped: r.capped, secondPriceCents: r.second, noFloat: !!r.noFloat, at: Date.now() }
        : { status: 'none', tolerance: r.tolerance, noFloat: !!r.noFloat, at: Date.now() };
      await cacheSet(resKey, res);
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
    await limiter.run(() => fetchListings({
      apiKey, marketHashName: 'AK-47 | Redline (Field-Tested)', category: 1, minFloat: 0.15, maxFloat: 0.38, limit: 1
    }), { max: settings.maxConcurrent, maxPerHour: settings.maxRequestsPerHour });
    const q = await limiter.snapshot();
    return { ok: true, message: 'Chave aceita pelo CSFloat.', quota: q };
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
