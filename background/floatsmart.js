// Float Smart: começa em ±0,005 e amplia de 0,005 em 0,005 até o máximo configurado (limite duro ±0,080).
// Resultado = MENOR PREÇO dentro da MENOR faixa que tiver anúncios, com a tolerância usada.
//
// Para gastar pouca cota da API, em vez de testar cada faixa (até 16 requisições), usa no máximo 3–4:
//  1) faixa ±0,005, ordenada por menor preço (1 requisição — resolve a maioria dos casos);
//  2) se vazia: os anúncios de float MAIS PRÓXIMO em cada lado, até o máximo (sort_by=highest_float para
//     baixo e lowest_float para cima — 2 requisições). Como vêm ordenados por proximidade, a menor faixa
//     com anúncios é exata; se não vier nenhum, não existe anúncio até o máximo;
//  3) só se um dos lados vier truncado dentro da faixa encontrada, 1 consulta final por menor preço nela.
// O resultado é o mesmo do escalonamento 0,005 → 0,010 → … , com muito menos requisições.
export const STEP = 0.005;
export const HARD_MAX = 0.08;
const NARROW_LIMIT = 5;
const NEAR_LIMIT = 10;
const EPS = 1e-9;
const r5 = (n) => Math.round(n * 1e5) / 1e5;
const r3 = (n) => Math.round(n * 1e3) / 1e3;

export function buildSteps(maxTol) {
  const max = Math.min(HARD_MAX, Math.max(STEP, maxTol));
  const steps = [];
  for (let i = 1; i * STEP <= max + 1e-9; i++) steps.push(r3(i * STEP));
  if (steps[steps.length - 1] < r3(max)) steps.push(r3(max));
  return steps;
}

export function rangeFor(float, tol) {
  return { min: r5(Math.max(0, float - tol)), max: r5(Math.min(1, float + tol)) };
}

const within = (l, min, max) => l.float + EPS >= min && l.float - EPS <= max;
const byPrice = (a, b) => a.priceCents - b.priceCents;

function result(inR, capped, tolerance) {
  const s = [...inR].sort(byPrice);
  return { found: true, all: s, listing: s[0], tolerance, count: s.length, capped, second: s[1] ? s[1].priceCents : null };
}

export async function floatSmart({ float, maxTol, query }) {
  const steps = buildSteps(maxTol);
  const first = steps[0], last = steps[steps.length - 1];

  // 1) faixa mais estreita, menor preço
  const r1 = rangeFor(float, first);
  const q1 = await query({ min: r1.min, max: r1.max, limit: NARROW_LIMIT, sort: 'lowest_price' });
  const in1 = q1.listings.filter((l) => within(l, r1.min, r1.max));
  if (in1.length) return result(in1, q1.rawCount >= NARROW_LIMIT, first);
  if (steps.length === 1) return { found: false, tolerance: last };

  // 2) vizinhos mais próximos de cada lado (a faixa ±first já se sabe vazia)
  const w = rangeFor(float, last);
  const lo = w.min < r1.min - EPS ? await query({ min: w.min, max: r1.min, limit: NEAR_LIMIT, sort: 'highest_float' }) : null;
  const hi = r1.max < w.max - EPS ? await query({ min: r1.max, max: w.max, limit: NEAR_LIMIT, sort: 'lowest_float' }) : null;

  const all = [...(lo ? lo.listings : []), ...(hi ? hi.listings : [])].map((l) => ({ l, d: Math.abs(l.float - float) }));
  if (!all.length) return { found: false, tolerance: last }; // nada até o máximo: certeza, não só "não vimos"

  const dmin = Math.min(...all.map((x) => x.d));
  const tier = steps.find((t) => t + EPS >= dmin) ?? last;

  // O lado está completo dentro da faixa se não truncou, ou se já vimos um anúncio além da borda dela.
  const farthest = (res) => (res.listings.length ? Math.max(...res.listings.map((l) => Math.abs(l.float - float))) : 0);
  const complete = (res) => !res || res.rawCount < NEAR_LIMIT || farthest(res) > tier + EPS;
  const inTier = all.filter((x) => x.d <= tier + EPS).map((x) => x.l);

  if (complete(lo) && complete(hi) && inTier.length) return result(inTier, false, tier);

  // 3) lado truncado: uma consulta final por menor preço dentro da faixa encontrada
  const rt = rangeFor(float, tier);
  const q2 = await query({ min: rt.min, max: rt.max, limit: NARROW_LIMIT, sort: 'lowest_price' });
  const in2 = q2.listings.filter((l) => within(l, rt.min, rt.max));
  if (in2.length) return result(in2, q2.rawCount >= NARROW_LIMIT, tier);
  return inTier.length ? result(inTier, true, tier) : { found: false, tolerance: last };
}

// Card sem float exibido (ex.: lojas que não mostram o float): menor preço do desgaste inteiro, 1 requisição.
export async function cheapestOverall({ query }) {
  const q = await query({ min: 0, max: 1, limit: NARROW_LIMIT, sort: 'lowest_price' });
  if (!q.listings.length) return { found: false, tolerance: null, noFloat: true };
  return { ...result(q.listings, q.rawCount >= NARROW_LIMIT, null), noFloat: true };
}
