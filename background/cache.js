// Cache em memória espelhado em chrome.storage.local: sobrevive ao service worker dormir E ao fechar o
// Chrome (útil com validade de 1 h, já que o mercado muda devagar e a cota da API é limitada).
// Guarda só dados públicos de anúncios (nunca a API Key). O TTL é informado na leitura, então mudar a
// configuração vale imediatamente.
const STORE_KEY = 'ffCache';
const MAX_ENTRIES = 1500;
const MAX_AGE_MS = 24 * 3600_000;   // nada é guardado por mais de 24 h
const MAX_BYTES = 6_000_000;        // storage.local tem ~10 MB
const mem = new Map();
let loading = null;
let timer = null;

function load() {
  return (loading ??= (async () => {
    try {
      const o = await chrome.storage.local.get(STORE_KEY);
      for (const [k, v] of Object.entries(o[STORE_KEY] || {})) if (!mem.has(k)) mem.set(k, v);
    } catch { /* sem storage: segue só em memória */ }
  })());
}

export async function cacheGet(key, ttlMs) {
  await load();
  const e = mem.get(key);
  if (!e) return undefined;
  if (Date.now() - e.t > ttlMs) { mem.delete(key); return undefined; }
  return e.v;
}

export async function cacheSet(key, value) {
  await load();
  mem.set(key, { t: Date.now(), v: value });
  schedulePersist();
}

function prune() {
  const now = Date.now();
  for (const [k, e] of mem) if (now - e.t > MAX_AGE_MS) mem.delete(k);
  const dropOldest = (n) => { for (const [k] of [...mem.entries()].sort((a, b) => a[1].t - b[1].t).slice(0, n)) mem.delete(k); };
  if (mem.size > MAX_ENTRIES) dropOldest(mem.size - MAX_ENTRIES);
  let json = JSON.stringify(Object.fromEntries(mem));
  while (json.length > MAX_BYTES && mem.size > 10) { dropOldest(Math.ceil(mem.size * 0.2)); json = JSON.stringify(Object.fromEntries(mem)); }
}

function schedulePersist() {
  if (timer) return;
  timer = setTimeout(async () => {
    timer = null;
    prune();
    try { await chrome.storage.local.set({ [STORE_KEY]: Object.fromEntries(mem) }); } catch { /* ignore */ }
  }, 1500);
}

export function _clearForTests() { mem.clear(); loading = null; }
