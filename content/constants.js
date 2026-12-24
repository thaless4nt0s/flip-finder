// Namespace compartilhado entre os content scripts (mesmo "isolated world").
(function () {
  'use strict';
  const FF = (globalThis.__FF = globalThis.__FF || {});
  FF.VERSION = '0.4.0';
  FF.EXTERIOR_NAMES = {
    FN: 'Factory New', MW: 'Minimal Wear', FT: 'Field-Tested', WW: 'Well-Worn', BS: 'Battle-Scarred'
  };
  // Mantenha em sincronia com background/settings.js
  FF.DEFAULTS = {
    enabled: true, maxConcurrent: 2, cacheMinutes: 60, maxRequestsPerHour: 150, maxTolerance: 0.08,
    onlyPositive: false, debug: false, customCardSelector: '', keyUpdatedAt: 0,
    fxMode: 'auto', fxManual: 5.5, fxMarkupPct: 0
  };
  // Qual site estamos: 'br' = dashskins.com.br (preços em R$), 'gg' = dashskins.gg / .com (preços em US$).
  FF.site = /(^|\.)dashskins\.com\.br$/.test(globalThis.location ? location.hostname : '') ? 'br' : 'gg';
  FF.settings = { ...FF.DEFAULTS };
  FF.log = function (...a) { if (FF.settings.debug) console.debug('[CS2 Flip Finder]', ...a); };
})();
