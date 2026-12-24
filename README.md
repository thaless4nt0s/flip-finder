# CS2 Flip Finder v0.5 — DashSkins (.gg e .com.br) × CSFloat

Extensão Chrome (Manifest V3) que adiciona, em cada card da DashSkins, um painel com o menor preço
compatível no CSFloat, diferença em US$ e ROI bruto (sem taxas), usando a lógica Float Smart.

## Sites suportados
* **dashskins.gg** (P2P, preços em US$): validado contra o HTML real dos cards.
* **dashskins.com.br** (preços em R$): **leitura dos cards ainda não validada contra o HTML real** (a listagem é carregada no
  navegador e não pôde ser inspecionada). Funciona com heurística tolerante; veja a seção abaixo.

### DashSkins .com.br
* **Idioma:** troque o idioma do site para **English** (menu "Idioma e moeda"). O CSFloat só entende nomes em inglês
  (ex.: "Redline", não "Linhas Vermelhas"). Se o site estiver em português, a extensão mostra um aviso no canto da tela em vez de adivinhar.
* **Câmbio:** o CSFloat cobra em dólar, então o preço em R$ é convertido. Padrão: automático (AwesomeAPI, `USD-BRL`, cache de 1 h),
  com valor manual como plano B. Em Configurações há um **ágio (%)** para refletir o custo real de carregar dólar (spread, IOF, taxas).
  O balão do selo mostra o preço em R$, o equivalente em US$ e o câmbio usado.
* **Float opcional:** se o card não mostra float, a comparação é com o **menor preço do desgaste inteiro** no CSFloat (1 requisição),
  e o balão avisa que o float pode ser melhor ou pior.
* **Mesma cota:** os dois sites usam o mesmo cache e a mesma cota do CSFloat.

## Instalação (modo desenvolvedor)
1. Extraia o ZIP. Você terá a pasta `cs2-flip-finder` (com o `manifest.json` dentro).
2. No Chrome, abra `chrome://extensions`.
3. Ative **Modo do desenvolvedor** (canto superior direito).
4. Clique em **Carregar sem compactação** e selecione a pasta `cs2-flip-finder`.
5. (Opcional) Fixe a extensão na barra: ícone de quebra-cabeça → alfinete.

## Configurar a API Key
1. Em csfloat.com → seu perfil → aba **Developer**, gere uma API Key.
2. Clique no ícone da extensão, cole a chave e clique em **Salvar chave**. Use **Testar** para validar.
3. A chave fica em `chrome.storage.local`, com acesso restrito ao service worker (os scripts que rodam
   na página da DashSkins não conseguem lê-la), não é exibida de volta nem escrita em logs.

## Como testar
1. Abra a página inicial da DashSkins. Os cards mostram o painel "CS2 FLIP FINDER".
2. Cards fora da tela ficam em "Aguardando o card ficar visível…". Role a página: só os visíveis são consultados.
3. Para conferir, abra `csfloat.com` e pesquise a mesma skin com a faixa de float mostrada ("Tolerância").
4. Se algo parecer errado, ative **Avançado → Modo debug** e veja o console da página (F12): cada card lido e
   cada resposta aparece como `[CS2 Flip Finder] …`.
5. Se os painéis não aparecerem ou os dados vierem errados, veja "Se a detecção falhar" abaixo.

## O que a extensão lê de cada card
Somente: nome, "Categoria | Item", exterior (FN/MW/FT/WW/BS), **preço atual** e float.
Ignora preço anterior (o valor com ícone do Steam), desconto, stickers e seus preços.

Como o card é localizado (validado contra o HTML real da DashSkins, Next.js):
* cada card é o ancestral `itemCard_*` de um link `a[href^="/item/"]`;
* nome/categoria/exterior/preço vêm da estrutura de texto do card (não de regex sobre o texto inteiro);
* o **float exato** vem do `data-tooltip-content` da barra de float (ex.: 0.27786481380462646), já que o texto mostra só 0.277;
* se a DashSkins mudar as classes, há um fallback estrutural que parte do float e sobe até o card.

O card tem altura fixa e a grade corta o que passa dela, então a extensão NÃO aumenta o card: o resultado é um selo
sobreposto dentro do card, logo acima da etiqueta "-x% OFF" (verde = DashSkins mais barata, vermelho = CSFloat mais barato),
com o preço do CSFloat embaixo. Passe o mouse no selo para ver os detalhes (preços, float, tolerância, status).

## Precisão do preço e do ROI
* **Preço atual:** é o valor imediatamente antes do preço de referência do Steam (o riscado). Valores de sticker/charm
  (inclusive escondidos no HTML) são ignorados.
