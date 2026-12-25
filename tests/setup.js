// Ambiente mínimo para rodar os módulos da extensão no Node: chrome.storage em memória e content scripts.
import fs from 'node:fs';
import vm from 'node:vm';
const area = () => { const m = {}; return { data: m, get: async (k) => { const o = {}; for (const x of k === null ? Object.keys(m) : [].concat(k)) if (x in m) o[x] = structuredClone(m[x]); return o; }, set: async (o) => { Object.assign(m, structuredClone(o)); }, remove: async (k) => { for (const x of [].concat(k)) delete m[x]; } }; };
globalThis.chrome = { storage: { local: area(), sync: area() } };
globalThis.__FF = {};
for (const f of ['constants', 'knives', 'identity', 'calc', 'naming']) vm.runInThisContext(fs.readFileSync(new URL(`../content/${f}.js`, import.meta.url), 'utf8'));
export const FF = globalThis.__FF;
