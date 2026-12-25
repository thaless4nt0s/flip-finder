import { getSettings, saveSettings, sanitize } from '../background/settings.js';

const $ = (id) => document.getElementById(id);
const CHECKS = ['enabled', 'onlyKnives', 'onlyPositive', 'showSummary', 'useSales', 'debug'];
const VALUES = ['maxConcurrent', 'cacheMinutes', 'maxTolerance', 'maxRequestsPerHour', 'fxMode', 'fxManual', 'fxSpreadPct', 'saleFeePct', 'withdrawFeePct',
  'conversionFeePct', 'iofPct', 'buyFeePct', 'minProfit', 'minRoiPct', 'minLiquidity', 'customCardSelector'];
function fill(s) { for (const id of CHECKS) $(id).checked = s[id]; for (const id of VALUES) $(id).value = s[id]; }
const clock = (ts) => new Date(ts).toLocaleTimeString('pt-BR');
function showQuota(q) {
  if (!q || !q.listings) { $('quota').textContent = '—'; return; }
  const line = (name, l, unit) => {
    const p = [l.limit && l.remaining !== null ? `restam ${l.remaining} de ${l.limit}` : 'cota ainda não informada'];
    if (l.resetAt) p.push('renova às ' + new Date(l.resetAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));
    p.push(`última hora: ${l.auto} automáticas, ${l.manual} por clique`);
    if (l.pausedUntil) p.push('PAUSADO até ' + clock(l.pausedUntil));
    return `${name} (${unit}): ${p.join(' · ')}`;
  };
  $('quota').textContent = line('Anúncios', q.listings, '200 por hora') + '\n' + line('Vendas', q.sales, '500 por dia');
  $('quota').style.whiteSpace = 'pre-line';
}
async function showFx() {
  try {
    const f = await chrome.runtime.sendMessage({ type: 'FF_FX' });
    $('fxState').textContent = f ? `Câmbio em uso: R$ ${f.rate.toFixed(4).replace('.', ',')} por US$ · ${f.source}` : 'Câmbio indisponível.';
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
  fill(s);
  await refreshKeyState();
  showFx();
  try { showQuota(await chrome.runtime.sendMessage({ type: 'FF_QUOTA' })); } catch { /* ignore */ }

  const save = async () => {
    const patch = {};
    for (const id of CHECKS) patch[id] = $(id).checked;
    for (const id of VALUES) if ($(id).value.trim() !== '' || id === 'customCardSelector') patch[id] = $(id).value.trim();
    const next = sanitize({ ...(await getSettings()), ...patch });
    await saveSettings(next);
    fill(next);
    showFx();
    msg('Configurações salvas.');
  };
  for (const id of [...CHECKS, ...VALUES]) {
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

  $('diag').addEventListener('click', async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const text = await chrome.tabs.sendMessage(tab.id, { type: 'FF_DIAG' });
      await navigator.clipboard.writeText(text);
      msg('Diagnóstico copiado. Confira e cole onde precisar.');
    } catch { msg('Abra a DashSkins nesta aba, recarregue a página e tente de novo.', true); }
  });
}
init();
