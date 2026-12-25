// Dicionário imagem -> paint_index, aprendido com as vendas e os anúncios do CSFloat (dado público, não expira).
const KEY = 'ffIcons';
let mem = null;
async function load() {
  if (!mem) { try { mem = (await chrome.storage.local.get(KEY))[KEY] || {}; } catch { mem = {}; } }
  return mem;
}
const id = (icon) => icon.slice(-48); // o começo é igual em todas as facas
export const icons = {
  async get(icon) { return (await load())[id(icon)] || null; },
  async learn(listings) {
    const m = await load(); let changed = false;
    for (const l of listings) if (l.icon && l.paintIndex && m[id(l.icon)] !== l.paintIndex) { m[id(l.icon)] = l.paintIndex; changed = true; }
    if (changed) { try { await chrome.storage.local.set({ [KEY]: m }); } catch { /* segue em memória */ } }
  }
};
