// Comunicação com a API do CSFloat.
// Documentação oficial: https://github.com/csfloat/docs  (docs.csfloat.com)
//   GET https://csfloat.com/api/v1/listings
//   Header:  Authorization: <API-KEY>
//   Params usados: market_hash_name, category (1 normal, 2 stattrak, 3 souvenir),
//                  min_float, max_float (EXCLUSIVOS: "maior que"/"menor que"), limit (máx 50), type=buy_now,
//                  sort_by = lowest_price | lowest_float | highest_float (todos documentados)
//   Preços vêm em centavos.
const ENDPOINT = 'https://csfloat.com/api/v1/listings';
const TIMEOUT_MS = 15000;

export class ApiError extends Error {
  constructor(kind, message, extra = {}) {
    super(message);
    this.kind = kind; // 'rate_limit' | 'paused' | 'auth' | 'http' | 'network' | 'parse'
    Object.assign(this, extra);
  }
}

// O CSFloat envia x-ratelimit-limit / -remaining / -reset (relato de projetos que usam a API; a doc oficial
// não detalha). A leitura é defensiva: "reset" pode vir em epoch (s ou ms) ou em segundos restantes.
function readRate(res) {
  const num = (h) => { const v = res.headers.get(h); const n = v == null || v === '' ? NaN : Number(v); return Number.isFinite(n) ? n : null; };
  const limit = num('x-ratelimit-limit'), remaining = num('x-ratelimit-remaining'), reset = num('x-ratelimit-reset');
  let resetAt = null;
  if (reset !== null) resetAt = reset > 1e12 ? reset : reset > 1e9 ? reset * 1000 : Date.now() + reset * 1000;
  if (resetAt !== null && (resetAt < Date.now() - 5000 || resetAt > Date.now() + 2 * 3600e3)) resetAt = null;
  return limit === null && remaining === null && resetAt === null ? null : { limit, remaining, resetAt };
}

function parseRetryAfter(h) {
  if (!h) return undefined;
  const secs = Number(h);
  if (Number.isFinite(secs)) return Math.max(0, secs) * 1000;
  const d = Date.parse(h);
  return Number.isFinite(d) ? Math.max(0, d - Date.now()) : undefined;
}

/**
 * Retorna { listings: [{id, priceCents, float, name}] ordenados por preço, rawCount }.
 * Aceita tanto resposta em array quanto {data: [...]}.
 * Descarta anúncios cujo market_hash_name difere do solicitado (variantes incompatíveis).
 */
export async function fetchListings({ apiKey, marketHashName, category, minFloat, maxFloat, limit, sort = 'lowest_price' }) {
  // Os limites de float da API são exclusivos; alarga 1e-6 para incluir anúncios exatamente na borda
  // (o filtro exato e inclusivo é refeito localmente).
  const W = 1e-6;
  minFloat = Math.max(0, Number((minFloat - W).toFixed(6)));
  maxFloat = Math.min(1, Number((maxFloat + W).toFixed(6)));
  const url = new URL(ENDPOINT);
  url.searchParams.set('market_hash_name', marketHashName);
  url.searchParams.set('category', String(category));
  url.searchParams.set('min_float', String(minFloat));
  url.searchParams.set('max_float', String(maxFloat));
  url.searchParams.set('sort_by', sort);
  url.searchParams.set('type', 'buy_now');
  url.searchParams.set('limit', String(limit));

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(url, {
      headers: { Authorization: apiKey, Accept: 'application/json' },
      credentials: 'omit',
      cache: 'no-store',
      signal: ctrl.signal
    });
  } catch {
    throw new ApiError('network', 'Falha de rede ao consultar o CSFloat');
  } finally {
    clearTimeout(timer);
  }

  const rate = readRate(res);
  if (res.status === 429) {
    throw new ApiError('rate_limit', 'HTTP 429', { retryAfterMs: parseRetryAfter(res.headers.get('retry-after')), rate });
  }
  if (res.status === 401 || res.status === 403) throw new ApiError('auth', `HTTP ${res.status}`, { status: res.status, rate });
  if (!res.ok) throw new ApiError('http', `HTTP ${res.status}`, { status: res.status, rate });

  let body;
  try { body = await res.json(); } catch { throw new ApiError('parse', 'Resposta inválida do CSFloat'); }
  const arr = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : null;
  if (!arr) throw new ApiError('parse', 'Formato de resposta inesperado');

  const listings = [];
  for (const l of arr) {
    const priceCents = Number(l?.price);
    const fl = Number(l?.item?.float_value);
    const name = l?.item?.market_hash_name;
    if (!Number.isFinite(priceCents) || priceCents <= 0 || !Number.isFinite(fl)) continue;
    if (typeof name === 'string' && name !== marketHashName) continue;
    listings.push({ id: String(l.id ?? ''), priceCents, float: fl, name });
  }
  listings.sort((a, b) => a.priceCents - b.priceCents);
  return { listings, rawCount: arr.length, rate };
}
