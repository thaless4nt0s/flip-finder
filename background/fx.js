// Câmbio R$ por US$ para a DashSkins .com.br (o CSFloat cobra em dólar).
// Automático: AwesomeAPI (https://economia.awesomeapi.com.br/json/last/USD-BRL, campo USDBRL.bid), com cache de 1 h.
// Se falhar, usa o último valor automático e, sem ele, o valor manual. O "ágio" cobre spread/IOF/taxas ao carregar dólar.
import { getSettings } from './settings.js';

const FX_URL = 'https://economia.awesomeapi.com.br/json/last/USD-BRL';
const KEY = 'ffFx';
const TTL_MS = 3600_000;

async function fetchAuto() {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(FX_URL, { credentials: 'omit', cache: 'no-store', signal: ctrl.signal });
    if (!res.ok) return null;
    const rate = Number((await res.json())?.USDBRL?.bid);
    return Number.isFinite(rate) && rate > 2 && rate < 20 ? rate : null; // sanidade
  } catch { return null; } finally { clearTimeout(t); }
}

export async function getFx() {
  const s = await getSettings();
  let base = null, source = 'manual', at = null;
  if (s.fxMode === 'auto') {
    let c; try { c = (await chrome.storage.local.get(KEY))[KEY]; } catch { /* ignore */ }
    if (c && Date.now() - c.at < TTL_MS) { base = c.rate; source = 'automático'; at = c.at; }
    else {
      const r = await fetchAuto();
      if (r) { base = r; source = 'automático'; at = Date.now(); try { await chrome.storage.local.set({ [KEY]: { rate: r, at } }); } catch { /* ignore */ } }
      else if (c) { base = c.rate; source = 'automático (desatualizado)'; at = c.at; }
    }
  }
  if (!base) { base = s.fxManual; source = s.fxMode === 'auto' ? 'manual (automático indisponível)' : 'manual'; at = null; }
  return { rate: base * (1 + s.fxMarkupPct / 100), base, markupPct: s.fxMarkupPct, source, at };
}
