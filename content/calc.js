// Cálculos financeiros (ROI bruto, sem taxas). Usa centavos inteiros para evitar erros de ponto flutuante.
//   Diferença = Preço CSFloat - Preço DashSkins
//   ROI       = (CSFloat - DashSkins) / DashSkins * 100
// Só o preço ATUAL da skin entra aqui; preço anterior/desconto/stickers nunca chegam a este módulo.
(function () {
  'use strict';
  const FF = globalThis.__FF;
  const toCents = (v) => Math.round(v * 100);

  FF.calc = {
    compute(dashPrice, csfPrice) {
      const d = toCents(dashPrice), c = toCents(csfPrice);
      return {
        diff: (c - d) / 100,
        roi: d > 0 ? ((c - d) / d) * 100 : null
      };
    }
  };
})();
