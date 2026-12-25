// Contas em dinheiro, na moeda do card (R$ no .com.br; US$ no .gg, onde câmbio = 1). Nada aqui usa a rede.
//   custo    = preço DashSkins × (1 + taxa de compra)
//   recebido = (venda − taxa de venda, arredondada p/ cima no centavo) × (1 − saque − conversão) × câmbio × (1 − spread) × (1 − IOF)
//   lucro    = recebido − custo        ROI = lucro / custo
(function () {
  'use strict';
  const FF = globalThis.__FF;
  const NEAR = 0.12;            // desconto pedido até aqui vale mostrar a oferta no selo
  const SAFE_SHARE = 0.8;       // verde exige que 80% das vendas recentes cubram o custo (nos testes: prejuízo de 4,0% para 1,1%)
  const PAYOUT_DAYS = 8;        // o CSFloat credita ~8 dias depois da entrega (FAQ)
  const r2 = (v) => Math.round(v * 100) / 100;
  const keep = (rate, s) => (1 - (s.withdrawFeePct + s.conversionFeePct) / 100) * rate * (1 - s.fxSpreadPct / 100) * (1 - s.iofPct / 100);
  const netOf = (cents, rate, s) => (cents - Math.ceil(cents * s.saleFeePct / 100 - 1e-9)) / 100 * keep(rate, s);

  function compute(price, targetCents, rate, s) {
    const cost = price * (1 + s.buyFeePct / 100), net = netOf(targetCents, rate, s);
    return { cost: r2(cost), net: r2(net), profit: r2(net - cost), roi: cost > 0 ? r2((net - cost) / cost * 100) : null,
      breakevenUsd: r2(cost / (keep(rate, s) * (1 - s.saleFeePct / 100))) };
  }
  const reaches = (money, s) => money.profit > 0 && money.profit >= s.minProfit && money.roi >= s.minRoiPct;

  // Preço de venda (centavos de US$) a partir do qual o card atinge o lucro mínimo. Arredonda para baixo: na dúvida, consulta.
  function minTargetCents(price, rate, s) {
    const cost = price * (1 + s.buyFeePct / 100), k = keep(rate, s) * (1 - s.saleFeePct / 100);
    return k > 0 ? Math.max(0, Math.floor(Math.max(cost, cost + s.minProfit, cost * (1 + s.minRoiPct / 100)) / k * 100) - 1) : null;
  }

  // Quantas das vendas recentes cobririam o custo deste card.
  function coverage(m, price, rate, s) {
    if (!m.raw || !m.raw.length) return null;
    const cost = price * (1 + s.buyFeePct / 100);
    return { ok: m.raw.filter((c) => netOf(c, rate, s) >= cost).length, of: m.raw.length };
  }

  // Maior preço que ainda deixa o lucro mínimo E não perde dinheiro se a venda sair no quinto mais baixo das recentes.
  // Giro lento: estimativa já no quartil inferior, com mais 10% de folga. null = vendas de menos para sugerir.
  function maxOffer(m, rate, s) {
    if (!m.raw || m.raw.length < 3 || m.estCents == null) return null;
    const net = netOf(Math.floor(Math.min(m.slow ? m.estCents * 0.9 : m.estCents, m.targetCents)), rate, s);
    let v = Math.min(net - s.minProfit, net / (1 + s.minRoiPct / 100));
    if (!m.slow) v = Math.min(v, netOf(m.raw[Math.floor((m.raw.length - 1) * 0.2)], rate, s));
    return Math.max(0, Math.floor(v / (1 + s.buyFeePct / 100)));
  }

  // Dinheiro parado: trava da DashSkins + venda + prazo do CSFloat. ROI por mês compara facas com prazos diferentes.
  function timing(m, money, lockDays) {
    if (!m.liq || m.liq.estDays === null) return null;
    const days = (lockDays || 0) + m.liq.estDays + PAYOUT_DAYS;
    return { days: Math.round(days), roiMonth: money.profit > 0 ? r2(money.roi * 30 / days) : null };
  }

  // Veredito do selo. Verde só quando nada precisa de conferência. x: { priceSuspect, seedCritical, noFloat, fxOk, cover }
  function verdict(m, money, s, x) {
    const reasons = [];
    const slow = 'faca de giro lento (menos de 15 vendas em 30 dias): preço menos confiável';
    if (m.quick && !m.candidate) { // só o histórico de vendas foi consultado
      if (m.slow) reasons.push(slow);
      return money.profit <= 0 ? { tone: 'neg', text: 'Prejuízo pelo preço das últimas vendas.', reasons } : { tone: 'neu', text: 'Não atinge o lucro mínimo configurado.', reasons };
    }
    if (m.candidate) {
      if (m.waiting === 'quota') reasons.push('a cota automática de anúncios acabou por enquanto');
      if (m.waiting === 'error') reasons.push('o CSFloat não respondeu; vou tentar de novo');
      return { tone: 'cand', text: 'Pode dar lucro pelas últimas vendas. Falta conferir os anúncios.', reasons };
    }
    if (money.profit <= 0) return { tone: 'neg', text: 'Prejuízo depois das taxas.', reasons };
    if (!reaches(money, s)) return { tone: 'neu', text: 'Lucro abaixo do mínimo configurado.', reasons };
    if (m.estCents == null) reasons.push('sem vendas suficientes: preço só pelos anúncios, que costumam ser otimistas');
    else {
      if (m.slow) reasons.push(slow);
      if (m.oldSales) reasons.push(`poucas vendas recentes: a última foi há ${Math.round((Date.now() - m.lastSaleAt) / 86400e3)} dias`);
      if (x.cover && x.cover.ok < SAFE_SHARE * x.cover.of) reasons.push(`só ${x.cover.ok} de ${x.cover.of} vendas recentes cobririam seu custo`);
    }
    if (x.priceSuspect) reasons.push('preço lido do card não bate com o desconto exibido');
    if (!x.fxOk) reasons.push('câmbio desatualizado ou de reserva: confira a cotação');
    if (m.liq.score < s.minLiquidity) reasons.push(`liquidez baixa (${Math.round(m.liq.score)})`);
    if (m.noAsk) reasons.push('nenhum anúncio parecido no CSFloat para comparar');
    if (x.seedCritical) reasons.push('preço depende do padrão (seed), que não foi comparado');
    if (x.noFloat) reasons.push('card sem float: comparado com o mais barato do desgaste');
    if (Date.now() - m.askAt > 75 * 60e3) reasons.push('dados do CSFloat com mais de 1 hora: atualize antes de comprar');
    else if (m.salesAt && Date.now() - m.salesAt > 12 * 3600e3) reasons.push('o histórico de vendas do CSFloat está com mais de 12 horas');
    if (m.isolated) reasons.push('menor anúncio muito abaixo do 2º');
    if (money.roi >= 60) reasons.push('ROI alto demais: confira se é o mesmo item');
    return reasons.length ? { tone: 'warn', text: 'Dá lucro, mas confira antes.', reasons } : { tone: 'pos', text: 'Oportunidade.', reasons };
  }

  FF.calc = { NEAR, compute, reaches, coverage, maxOffer, timing, verdict, minTargetCents };
})();
