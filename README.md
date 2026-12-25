# CS2 Flip Finder v0.8 — DashSkins (.com.br e .gg) → CSFloat

Extensão para Brave/Chrome/Opera. Em cada card de faca da DashSkins mostra o **lucro líquido** de comprar ali e revender no CSFloat, na
**mesma fase**, com a **liquidez** e **até quanto vale oferecer**. Só analisa: não compra, não vende, não faz propostas, não clica em nada.

> **Termos da DashSkins:** eles proíbem "robôs, scripts, coleta automatizada de dados ou qualquer acesso automatizado sem
> autorização por escrito". A extensão não faz nenhum pedido à DashSkins, só lê os cards que já estão na sua tela, mas ainda é um
> script lendo a página. O uso é por sua conta; para eliminar o risco, peça autorização ao suporte.

## Instalar
1. Abra `brave://extensions` (ou `chrome://extensions`) e ligue o **Modo do desenvolvedor**.
2. Baixe este repositório (**Code → Download ZIP** e extraia, ou `git clone`).
3. **Carregar sem compactação** → escolha a pasta que contém o `manifest.json`. Não mova nem apague a pasta depois.
4. Gere a chave em csfloat.com → perfil → aba **Developer** (o CSFloat exige ao menos uma compra ou venda na conta). Clique no
   ícone da extensão, cole a chave, **Salvar chave** e **Testar**. Ela fica só no navegador e a página da DashSkins não consegue lê-la.
5. Abra a página de facas da DashSkins e role. Funciona com o site em português ou em inglês.

Para atualizar: baixe a versão nova na mesma pasta (ou `git pull`), clique em **recarregar** no cartão da extensão e dê F5 na DashSkins.

## O selo
| Cor | Significado |
|---|---|
| Verde | oportunidade: lucro acima do mínimo, e pelo menos 80% das vendas recentes cobririam o seu custo |
| Âmbar ⚠ | dá lucro, mas há um motivo para conferir (o balão diz qual) |
| Azul | pode dar lucro pelas últimas vendas; os anúncios ainda serão conferidos |
| Cinza | lucro abaixo do mínimo |
| Vermelho | prejuízo depois das taxas |

* **"Ofereça até R$ X"** aparece quando falta até 12% de desconto para valer a pena. Ofereça você mesmo, no botão da DashSkins.
* Embaixo vem a liquidez (0–100) e o tempo estimado até vender ou, em quem foi descartado só pelas vendas, quantas vendas por dia.
* Passe o mouse para ver a conta inteira. O botão do balão refaz a análise completa.
* No canto da tela, o resumo da página: **Ver** leva ao próximo card que vale a pena olhar.

## Como calcula
* **Vender por** = 1 centavo abaixo do menor anúncio com float parecido, sem passar do preço das vendas recentes. O preço das vendas é a
  mediana dos últimos 30 dias com float parecido (3 ou mais; senão, todas). Com menos de 5 vendas no período, usa as 5 últimas.
* **Giro lento** (menos de 15 vendas em 30 dias): usa o quartil inferior das vendas e nunca fica verde.
* **Lucro** = (vender por − 2% de venda − 2,5% de saque − 1% de conversão) × dólar − 0,38% de IOF − preço na DashSkins. Tudo ajustável
  no ícone da extensão. O IOF é suposição: confirme com seu banco. O câmbio vem da AwesomeAPI; se ela falhar, nada fica verde.
* **Oferta máxima**: preço que ainda deixa o lucro mínimo e não dá prejuízo se a venda sair no quinto mais baixo das recentes. No giro
  lento, parte de um valor 10% menor que o quartil inferior.
* **Fase** (Doppler/Gamma): pelo selo do card (`P2`, `Ruby`...), pelo link de inspeção ou pela imagem do item. Se nada servir, mostra
  "Fase não identificada" em vez de chutar.
* **Liquidez**: vendas recentes (35), tempo até vender (25), anúncios ativos (15), variação de preço (25).
* **ROI por mês**: considera a trava de troca, o tempo estimado de venda e ~8 dias até o CSFloat pagar.

### De onde vieram essas regras
De um teste com 1.600 vendas reais de 40 facas (25/12/2026), prevendo as vendas seguintes só com as anteriores:
* anúncio sozinho superestima o preço em ~9,5%; por isso as vendas mandam;
* exigir 80% das vendas acima do custo baixou de 4,0% para 1,1% os casos em que a venda seguinte sairia no prejuízo (facas de giro normal);
* em facas de giro lento o prejuízo foi bem mais comum, daí a regra própria;
* tendência de preço e filtro de leilões não ajudaram, então ficaram de fora.

São só 40 facas e um período curto: serve para comparar regras, não para prometer retorno.

## Consultas ao CSFloat
| Cota | Limite do CSFloat | Como é usada |
|---|---|---|
| Anúncios | 200 por hora | só para faca que pode dar lucro. Automático para com 50 sobrando (no máximo 150/h); cliques podem ir até 10 |
| Vendas | 500 por dia | para toda faca nova. A maioria das respostas vem do cache público do CSFloat e não desconta. Automático para com 75 sobrando |

1. **Guardado:** ao abrir a página, todos os cards já conhecidos saem de uma vez, sem rede.
2. **Vendas:** se nem o melhor preço das vendas dá o lucro mínimo, o card é descartado sem gastar anúncio (um teste garante que isso nunca
   esconde um lucro).
3. **Anúncios:** quem sobra é conferido, começando pelo maior lucro estimado.

Os dados valem para qualquer vendedor da mesma faca/fase, por um prazo que depende da distância até o lucro: 3 dias (longe), 24 h, 12 h ou
1 h (perto ou com lucro). Se o vendedor muda o preço, a conta é refeita sem consulta. Um limite nunca trava a página: só o card afetado
espera, e mostra a hora em que volta. Em HTTP 429, só aquela fila faz pausa.

## Limites
* **Padrão (seed) não é comparado**: Fade, Case Hardened, Marble Fade, Crimson Web e Slaughter nunca ficam verdes.
* O **histórico de vendas** usa um endereço do CSFloat que não está na documentação pública. Pode ser desligado nas configurações, mas aí
  toda faca passa a gastar a cota de anúncios, com menos precisão e no máximo 75 por hora.
* O lucro não considera a variação do dólar nem do preço enquanto o dinheiro está parado.
* **dashskins.com.br**: leitura conferida na página real. **dashskins.gg** usa a leitura da v0.5 e não foi testado nas versões novas.

## Se algo não aparecer
Ícone da extensão → **Avançado** → **Copiar diagnóstico da página**. Copia o que foi lido e o HTML de um card. Confira o texto antes de enviar.

## Estrutura
```
background/  service-worker · lookup (orquestra) · market (preço de venda) · liquidity (vendas) · limiter (cota) · cache
             csfloat-api · floatsmart · icons (fase pela imagem) · fx · settings
content/     parser (lê os cards) · identity (fase e link de inspeção) · naming · knives (tabela) · calc (dinheiro) · scheduler (filas) · ui · main
settings/    tela do ícone da extensão
tests/       testes; não são usados pela extensão
```

## Testes
Precisa do Node 22.7 ou mais novo.
```powershell
node --test                        # todos os testes, sem internet
node tests/servidor.js --falso     # página simulada em http://localhost:8765, com um CSFloat de mentira
node tests/api-real.js             # API real, gasta algumas consultas (chave em CSFLOAT_API_KEY ou num .env fora do git)
```
