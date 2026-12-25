// Service worker: único lugar que lê a API Key e fala com o CSFloat.
import { lookup, peekAll, testKey, quota } from './lookup.js';
import { getFx } from './fx.js';

// A API Key fica em storage.local; restringe o acesso a contextos confiáveis
// (service worker e páginas da extensão) — content scripts NÃO conseguem lê-la.
try { chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }); } catch { /* versões antigas */ }

function fromDashSkins(sender) {
  try {
    const host = new URL(sender.url || sender.tab?.url || '').hostname;
    return !!sender.tab && /(^|\.)dashskins\.(gg|com|com\.br)$/.test(host);
  } catch { return false; }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (msg?.type === 'FF_LOOKUP' && fromDashSkins(sender)) {
    lookup(msg.payload).then(sendResponse, () => sendResponse({ status: 'error', message: 'Erro interno' }));
    return true;
  }
  if (msg?.type === 'FF_PEEK' && fromDashSkins(sender) && Array.isArray(msg.payloads) && msg.payloads.length <= 200) {
    peekAll(msg.payloads).then(sendResponse, () => sendResponse(null));
    return true;
  }
  if (msg?.type === 'FF_FX') {
    getFx().then(sendResponse, () => sendResponse(null));
    return true;
  }
  if (msg?.type === 'FF_TEST_KEY' && !fromDashSkins(sender)) {
    testKey().then(sendResponse, () => sendResponse({ ok: false, message: 'Erro interno' }));
    return true;
  }
  if (msg?.type === 'FF_QUOTA' && !fromDashSkins(sender)) {
    quota().then(sendResponse, () => sendResponse(null));
    return true;
  }
  return false;
});
