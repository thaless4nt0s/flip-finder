// Configurações. Tudo, exceto a API Key, fica em chrome.storage.sync (não sensível).
// A API Key fica SOMENTE em chrome.storage.local e é lida apenas pelo service worker.
// Mantenha DEFAULTS em sincronia com content/constants.js.
export const DEFAULTS = {
  enabled: true,
  maxConcurrent: 2,      // consultas HTTP simultâneas ao CSFloat (1..3)
  cacheMinutes: 60,      // validade do cache (a cota da API é o gargalo; o mercado muda devagar)
  maxRequestsPerHour: 150, // trava local de segurança: máx. de requisições HTTP ao CSFloat por hora
  maxTolerance: 0.08,    // limite máximo de ± float (0.005..0.080)
  onlyPositive: false,   // mostrar só ROI positivo
  debug: false,
  fxMode: 'auto',        // câmbio USD→BRL para a DashSkins .com.br: 'auto' (AwesomeAPI) ou 'manual'
  fxManual: 5.5,         // cotação manual (R$ por US$); também é o plano B se o automático falhar
  fxMarkupPct: 0,        // ágio sobre o câmbio (spread/IOF/taxas ao carregar dólar), em %
  customCardSelector: '',// avançado: seletor CSS dos cards, se o automático falhar
  keyUpdatedAt: 0        // carimbo (não sensível) para avisar os content scripts
};

const clamp = (n, lo, hi, fallback) => {
  n = Number(n);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

export function sanitize(s = {}) {
  const o = { ...DEFAULTS, ...s };
  o.enabled = !!o.enabled;
  o.onlyPositive = !!o.onlyPositive;
  o.debug = !!o.debug;
  o.maxConcurrent = Math.round(clamp(o.maxConcurrent, 1, 3, DEFAULTS.maxConcurrent));
  o.cacheMinutes = clamp(o.cacheMinutes, 1, 1440, DEFAULTS.cacheMinutes);
  o.maxRequestsPerHour = Math.round(clamp(o.maxRequestsPerHour, 20, 2000, DEFAULTS.maxRequestsPerHour));
  o.maxTolerance = Math.round(clamp(o.maxTolerance, 0.005, 0.08, DEFAULTS.maxTolerance) * 1000) / 1000;
  o.fxMode = o.fxMode === 'manual' ? 'manual' : 'auto';
  o.fxManual = clamp(o.fxManual, 1, 30, DEFAULTS.fxManual);
  o.fxMarkupPct = clamp(o.fxMarkupPct, 0, 30, 0);
  o.customCardSelector = String(o.customCardSelector || '').slice(0, 300);
  return o;
}

export async function getSettings() {
  const { ffSettings } = await chrome.storage.sync.get('ffSettings');
  return sanitize(ffSettings);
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