* **Validação:** quando o card mostra desconto, o preço lido é conferido contra `referência Steam × (1 − desconto)` (tolerância 6%).
  Isso é só uma checagem — o desconto nunca entra nos cálculos. Se não bater, o selo fica âmbar ("confira manualmente").
* **ROI atípico:** ROI ≥ +100% ou ≤ −50% deixa o selo âmbar com ⚠: quase sempre é outro pattern/fase/float, não oportunidade real.
* **Pattern/fase:** Doppler, Gamma Doppler, Fade, Marble Fade, Case Hardened, Heat Treated, Crimson Web, Blue Steel, Slaughter e
  Hydra mostram ⚠, pois o CSFloat é filtrado por float e o menor anúncio pode ser de outro pattern/fase.
* **Contexto do CSFloat:** o balão mostra quantos anúncios existem na faixa e o 2º menor preço (um menor preço isolado muito
  abaixo do 2º costuma não ser comparável).

## Float Smart
Começa em ±0,005 e amplia de 0,005 em 0,005 até o máximo configurado (limite duro ±0,080). Retorna o menor
preço dentro da menor faixa que tiver anúncios, e mostra a tolerância usada.
## Proteção da API (cota)
A cota do CSFloat — e não a velocidade — é o gargalo. O CSFloat não publica o número na documentação; projetos de terceiros
relatam cabeçalhos `x-ratelimit-limit/remaining/reset` em toda resposta e algo na faixa de ~200 requisições/hora no
`/listings`. **Clique em "Testar" no ícone da extensão para ver a cota real da sua chave.**

Como a extensão economiza e se protege:
* **Poucas requisições por skin:** 1 no caso comum (faixa ±0,005). Se não houver anúncio ali, usa os anúncios de float mais
  próximo de cada lado (`sort_by=highest_float` / `lowest_float`) e resolve a menor faixa com anúncios em 2 requisições a
  mais (+1 só se um lado vier truncado). Máximo 4, contra até 16 do escalonamento 0,005 → 0,010 → … O resultado é idêntico
  (validado em 200 catálogos aleatórios, 0 divergências).
* **Cota informada pelo CSFloat:** mantém reserva de segurança (5%, mín. 3), para ao chegar nela até o reset e, abaixo de 50%
  da cota, espaça as requisições para durar até o reset.
* **Trava local por hora** (padrão 150, configurável): vale mesmo se os cabeçalhos faltarem.
* **Só consulta card que ficou ~0,7 s visível:** rolar rápido não gasta cota.
* **Cache de 1 hora** (configurável de 1 min a 24 h). Fica salvo no navegador e **sobrevive ao fechar o Chrome**; guarda só dados
  públicos de anúncios, nunca a API Key. O balão do selo mostra "Consultado há N min" e tem o botão **↻ Atualizar agora**, que
  ignora o cache (gasta cota) — use para conferir um item antes de agir. Também há deduplicação e no máximo 2 consultas simultâneas (até 3).
* **HTTP 429:** pausa até o reset/`Retry-After` (ou backoff 30 s → 10 min), sem repetir em loop.
* Quando a cota acaba, os cards mostram "Cota esgotada — retoma às HH:MM" e a fila retoma sozinha.

## Se a detecção falhar
Em **Avançado → Seletor CSS dos cards** informe o seletor do elemento que envolve um card. Ative o modo debug para ver
no console o que foi lido. Se algo vier errado, envie o `outerHTML` de um card (F12 → botão direito → Copy → Copy outerHTML).

## Ponto ainda não validado
O selo **StatTrak™ / Souvenir**: não vi um card desses. A extensão procura o texto no card e em tooltips/title.
Se a DashSkins marcar de outra forma (só ícone/cor), o item seria comparado com a versão normal — envie o HTML de um card StatTrak.

## Estrutura
```
manifest.json
background/  service-worker.js · lookup.js · csfloat-api.js · floatsmart.js · limiter.js · cache.js · fx.js · settings.js
content/     constants.js · parser.js · naming.js · calc.js · scheduler.js · ui.js · main.js
settings/    settings.html · settings.css · settings.js
```

## Limitações conhecidas
* ROI bruto: não desconta taxas (conforme pedido).
* Facas Vanilla (sem skin) não são suportadas nesta versão.
* Domínios cobertos: `dashskins.gg`, `dashskins.com` e `dashskins.com.br`. Se mudar, ajuste `matches` no `manifest.json` e o regex em `background/service-worker.js`.
* ROI bruto: não inclui taxas do CSFloat/DashSkins nem a variação cambial entre a compra e a venda.
