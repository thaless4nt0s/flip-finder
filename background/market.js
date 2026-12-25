// Mercado do CSFloat para um item: comparáveis, preço-alvo e liquidez. Não depende do preço do DashSkins,
// então o resultado é compartilhado (cache) entre cards da mesma faca/fase.
//
// Economia de cota: 1 consulta traz os 50 anúncios mais baratos da mesma faca/fase; a faixa de float é
// escolhida dentro deles. Só se nenhum estiver na tolerância é que o Float Smart consulta a API de novo.
import { buildSteps, floatSmart } from './floatsmart.js';
import { salesStats, score } from './liquidity.js';

export const DEPTH_LIMIT = 50;
const RARE_PHASES = '415,416,417,568,617,619'; // Ruby, Sapphire, Black Pearl, Emerald

export function pickByFloat(listings, float, maxTol) {
  for (const tol of buildSteps(maxTol)) {
    const inR = listings.filter((l) => Math.abs(l.float - float) <= tol + 1e-9);
    if (inR.length) return { listings: inR, tolerance: tol };
  }
  return null;
}

const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Descobre a fase pela imagem do card: cada fase tem uma imagem própria, igual nos dois sites.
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

export async function analyze({ float, vanilla, paintIndex, maxTol, listings, sales }) {
  const depth = await listings({ paintIndex, limit: DEPTH_LIMIT, sort: 'lowest_price' });
  if (!depth.listings.length) return { status: 'none' };
  const useFloat = !vanilla && float !== null;
  let comp = null;
  if (!useFloat) comp = { listings: depth.listings, tolerance: null };
  else {
    comp = pickByFloat(depth.listings, float, maxTol);
    if (!comp && depth.rawCount >= DEPTH_LIMIT) {
      const r = await floatSmart({ float, maxTol, query: ({ min, max, limit, sort }) => listings({ paintIndex, minFloat: min, maxFloat: max, limit, sort }) });
      if (r.found) comp = { listings: r.all, tolerance: r.tolerance };
    }
  }
  if (!comp) return { status: 'none', tolerance: maxTol };
  const c = [...comp.listings].sort((a, b) => a.priceCents - b.priceCents);
  const lowest = c[0].priceCents, second = c[1] ? c[1].priceCents : null;

  const hist = await sales(); // null = histórico desligado ou indisponível
  let perDay = null, med = null, compSales = 0;
  if (hist) {
    const st = salesStats(hist);
    perDay = st.perDay;
    const near = comp.tolerance === null ? st.recent : st.recent.filter((s) => s.float !== null && Math.abs(s.float - float) <= comp.tolerance + 1e-9);
    compSales = near.length;
    // Poucas vendas com float parecido: usa todas as vendas da mesma faca/fase. Sem isso, um único anúncio caro
    // viraria preço-alvo e mostraria lucro que não existe.
    const base = compSales >= 3 ? near : st.recent;
    if (base.length >= 3) med = Math.floor(median(base.map((s) => s.priceCents)));
  }
  // Preço-alvo conservador: 1 centavo abaixo do menor anúncio, sem passar da mediana das vendas parecidas.
  const ask = Math.max(1, lowest - 1);
  const target = med !== null && med < ask ? med : ask;
  return {
    status: 'ok', targetCents: target, basis: target === ask ? 'ask' : 'sales', lowestCents: lowest, secondCents: second,
    medianCents: med, compSales, tolerance: comp.tolerance, csfFloat: c[0].float, count: c.length,
    capped: depth.rawCount >= DEPTH_LIMIT, isolated: second !== null && lowest < 0.85 * second,
    liq: score({ perDay, depth: depth.listings, comparables: c, targetCents: target }), at: Date.now()
  };
}
