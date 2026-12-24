import { getSettings, saveSettings, sanitize } from '../background/settings.js';

const $ = (id) => document.getElementById(id);
const clock = (ts) => new Date(ts).toLocaleTimeString('pt-BR');
function showQuota(q) {
  if (!q) { $('quota').textContent = '—'; return; }
  const parts = [];
  parts.push(q.limit ? `restam ${q.remaining ?? '?'} de ${q.limit}` : 'o CSFloat não informou o limite');
  if (q.resetAt) parts.push('renova às ' + clock(q.resetAt));
  parts.push(`${q.usedLastHour} requisição(ões) na última hora`);
  if (q.pausedUntil) parts.push('PAUSADO até ' + clock(q.pausedUntil));
  $('quota').textContent = parts.join(' · ');
}
async function showFx() {
  try {
    const f = await chrome.runtime.sendMessage({ type: 'FF_FX' });
    $('fxState').textContent = f ? `Câmbio em uso: R$ ${f.rate.toFixed(4).replace('.', ',')} por US$ · ${f.source}` + (f.markupPct ? ` · ágio ${f.markupPct}%` : '') : 'Câmbio indisponível.';
  } catch { $('fxState').textContent = '—'; }
}
const msg = (t, bad) => { $('msg').textContent = t; $('msg').style.color = bad ? '#ef4444' : ''; };

async function refreshKeyState() {
  const { ffApiKey } = await chrome.storage.local.get('ffApiKey');
  $('keyState').textContent = ffApiKey ? 'Chave salva ✓ (oculta)' : 'Nenhuma chave salva.';
  $('apiKey').value = '';
  $('apiKey').placeholder = ffApiKey ? '•••••••• (cole outra para substituir)' : 'Cole sua chave aqui';
}

async function init() {
  const s = await getSettings();
  $('enabled').checked = s.enabled;
  $('onlyPositive').checked = s.onlyPositive;
  $('debug').checked = s.debug;
  $('maxConcurrent').value = s.maxConcurrent;
  $('cacheMinutes').value = s.cacheMinutes;
  $('maxTolerance').value = s.maxTolerance;
  $('maxRequestsPerHour').value = s.maxRequestsPerHour;
  $('fxMode').value = s.fxMode; $('fxManual').value = s.fxManual; $('fxMarkupPct').value = s.fxMarkupPct;
  $('customCardSelector').value = s.customCardSelector;
  await refreshKeyState();
  showFx();
  try { showQuota(await chrome.runtime.sendMessage({ type: 'FF_QUOTA' })); } catch { /* ignore */ }

  const save = async () => {
    const next = sanitize({
      enabled: $('enabled').checked, onlyPositive: $('onlyPositive').checked, debug: $('debug').checked,
      maxConcurrent: $('maxConcurrent').value, cacheMinutes: $('cacheMinutes').value,
      maxTolerance: $('maxTolerance').value, maxRequestsPerHour: $('maxRequestsPerHour').value,
      fxMode: $('fxMode').value, fxManual: $('fxManual').value, fxMarkupPct: $('fxMarkupPct').value, customCardSelector: $('customCardSelector').value.trim()
    });
    await saveSettings(next);
    $('maxConcurrent').value = next.maxConcurrent; $('cacheMinutes').value = next.cacheMinutes; $('maxTolerance').value = next.maxTolerance; $('maxRequestsPerHour').value = next.maxRequestsPerHour;
    $('fxManual').value = next.fxManual; $('fxMarkupPct').value = next.fxMarkupPct; showFx();
    msg('Configurações salvas.');
  };
  for (const id of ['enabled', 'onlyPositive', 'debug', 'maxConcurrent', 'cacheMinutes', 'maxTolerance', 'maxRequestsPerHour', 'fxMode', 'fxManual', 'fxMarkupPct', 'customCardSelector']) {
    $(id).addEventListener('change', save);
  }

  $('saveKey').addEventListener('click', async () => {
    const key = $('apiKey').value.trim();
    if (!key) return msg('Cole a chave antes de salvar.', true);
    await chrome.storage.local.set({ ffApiKey: key });
    await saveSettings({ keyUpdatedAt: Date.now() }); // avisa as abas abertas (valor não sensível)
    await refreshKeyState();
    msg('Chave salva.');
  });
  $('removeKey').addEventListener('click', async () => {
    await chrome.storage.local.remove('ffApiKey');
    await saveSettings({ keyUpdatedAt: Date.now() });
    await refreshKeyState();
    msg('Chave removida.');
  });
  $('testKey').addEventListener('click', async () => {
    msg('Testando…');
    try {
      const r = await chrome.runtime.sendMessage({ type: 'FF_TEST_KEY' });
      msg(r?.message || 'Sem resposta.', !r?.ok);
      showQuota(r?.quota);
    } catch { msg('Falha ao falar com a extensão.', true); }
  });
}
init();
