// Comunicação com a API do CSFloat.
// Documentação oficial: https://github.com/csfloat/docs  (docs.csfloat.com)
//   GET https://csfloat.com/api/v1/listings
//   Header:  Authorization: <API-KEY>
//   Params usados: market_hash_name, category (1 normal, 2 stattrak, 3 souvenir),
//                  min_float, max_float (EXCLUSIVOS: "maior que"/"menor que"), limit (máx 50), type=buy_now,
//                  sort_by = lowest_price | lowest_float | highest_float (todos documentados)
//   Preços vêm em centavos.
const BASE = 'https://csfloat.com/api/v1';
const TIMEOUT_MS = 15000;
const CACHED = ['HIT', 'STALE', 'UPDATING', 'REVALIDATED']; // valores de cf-cache-status

export class ApiError extends Error {
  constructor(kind, message, extra = {}) {
    super(message);
    this.kind = kind; // 'rate_limit' | 'paused' | 'auth' | 'http' | 'network' | 'parse'
    Object.assign(this, extra);
  }
}

// O CSFloat envia x-ratelimit-limit / -remaining / -reset (relato de projetos que usam a API; a doc oficial
// não detalha). A leitura é defensiva: "reset" pode vir em epoch (s ou ms) ou em segundos restantes.
function readRate(res, maxAheadMs) {
  const num = (h) => { const v = res.headers.get(h); const n = v == null || v === '' ? NaN : Number(v); return Number.isFinite(n) ? n : null; };
  const limit = num('x-ratelimit-limit'), remaining = num('x-ratelimit-remaining'), reset = num('x-ratelimit-reset');
  // O horário vem do relógio do servidor: desconta a diferença para o do PC e dá 1 s de folga pelo arredondamento.
  const srv = Date.parse(res.headers.get('date')), skew = Number.isFinite(srv) ? srv - Date.now() : 0;
  let resetAt = null;
  if (reset !== null) resetAt = reset > 1e12 ? reset - skew : reset > 1e9 ? reset * 1000 - skew + 1000 : Date.now() + reset * 1000;
  if (resetAt !== null && (resetAt < Date.now() - 5000 || resetAt > Date.now() + maxAheadMs)) resetAt = null;
  return limit === null && remaining === null && resetAt === null ? null : { limit, remaining, resetAt };
}

function parseRetryAfter(h) {
  if (!h) return undefined;
  const secs = Number(h);
  if (Number.isFinite(secs)) return Math.max(0, secs) * 1000;
  const d = Date.parse(h);
  return Number.isFinite(d) ? Math.max(0, d - Date.now()) : undefined;
}

async function getJson(url, apiKey, maxAheadMs = 2 * 3600e3) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    let res;
    try {
      res = await fetch(url, { headers: { Authorization: apiKey, Accept: 'application/json' }, credentials: 'omit', cache: 'no-store', signal: ctrl.signal });
    } catch { throw new ApiError('network', 'Falha de rede ao consultar o CSFloat'); }
    // Cópia do cache público do CSFloat: não gastou a nossa cota, e a cota nos cabeçalhos é de outra pessoa.
    const cache = res.headers.get('cf-cache-status'), rate = CACHED.includes(cache) ? null : readRate(res, maxAheadMs);
    if (res.status === 429) throw new ApiError('rate_limit', 'HTTP 429', { retryAfterMs: parseRetryAfter(res.headers.get('retry-after')), rate });
    if (res.status === 401 || res.status === 403) throw new ApiError('auth', `HTTP ${res.status}`, { status: res.status, rate });
    if (!res.ok) throw new ApiError('http', `HTTP ${res.status}`, { status: res.status, rate });
    let body;
    try { body = await res.json(); } catch { throw new ApiError('parse', 'Resposta inválida do CSFloat'); }
    const arr = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : null;
    if (!arr) throw new ApiError('parse', 'Formato de resposta inesperado');
    const age = Number(res.headers.get('age'));
    return { arr, rate, cache, ageMs: age > 0 ? age * 1000 : 0 };
  } finally { clearTimeout(timer); }
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Anúncios à venda: { listings: [{id, priceCents, float, paintIndex, icon}] por preço, rawCount, rate }.
 * paintIndex aceita um número (uma fase) ou texto "415,416" (várias). Descarta nomes diferentes do pedido.
 */
export async function fetchListings({ apiKey, marketHashName, category, paintIndex = null, minFloat = null, maxFloat = null, limit, sort = 'lowest_price' }) {
  const url = new URL(BASE + '/listings');
  const set = (k, v) => { if (v !== null && v !== undefined) url.searchParams.set(k, String(v)); };
  set('market_hash_name', marketHashName);
  set('category', category);
  set('paint_index', paintIndex);
  // Os limites de float da API são exclusivos; alarga 1e-6 (o filtro exato é refeito localmente).
  if (minFloat !== null) set('min_float', Math.max(0, Number((minFloat - 1e-6).toFixed(6))));
  if (maxFloat !== null) set('max_float', Math.min(1, Number((maxFloat + 1e-6).toFixed(6))));
  set('sort_by', sort);
  set('type', 'buy_now');
  set('limit', limit);
  const { arr, rate } = await getJson(url, apiKey);
  const listings = [];
  for (const l of arr) {
    const priceCents = Number(l?.price), it = l?.item || {};
    if (!Number.isFinite(priceCents) || priceCents <= 0 || num(it.float_value) === null) continue;
    if (typeof it.market_hash_name === 'string' && it.market_hash_name !== marketHashName) continue;
    if (typeof paintIndex === 'number' && num(it.paint_index) !== null && it.paint_index !== paintIndex) continue;
    listings.push({ id: String(l.id ?? ''), priceCents, float: it.float_value, paintIndex: num(it.paint_index), icon: typeof it.icon_url === 'string' ? it.icon_url : null });
  }
  listings.sort((a, b) => a.priceCents - b.priceCents);
  return { listings, rawCount: arr.length, rate };
}

/**
 * Últimas vendas (até 40): { sales: [{priceCents, float, at, paintIndex, icon}], ageMs, rate }. Endpoint usado pelo próprio
 * site do CSFloat, NÃO documentado. Cota de 500 por dia por conta, mas a maioria das respostas vem do cache público do
 * CSFloat e não desconta (medido em 25/12/2026: 32 de 40). ageMs = idade dessa cópia.
 */
export async function fetchSales({ apiKey, marketHashName, paintIndex = null }) {
  const url = new URL(`${BASE}/history/${encodeURIComponent(marketHashName)}/sales`);
  if (paintIndex !== null) url.searchParams.set('paint_index', String(paintIndex));
  const { arr, rate, cache, ageMs } = await getJson(url, apiKey, 26 * 3600e3);
  const sales = [];
  for (const s of arr) {
    const priceCents = Number(s?.price), at = Date.parse(s?.sold_at), it = s?.item || {}, pi = num(it.paint_index);
    if (!(priceCents > 0) || !Number.isFinite(at) || (paintIndex !== null && pi !== null && pi !== paintIndex)) continue;
    sales.push({ priceCents, float: num(it.float_value), at, paintIndex: pi, icon: typeof it.icon_url === 'string' ? it.icon_url : null });
  }
  return { sales, ageMs, rate: cache ? rate : null }; // sem o cabeçalho não dá para saber de quem é a cota informada
}
