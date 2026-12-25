// CSFloat de mentira para a página simulada (node tests/servidor.js --falso): sem chave, sem internet, sem gastar cota.
// Preços próximos dos vistos em 25/12/2026, com a espera típica de 240 ms por consulta.
const USD = { 'Paracord Knife | Crimson Web': 73, 'Talon Knife | Urban Masked': 200, 'Falchion Knife | Tiger Tooth': 128, 'Gut Knife | Gamma Doppler': 126, 'Bowie Knife | Marble Fade': 116,
  'Shadow Daggers | Gamma Doppler': 71, 'Talon Knife | Fade': 735, 'Butterfly Knife | Freehand': 492, 'Survival Knife | Doppler': 190, Karambit: 801 };
const price = (m) => Math.round(100 * (Object.entries(USD).find(([k]) => m.includes(k))?.[1] ?? 100));
const real = globalThis.fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms));
let left = 200; const resetAt = Math.floor(Date.now() / 1000) + 3000;
export const usage = { anuncios: 0, vendas: 0 };
globalThis.fetch = async (u, o) => {
  u = new URL(u);
  if (u.hostname.endsWith('awesomeapi.com.br')) return new Response(JSON.stringify({ USDBRL: { bid: '5.6487' } }));
  if (!u.hostname.endsWith('csfloat.com')) return real(u, o);
  await wait(240);
  if (u.pathname.includes('/history/')) {
    usage.vendas++;
    const m = decodeURIComponent(u.pathname.split('/')[4]), c = price(m), pi = Number(u.searchParams.get('paint_index')) || null, slow = m.includes('Urban Masked');
    return new Response(JSON.stringify(Array.from({ length: 40 }, (_, i) => ({ price: Math.round(c * (0.97 + (i * 7 % 10) / 150)), sold_at: new Date(Date.now() - i * (slow ? 90 : 9) * 3600e3).toISOString(),
      item: { float_value: 0.005 + (i % 20) * 0.02, paint_index: pi ?? 420, icon_url: pi ? null : 'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL6kJ_m-B1Y7vyne5tsLc-XAXeAzetkj_FhTjq2xiIrujqNjsH_IHmVbw4gDpIlF7Nb5kO4k9CzZr_q5FbaiopNyyqoii0cvSZjsOcKT-N7rcPcFrXZ' } }))), { headers: { 'cf-cache-status': 'HIT' } });
  }
  usage.anuncios++; left--;
  const m = u.searchParams.get('market_hash_name'), c = price(m);
  return new Response(JSON.stringify({ data: Array.from({ length: 30 }, (_, i) => ({ id: i, price: Math.round(c * 1.02) + i * 60, item: { market_hash_name: m, float_value: 0.004 + i * 0.012 } })) }),
    { headers: { 'x-ratelimit-limit': '200', 'x-ratelimit-remaining': String(left), 'x-ratelimit-reset': String(resetAt) } });
};
