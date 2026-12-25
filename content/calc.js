// Lucro LÍQUIDO:
//   custo    = preço DashSkins × (1 + taxa de compra)
//   recebido = (alvo − taxa de venda, arredondada p/ cima no centavo) × (1 − saque − conversão)
//              × câmbio × (1 − spread) × (1 − IOF)
//   lucro    = recebido − custo        ROI = lucro / custo
// Resultado na moeda do card (R$ no .com.br; US$ no .gg, onde câmbio = 1).
(function () {
  'use strict';
  const FF = globalThis.__FF;
  const r2 = (v) => Math.round(v * 100) / 100;

  function compute(price, targetCents, rate, s) {
    const cost = price * (1 + s.buyFeePct / 100);
    const fee = Math.ceil(targetCents * s.saleFeePct / 100 - 1e-9);
    const keep = (1 - (s.withdrawFeePct + s.conversionFeePct) / 100) * rate * (1 - s.fxSpreadPct / 100) * (1 - s.iofPct / 100);
    const net = (targetCents - fee) / 100 * keep;
    return { cost: r2(cost), net: r2(net), profit: r2(net - cost), roi: cost > 0 ? r2((net - cost) / cost * 100) : null,
      breakevenUsd: r2(cost / (keep * (1 - s.saleFeePct / 100))) };
  }

  // Veredito do selo. Verde só quando nada precisa de conferência.
  function verdict(m, money, s, extra) {
    const reasons = [];
    if (money.profit <= 0) return { tone: 'neg', text: 'Prejuízo depois das taxas.', reasons };
    if (money.profit < s.minProfit || money.roi < s.minRoiPct) return { tone: 'neu', text: 'Lucro abaixo do mínimo configurado.', reasons };
    if (extra.priceSuspect) reasons.push('preço lido do card não bate com o desconto exibido');
    if (m.liq.score < s.minLiquidity) reasons.push(`liquidez baixa (${Math.round(m.liq.score)})`);
    if (m.liq.partial) reasons.push('sem histórico de vendas');
    else if (m.compSales < 3) reasons.push(`só ${m.compSales} venda(s) com float parecido: ` + (m.medianCents ? 'usei a mediana de todas as vendas desta faca' : 'preço-alvo vem dos anúncios'));
    if (extra.seedCritical) reasons.push('preço depende do padrão (seed), que não foi comparado');
    if (extra.noFloat) reasons.push('card sem float: comparado com o mais barato do desgaste');
    if (m.isolated) reasons.push('menor anúncio muito abaixo do 2º');
    if (money.roi >= 60) reasons.push('ROI alto demais: confira se é o mesmo item');
    return reasons.length ? { tone: 'warn', text: 'Dá lucro, mas confira antes.', reasons } : { tone: 'pos', text: 'Oportunidade.', reasons };
  }

  FF.calc = { compute, verdict };
})();
