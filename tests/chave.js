// Chave do CSFloat para os testes que usam a API real: variável CSFLOAT_API_KEY ou arquivo .env na raiz (fora do git).
import fs from 'node:fs';
export function apiKey() {
  let key = process.env.CSFLOAT_API_KEY;
  if (!key) { try { key = fs.readFileSync(new URL('../.env', import.meta.url), 'utf8').match(/^CSFLOAT_API_KEY=(\S+)/m)?.[1]; } catch { /* sem .env */ } }
  if (!key) { console.error('Defina CSFLOAT_API_KEY (variável de ambiente ou arquivo .env na raiz).'); process.exit(2); }
  return key;
}
