// Configurações. Tudo, exceto a API Key, fica em chrome.storage.sync (não sensível).
// A API Key fica SOMENTE em chrome.storage.local e é lida apenas pelo service worker.
// Mantenha DEFAULTS em sincronia com content/constants.js.
export const DEFAULTS = {
  enabled: true,
  onlyKnives: true,      // ignora cards que não são faca (economiza cota)
  maxConcurrent: 2,      // consultas de anúncios ao mesmo tempo (1..3)
  cacheMinutes: 4320,    // prazo máximo para reaproveitar dados de facas longe de dar lucro (perto do lucro: 1 h)
  maxRequestsPerHour: 150, // teto do uso AUTOMÁTICO de anúncios por hora; o CSFloat permite 200, o resto fica para os cliques
  maxTolerance: 0.08,    // limite máximo de ± float (0.005..0.080)
  onlyPositive: false,   // mostrar só cards com lucro
  showSummary: true,     // resumo da página no canto da tela
  debug: false,
  fxMode: 'auto',        // câmbio USD→BRL para a DashSkins .com.br: 'auto' (AwesomeAPI) ou 'manual'
  fxManual: 5.65,        // cotação manual (R$ por US$); também é o plano B se o automático falhar
  fxSpreadPct: 0,        // quanto o câmbio que VOCÊ recebe no saque é pior que o comercial, em %
  saleFeePct: 2,         // CSFloat: taxa de venda (FAQ, 23/12/2026)
  withdrawFeePct: 2.5,   // CSFloat: saque; cai para 2 / 1,5 / 1 / 0,5 % conforme o volume vendido
  conversionFeePct: 1,   // CSFloat: 0,6–1 % quando o saque não é em dólar
  iofPct: 0.38,          // suposição: confirme com seu banco
  buyFeePct: 0,          // custo extra ao comprar no DashSkins, se houver
  useSales: true,        // histórico de vendas do CSFloat (endpoint não documentado)
  minProfit: 20,         // lucro mínimo, na moeda do card
  minRoiPct: 2,
  minLiquidity: 40,      // nota de liquidez mínima (0–100)
  customCardSelector: '',// avançado: seletor CSS dos cards, se o automático falhar
  keyUpdatedAt: 0,       // carimbo (não sensível) para avisar os content scripts
  cfgV: 8                // versão do formato, para atualizar padrões antigos
};

const clamp = (n, lo, hi, fallback) => {
  n = Number(n);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

export function sanitize(s = {}) {
  const o = { ...DEFAULTS, ...s };
  o.enabled = !!o.enabled;
  o.onlyKnives = !!o.onlyKnives;
  o.useSales = !!o.useSales;
  o.onlyPositive = !!o.onlyPositive;
  o.showSummary = !!o.showSummary;
  o.debug = !!o.debug;
  o.maxConcurrent = Math.round(clamp(o.maxConcurrent, 1, 3, DEFAULTS.maxConcurrent));
  o.cacheMinutes = clamp(o.cacheMinutes, 1, 4320, DEFAULTS.cacheMinutes);
  o.maxRequestsPerHour = Math.round(clamp(o.maxRequestsPerHour, 20, 190, DEFAULTS.maxRequestsPerHour));
  o.maxTolerance = Math.round(clamp(o.maxTolerance, 0.005, 0.08, DEFAULTS.maxTolerance) * 1000) / 1000;
  o.fxMode = o.fxMode === 'manual' ? 'manual' : 'auto';
  o.fxManual = clamp(o.fxManual, 1, 30, DEFAULTS.fxManual);
  for (const [k, hi] of [['fxSpreadPct', 30], ['saleFeePct', 50], ['withdrawFeePct', 50], ['conversionFeePct', 50], ['iofPct', 50], ['buyFeePct', 50], ['minProfit', 1e6], ['minRoiPct', 1000], ['minLiquidity', 100]]) {
    o[k] = clamp(o[k], 0, hi, DEFAULTS[k]);
  }
  o.customCardSelector = String(o.customCardSelector || '').slice(0, 300);
  return o;
}

// Quem salvou as configurações com os padrões antigos passa para os novos; valores escolhidos à mão ficam.
export function migrate(s) {
  if (!s || s.cfgV >= 8) return s;
  const o = { ...s, cfgV: 8 };
  if ([60, 720].includes(o.cacheMinutes)) delete o.cacheMinutes;
  if (o.maxRequestsPerHour === 190) delete o.maxRequestsPerHour;
  return o;
}

export async function getSettings() {
  const { ffSettings } = await chrome.storage.sync.get('ffSettings');
  return sanitize(migrate(ffSettings));
}

export async function saveSettings(patch) {
  const cur = await getSettings();
  const next = sanitize({ ...cur, ...patch });
  await chrome.storage.sync.set({ ffSettings: next });
  return next;
}

export async function getApiKey() {
  const { ffApiKey } = await chrome.storage.local.get('ffApiKey');
  return typeof ffApiKey === 'string' ? ffApiKey : '';
}
