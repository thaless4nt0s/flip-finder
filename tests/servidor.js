// Servidor SÓ para teste local (127.0.0.1): entrega os scripts da extensão e responde às mensagens que ela mandaria ao
// service worker, usando os módulos reais de background/. A chave do CSFloat fica neste processo e nunca vai para a página.
import http from 'node:http';
import fs from 'node:fs';
import './setup.js';
import { apiKey } from './chave.js';
const fake = process.argv.includes('--falso'), usage = fake ? (await import('./csfloat-falso.js')).usage : null;
const { lookup, peekAll, quota } = await import('../background/lookup.js');
const { getFx } = await import('../background/fx.js');
const key = fake ? 'teste' : apiKey();
await chrome.storage.local.set({ ffApiKey: key });
const ORDER = ['constants', 'knives', 'identity', 'calc', 'parser', 'naming', 'ui', 'scheduler', 'main'];
const ORIGINS = new Set(['http://127.0.0.1:8765', 'http://localhost:8765']);
const mock = `globalThis.chrome={storage:{sync:{get:async()=>({ffSettings:globalThis.__cfg||{}})},onChanged:{addListener(){}}},runtime:{id:'t',onMessage:{addListener(f){globalThis.__diag=()=>new Promise(r=>f({type:'FF_DIAG'},{id:'t'},r))}},sendMessage:(m)=>fetch('/msg',{method:'POST',body:JSON.stringify(m)}).then(r=>r.json())}};`;
http.createServer(async (req, res) => {
  const o = req.headers.origin;
  if (o && !ORIGINS.has(o)) { res.writeHead(403); return res.end(); }
  if (o) { res.setHeader('Access-Control-Allow-Origin', o); }
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.url === '/bundle.js') {
    res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
    return res.end(mock + ORDER.map((f) => fs.readFileSync(new URL(`../content/${f}.js`, import.meta.url), 'utf8') + (f === 'constants' ? "\n__FF.site='br';" : '')).join('\n'));
  }
  if (req.url === '/msg' && req.method === 'POST') {
    let b = ''; for await (const c of req) b += c;
    const m = JSON.parse(b), t = Date.now();
    const r = m.type === 'FF_LOOKUP' ? await lookup(m.payload) : m.type === 'FF_PEEK' ? await peekAll(m.payloads) : m.type === 'USO' ? usage : m.type === 'FF_FX' ? await getFx() : m.type === 'FF_QUOTA' ? await quota() : null;
    if (m.type === 'FF_LOOKUP') console.log(`${m.payload.mode.padEnd(6)} ${m.payload.mhn} ${r.status}${r.candidate ? ' candidata' : ''} ${r.targetCents ?? r.message ?? ''} ${Date.now() - t}ms`);
    res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(r));
  }
  const st = req.url.match(/^\/(settings\/settings\.(html|css|js)|background\/settings\.js)$/);
  if (st) { // tela de configurações, com chrome.* simulado
    res.setHeader('Content-Type', (st[1].endsWith('js') ? 'text/javascript' : st[1].endsWith('css') ? 'text/css' : 'text/html') + '; charset=utf-8');
    const area = `(()=>{const m={};return{get:async k=>k in m?{[k]:m[k]}:{},set:async o=>{Object.assign(m,o)},remove:async k=>{delete m[k]}}})()`;
    return res.end(fs.readFileSync(new URL('../' + st[1], import.meta.url), 'utf8').replace('<body>', `<body><script>${mock}chrome.storage.local=${area};chrome.storage.sync=${area};</script>`));
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(fs.readFileSync(new URL('./pagina.html', import.meta.url)));
}).listen(8765, '127.0.0.1', () => console.log('pronto em http://127.0.0.1:8765'));
