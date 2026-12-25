// Respostas do CSFloat guardadas em chrome.storage.local, uma chave por faca: sobrevivem ao service worker dormir e ao
// fechar o navegador, e salvar uma faca não regrava as outras. Só dados públicos (nunca a API Key).
// t = de quando são os dados (o CSFloat pode responder com uma cópia guardada por ele); f = quando foram buscados.
// Quem lê decide se a idade serve: prejuízo folgado aceita dado antigo, lucro não.
const KEY_RE = /^[sl]8\|/;
const MAX_AGE_MS = 72 * 3600e3;
const MAX_ENTRIES = 3000;        // ~2 KB cada; storage.local tem 10 MB
const CLEAN_EVERY_MS = 6 * 3600e3;
const mem = new Map(), dirty = new Set();
let timer = null;

// Traz várias chaves de uma vez (uma página inteira de cards).
export async function cachePreload(keys) {
  const missing = [...new Set(keys)].filter((k) => !mem.has(k));
  if (!missing.length) return;
  try {
    const o = await chrome.storage.local.get(missing);
    for (const k of missing) if (!mem.has(k)) mem.set(k, o[k] ?? null);
  } catch { /* sem storage: segue só em memória */ }
}

export async function cacheGet(key) {
  if (!mem.has(key)) await cachePreload([key]);
  const e = mem.get(key);
  return e && Date.now() - e.t <= MAX_AGE_MS && e.f <= Date.now() + 60e3 ? e : undefined;
}

export function cacheSet(key, v, t = Date.now()) {
  mem.set(key, { t, f: Date.now(), v });
  dirty.add(key);
  timer ??= setTimeout(flush, 250);
}

async function flush() {
  timer = null;
  const o = {};
  for (const k of dirty) o[k] = mem.get(k);
  dirty.clear();
  try { await chrome.storage.local.set(o); } catch { await clean(MAX_ENTRIES / 2).catch(() => {}); } // sem espaço: libera os antigos
  try {
    const { ffClean } = await chrome.storage.local.get('ffClean');
    if (!(Date.now() - ffClean < CLEAN_EVERY_MS)) await clean(MAX_ENTRIES);
  } catch { /* tenta na próxima gravação */ }
}

export async function clean(max) {
  await chrome.storage.local.set({ ffClean: Date.now() });
  const all = await chrome.storage.local.get(null), now = Date.now();
  const at = (e) => (e.f > now + 60e3 ? 0 : e.f); // data no futuro: gravada com o relógio adiantado
  const entries = Object.entries(all).filter(([k]) => KEY_RE.test(k)).sort((a, b) => at(b[1]) - at(a[1]));
  const drop = entries.filter(([, e], i) => i >= max || now - e.t > MAX_AGE_MS || e.f > now + 60e3).map(([k]) => k).filter((k) => !((mem.get(k)?.f ?? 0) > all[k].f));
  if ('ffCache' in all) drop.push('ffCache'); // formato até a v0.7
  if (drop.length) await chrome.storage.local.remove(drop);
  for (const k of drop) mem.delete(k);
}

export function _resetForTests() { mem.clear(); dirty.clear(); clearTimeout(timer); timer = null; }
export const _flushForTests = flush;
