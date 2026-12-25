# CS2 Flip Finder v0.6 — DashSkins (.com.br e .gg) → CSFloat

Extensão para Brave/Chrome/Opera. Em cada card de faca da DashSkins mostra o **lucro líquido** de comprar ali e
revender no CSFloat, comparando a **mesma fase** e medindo a **liquidez**. Só analisa: não compra, não vende, não clica em nada.

> **Termos da DashSkins:** eles proíbem "robôs, scripts, coleta automatizada de dados ou qualquer acesso automatizado sem
> autorização por escrito". A extensão não faz nenhum pedido à DashSkins, só lê os cards que já estão na sua tela, mas ainda é um
> script lendo a página. O uso é por sua conta; para eliminar o risco, peça autorização ao suporte.

## Instalar
1. Abra `brave://extensions` (ou `chrome://extensions`) e ligue o **Modo do desenvolvedor**.
2. Baixe este repositório (**Code → Download ZIP** e extraia, ou `git clone`).
3. **Carregar sem compactação** → escolha a pasta que contém o `manifest.json`. Não mova nem apague a pasta depois.
   Se a v0.5 estiver instalada de outra pasta, desative-a: as duas juntas colocam dois selos e gastam cota em dobro.
4. Gere a chave em csfloat.com → perfil → aba **Developer** (o CSFloat exige ao menos uma compra ou venda na conta). Clique no
   ícone da extensão, cole a chave, **Salvar chave** e **Testar**. Ela fica só no navegador e a página da DashSkins não consegue lê-la.
5. Abra a página de facas da DashSkins e role devagar. Funciona com o site em português ou em inglês.

## O selo
| Cor | Significado |
|---|---|
| Verde | lucro líquido acima do mínimo, boa liquidez e nada a conferir |
| Âmbar ⚠ | dá lucro, mas há um motivo para conferir (o balão diz qual) |
| Cinza | lucro abaixo do mínimo, ou sem dados |
| Vermelho | prejuízo depois das taxas |

Abaixo dele aparecem a nota de liquidez (0–100; `*` = parcial, sem histórico de vendas) e o tempo estimado até vender. Passe o
mouse para ver todos os números. **Atualizar agora** refaz a consulta sem cache.

## Como calcula
* **Vender por** = 1 centavo abaixo do menor anúncio com float parecido, sem passar da mediana das vendas
  parecidas. Com menos de 3 vendas de float parecido, usa a mediana de todas as vendas da mesma faca/fase e avisa no balão.
* **Lucro** = (vender por − 2% de venda − 2,5% de saque − 1% de conversão) × dólar − 0,38% de IOF − preço na DashSkins. Tudo ajustável
  no ícone da extensão. O IOF é suposição: confirme com seu banco. O câmbio vem da AwesomeAPI.
* **Fase** (Doppler/Gamma): pelo selo do card (`P2`, `Ruby`...), pelo link de inspeção ou pela imagem do item. Se nada servir, mostra
  "Fase não identificada" em vez de chutar.
* **Liquidez**: vendas recentes (35), tempo até vender (25), anúncios ativos (15), variação de preço (25).

## Sites
* **dashskins.com.br** (R$): leitura conferida na página real de facas em 25/12/2026, com a extensão instalada no Brave.
* **dashskins.gg** (US$): usa a leitura da v0.5, que já era validada; a v0.6 ainda não foi testada nele. Os valores saem em US$.

## Cota e desempenho
* Uma consulta traz os 50 anúncios mais baratos da faca/fase; a faixa de float (±0,005 até ±0,08) é escolhida dentro deles. Só se
  nenhum servir é que o *Float Smart* consulta de novo.
* Só cards visíveis há ~0,7 s são consultados, no máximo 2 por vez, com cache de 1 h e trava local de 150 requisições por hora.
* Lê a cota que o CSFloat informa: abaixo de 20% espaça as consultas (até 4 s), guarda 5% de reserva e pausa em HTTP 429.

## Limites
* **Padrão (seed) não é comparado**: Fade, Case Hardened, Marble Fade, Crimson Web e Slaughter nunca ficam verdes. A DashSkins
  mostra a % do Fade no card; confira manualmente.
* O **histórico de vendas** usa um endereço do CSFloat que não está na documentação pública. Pode ser desligado nas configurações.
* **Cota**: a chave tem 200 requisições por janela nos anúncios. Cada faca/fase nova gasta 1 (cards repetidos usam o cache de 1 h).
* O lucro não considera a variação do dólar enquanto o dinheiro está parado (o balão estima os dias).

## Se algo não aparecer
Ícone da extensão → **Avançado** → **Copiar diagnóstico da página**. Copia o que foi lido e o HTML de um card. Confira o texto antes de enviar.

## Estrutura
```
background/  service-worker · lookup (orquestra) · market (comparáveis e preço-alvo) · liquidity · icons (fase pela imagem)
             csfloat-api · floatsmart · limiter · cache · fx · settings
content/     parser (lê os cards) · identity (fase e link de inspeção) · naming · knives (tabela) · calc (lucro) · scheduler · ui · main
settings/    tela do ícone da extensão
tests/       testes; não são usados pela extensão
```

## Testes
Precisa do Node 22.7 ou mais novo. Os dois últimos usam a chave da variável `CSFLOAT_API_KEY` ou de um arquivo `.env` (fora do git).
```powershell
node --test tests/unit.test.js     # sem internet
node tests/api-real.js             # API real do CSFloat, gasta algumas requisições
node tests/servidor.js             # página simulada em http://localhost:8765
```
