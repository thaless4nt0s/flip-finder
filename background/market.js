// Por quanto dá para vender no CSFloat. Duas etapas, da mais barata para a mais cara em cota:
//   screen()  só com o histórico de vendas: estima o preço e descarta o que daria prejuízo de qualquer jeito;
//   analyze() confere os anúncios ativos de quem sobrou.
// Regras testadas com 1.600 vendas reais (40 facas, 25/12/2026): anúncio sozinho superestima o preço em ~9,5%;
// facas de giro lento usam o quartil inferior das vendas, porque é nelas que a mediana mais engana.
import { buildSteps, floatSmart } from './floatsmart.js';
import { median, quantile, salesStats, score } from './liquidity.js';

export const DEPTH_LIMIT = 50;
const RARE_PHASES = '415,416,417,568,617,619'; // Ruby, Sapphire, Black Pearl, Emerald
const EPS = 1e-9;

export function pickByFloat(listings, float, maxTol) {
  for (const tol of buildSteps(maxTol)) {
    const inR = listings.filter((l) => Math.abs(l.float - float) <= tol + EPS);
    if (inR.length) return { listings: inR, tolerance: tol };
  }
  return null;
}

// Preço de venda pelas vendas com float até ±tol (3 ou mais); senão, por todas as da faca/fase. null = vendas de menos.
function salesTarget(st, float, tol) {
  if (st.base.length < 3) return null;
  const prices = (a) => a.map((s) => s.priceCents);
  if (st.slow) return Math.floor(quantile(prices(st.base).sort((a, b) => a - b), 0.25));
  const near = tol === null ? [] : st.base.filter((s) => s.float !== null && Math.abs(s.float - float) <= tol + EPS);
  return Math.floor(median(prices(near.length >= 3 ? near : st.base)));
}

/**
 * est = preço de venda estimado só pelas vendas (faixa de float mais estreita com 3 ou mais; senão, todas).
 * analyze() nunca passa dele: por isso, se nem est atinge o lucro mínimo, os anúncios não mudariam o resultado.
 */
export function screen({ sales, float, vanilla, maxTol, now }) {
  const st = salesStats(sales, now);
  if (st.base.length < 3) return { ...st, est: null };
  let tol = null;
  if (!vanilla && float !== null && !st.slow) {
    tol = buildSteps(maxTol).find((t) => st.base.filter((s) => s.float !== null && Math.abs(s.float - float) <= t + EPS).length >= 3) ?? null;
  }
  return { ...st, est: salesTarget(st, float, tol) };
}

// Descobre a fase pela imagem do card consultando anúncios. Só no clique: normalmente as vendas já ensinam a imagem.
export async function resolvePhase({ icon, icons, listings }) {
  if (!icon) return null;
  const known = () => icons.get(icon);
  if (await known()) return known();
  for (const paintIndex of [null, RARE_PHASES]) {
    const r = await listings({ paintIndex, limit: DEPTH_LIMIT, sort: 'lowest_price' });
    await icons.learn(r.listings);
    if (await known()) return known();
  }
  return null;
}

/** st = resultado de screen(), ou null se não há histórico. Devolve status 'ok' ou 'none'. */
export async function analyze({ float, vanilla, paintIndex, maxTol, listings, st }) {
  const useFloat = !vanilla && float !== null, hasSales = !!st && st.est !== null;
  const depth = await listings({ paintIndex, limit: DEPTH_LIMIT, sort: 'lowest_price' });
  const capped = depth.rawCount >= DEPTH_LIMIT;
  let comp = null;
  if (depth.listings.length) {
    if (!useFloat) comp = { listings: depth.listings, tolerance: null };
    else {
      comp = pickByFloat(depth.listings, float, maxTol);
      // Só procura mais se um anúncio que não veio (todos mais caros que o último) ainda pudesse baixar o preço-alvo.
      const lastAsk = depth.listings[depth.listings.length - 1].priceCents;
      if (!comp && capped && !(hasSales && lastAsk > st.est)) {
        const r = await floatSmart({ float, maxTol, query: ({ min, max, limit, sort }) => listings({ paintIndex, minFloat: min, maxFloat: max, limit, sort }) });
        if (r.found) comp = { listings: r.all, tolerance: r.tolerance };
      }
    }
  }
  if (!comp && !hasSales) return { status: 'none', tolerance: maxTol };

  const c = comp ? [...comp.listings].sort((a, b) => a.priceCents - b.priceCents) : [];
  const lowest = c.length ? c[0].priceCents : null, second = c.length > 1 ? c[1].priceCents : null;
  const med = !hasSales ? null : comp ? Math.min(st.est, salesTarget(st, float, comp.tolerance)) : st.est;
  // Preço-alvo conservador: 1 centavo abaixo do menor anúncio parecido, sem passar do preço das vendas.
  const ask = lowest === null ? null : Math.max(1, lowest - 1);
  const target = ask === null ? med : med === null ? ask : Math.min(med, ask);
  const share = hasSales ? st.raw.filter((p) => p >= target).length / st.raw.length : 1;
  return {
    status: 'ok', targetCents: target, basis: target === ask ? 'ask' : 'sales', lowestCents: lowest, secondCents: second, salesCents: med,
    tolerance: comp ? comp.tolerance : null, count: c.length, capped, noAsk: !comp, isolated: second !== null && lowest < 0.85 * second,
    liq: score({ perDay: st ? st.perDay : null, depth: depth.listings, comparables: c, targetCents: target, share })
  };
}
