// Nota de liquidez 0–100.
//   vendas recentes 35 · tempo até vender 25 · anúncios ativos 15 · dispersão de preço 25
const DAY = 86400e3;
export const WINDOW_DAYS = 30;
export const SALES_CAP = 40; // o CSFloat devolve só as 40 vendas mais recentes

export function salesStats(sales, now = Date.now()) {
  const recent = sales.filter((s) => s.at && now - s.at <= WINDOW_DAYS * DAY);
  const oldest = sales.length ? Math.min(...sales.map((s) => s.at || now)) : now;
  // Lista cortada em 40: numa faca muito vendida ela cobre poucos dias; usa o período realmente coberto.
  const days = sales.length < SALES_CAP ? WINDOW_DAYS : Math.min(WINDOW_DAYS, Math.max(0.5, (now - oldest) / DAY));
  return { recent, perDay: recent.length / days };
}

export function cv(prices) {
  if (prices.length < 2) return null;
  const m = prices.reduce((a, b) => a + b, 0) / prices.length;
  return Math.sqrt(prices.reduce((a, p) => a + (p - m) ** 2, 0) / prices.length) / m;
}

export function score({ perDay, depth, comparables, targetCents }) {
  const disp = cv(comparables.slice(0, 10).map((l) => l.priceCents));
  const sDepth = Math.min(1, depth.length / 10);
  const sDisp = disp === null ? 0.5 : 1 - Math.min(1, disp / 0.3);
  const r1 = (v) => Math.round(v * 10) / 10;
  const out = { active: depth.length, dispersionPct: disp === null ? null : r1(disp * 100), perDay: null, estDays: null, partial: perDay === null };
  if (perDay === null) return { ...out, score: r1(Math.min(60, (15 * sDepth + 25 * sDisp) / 40 * 100)) };
  const ahead = depth.filter((l) => l.priceCents <= targetCents).length;
  const est = perDay > 0 ? (ahead + 1) / perDay : null;
  const sSales = Math.min(1, Math.log1p(perDay * WINDOW_DAYS) / Math.log1p(30));
  const sTime = est === null ? 0 : est <= 2 ? 1 : Math.max(0, 1 - Math.log(est / 2) / Math.log(45 / 2));
  return { ...out, perDay: Math.round(perDay * 100) / 100, estDays: est === null ? null : r1(est), ahead,
    score: r1(35 * sSales + 25 * sTime + 15 * sDepth + 25 * sDisp) };
}
