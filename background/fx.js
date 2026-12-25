// Câmbio R$ por US$ para a DashSkins .com.br (o CSFloat cobra em dólar).
// Automático: AwesomeAPI (https://economia.awesomeapi.com.br/json/last/USD-BRL, campo USDBRL.bid), com cache de 1 h.
// Se falhar, usa o último valor automático e, sem ele, o valor manual. Spread e IOF entram no cálculo do lucro (content/calc.js).
import { getSettings } from './settings.js';

const FX_URL = 'https://economia.awesomeapi.com.br/json/last/USD-BRL';
const KEY = 'ffFx';
const TTL_MS = 3600_000;

async function fetchAuto(ms) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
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
    if (c && Math.abs(Date.now() - c.at) < TTL_MS) { base = c.rate; source = 'automático'; at = c.at; }
    else {
      const r = await fetchAuto(c ? 2000 : 8000); // com cotação guardada, não segura a página
      if (r) { base = r; source = 'automático'; at = Date.now(); try { await chrome.storage.local.set({ [KEY]: { rate: r, at } }); } catch { /* ignore */ } }
      else if (c) { base = c.rate; source = 'automático (desatualizado)'; at = c.at; }
    }
  }
  if (!base) { base = s.fxManual; source = s.fxMode === 'auto' ? 'manual (automático indisponível)' : 'manual'; at = null; }
  // Um erro de 2% no câmbio já come o lucro mínimo: com câmbio velho ou de reserva o selo não fica verde.
  const ok = s.fxMode !== 'auto' || (at !== null && Date.now() - at < 6 * 3600e3);
  return { rate: base, source, at, ok };
}
