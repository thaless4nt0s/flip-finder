// O que o histórico de vendas diz sobre uma faca, e a nota de liquidez 0–100.
const DAY = 86400e3;
export const WINDOW_DAYS = 30;
export const SALES_CAP = 40; // o CSFloat devolve só as 40 vendas mais recentes
export const SLOW_30D = 15;  // menos vendas que isto em 30 dias = giro lento: é onde os testes mostraram mais prejuízo

export function quantile(sorted, q) {
  const i = (sorted.length - 1) * q, a = Math.floor(i), b = Math.ceil(i);
  return sorted[a] + (sorted[b] - sorted[a]) * (i - a);
}
export const median = (a) => quantile([...a].sort((x, y) => x - y), 0.5);

export function salesStats(sales, now = Date.now()) {
  const byDate = sales.filter((s) => s.at).sort((a, b) => b.at - a.at);
  const recent = byDate.filter((s) => now - s.at <= WINDOW_DAYS * DAY);
  const oldest = byDate.length ? byDate[byDate.length - 1].at : now;
  // Lista cortada em 40: numa faca muito vendida ela cobre poucos dias; usa o período realmente coberto.
  const days = sales.length < SALES_CAP ? WINDOW_DAYS : Math.min(WINDOW_DAYS, Math.max(0.5, (now - oldest) / DAY));
  // Base de preço: vendas de 30 dias; se forem menos de 5, as 5 últimas de qualquer idade (melhor que confiar só em anúncio).
  const old = recent.length < 5, base = old ? byDate.slice(0, 5) : recent;
  return { recent, base, old, slow: recent.length < SLOW_30D, perDay: recent.length / days,
    raw: base.slice(0, 20).map((s) => s.priceCents).sort((a, b) => a - b), lastAt: byDate.length ? byDate[0].at : null };
}

export function cv(prices) {
  if (prices.length < 2) return null;
  const m = prices.reduce((a, b) => a + b, 0) / prices.length;
  return Math.sqrt(prices.reduce((a, p) => a + (p - m) ** 2, 0) / prices.length) / m;
}

// vendas recentes 35 · tempo até vender 25 · anúncios ativos 15 · dispersão de preço 25
// share = fração das vendas recentes que alcançou o preço-alvo: só essas contam como compradores para nós.
export function score({ perDay, depth, comparables, targetCents, share = 1 }) {
  const disp = cv(comparables.slice(0, 10).map((l) => l.priceCents));
  const sDepth = Math.min(1, depth.length / 10);
  const sDisp = disp === null ? 0.5 : 1 - Math.min(1, disp / 0.3);
  const r1 = (v) => Math.round(v * 10) / 10;
  const out = { active: depth.length, dispersionPct: disp === null ? null : r1(disp * 100), perDay: null, estDays: null, partial: perDay === null };
  if (perDay === null) return { ...out, score: r1(Math.min(60, (15 * sDepth + 25 * sDisp) / 40 * 100)) };
  const ahead = depth.filter((l) => l.priceCents <= targetCents).length;
  const est = perDay > 0 ? (ahead + 1) / (perDay * Math.max(share, 0.025)) : null;
  const sSales = Math.min(1, Math.log1p(perDay * WINDOW_DAYS) / Math.log1p(30));
  const sTime = est === null ? 0 : est <= 2 ? 1 : Math.max(0, 1 - Math.log(est / 2) / Math.log(45 / 2));
  return { ...out, perDay: Math.round(perDay * 100) / 100, estDays: est === null ? null : r1(est), ahead,
    score: r1(35 * sSales + 25 * sTime + 15 * sDepth + 25 * sDisp) };
}
