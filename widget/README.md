# Widget Acelera Hub — iPhone e iPad

Widgets de tela de início que mostram os números do painel direto no iOS/iPadOS,
sem precisar de Mac, Xcode ou conta paga de desenvolvedor.

Todos leem `https://brunesk.github.io/acelera-hub/data/latest.json`, o mesmo
arquivo que o painel usa. O consolidado lê só esse arquivo: as demais
frentes chegam nele já agregadas pelo `gerar_dados.py`.

| Script | Número em destaque | Pergunta que responde | Fontes |
|---|---|---|---|
| [`acelera-widget.js`](acelera-widget.js) | Lucro dos cursos | "O tráfego está pagando?" | cursos |
| [`acelera-faturamento.js`](acelera-faturamento.js) | Receita líquida de cursos | "Quanto entrou de curso no mês?" | cursos |
| [`acelera-consolidado.js`](acelera-consolidado.js) | **Lucro líquido do negócio** | "Quanto sobrou no fim do mês?" | todas as frentes |

Dá para instalar os três e deixar lado a lado — são scripts independentes.

## Instalação (5 minutos, uma vez só)

1. Instale o app **Scriptable** (gratuito) na App Store.
2. Abra o script que quiser e copie todo o conteúdo.
   - No iPhone/iPad: abra este arquivo no GitHub, toque em **Raw**, segure na tela e escolha *Selecionar tudo → Copiar*.
3. No Scriptable, toque em **+** (canto superior direito), cole o código.
4. Toque no nome do script no topo e renomeie (ex.: **Acelera Hub**, **Acelera Faturamento**, **Acelera Consolidado**). Toque em *Done*.

   Para instalar outro widget, repita os passos 2 a 4 com o outro arquivo, criando um script separado.
5. Volte à tela de início, segure em uma área vazia até os ícones tremerem, toque em **+**,
   procure **Scriptable** e escolha o tamanho desejado (pequeno, médio ou grande).
6. Com o widget na tela, segure nele → **Editar widget**:
   - **Script**: o script que você acabou de criar
   - **When Interacting**: `Run Script` (ou `Open URL` para abrir o painel ao tocar)

Pronto. O widget se atualiza sozinho — o iOS decide a frequência, e o script pede
atualização a cada 30 minutos.

## O que cada tamanho mostra

### `acelera-widget.js` — resultado

| Tamanho | Conteúdo |
|---|---|
| **Pequeno** | Lucro do mês, mini-gráfico dos últimos dias, ROAS e gasto no Meta |
| **Médio** | Lucro em destaque, vendas e ticket médio, ROAS, líquido, gasto e mini-gráfico |
| **Grande** | Tudo do médio + gráfico maior + tabela dos últimos 4 dias (vendas, ROAS, lucro) |

Cores seguem o painel: lucro verde/vermelho conforme o sinal, ROAS verde acima de
1,30, âmbar entre 1,00 e 1,30, vermelho abaixo de 1,00.

### `acelera-faturamento.js` — faturamento líquido

| Tamanho | Conteúdo |
|---|---|
| **Pequeno** | Líquido do mês, curva acumulada, nº de vendas e projeção de fechamento |
| **Médio** | Líquido em destaque, bruto, taxas, projeção e curva acumulada |
| **Grande** | Tudo do médio + dia do mês, gráfico maior e os 3 meses anteriores com variação % |

O gráfico é a **curva acumulada** do mês (não o valor diário), com uma linha âmbar
marcando o total do mês anterior — quando a curva cruza a linha, você bateu o mês
passado. A **projeção** é linear: líquido até agora ÷ dias corridos × dias do mês.
Nos primeiros dias ela oscila bastante; ganha confiança depois da primeira semana.

### `acelera-consolidado.js` — lucro líquido do negócio

Espelha o cálculo da aba **Financeiro** do Hub (`numerosDoMes` / `calcFinanceiro`
em `index.html`). Lê **uma fonte só**: o JSON público do Pages. Todas as frentes já
vêm agregadas de lá, publicadas pelo `gerar_dados.py` — o widget não fala com o
Firebase e não guarda credencial nenhuma.

| Entra | Campo em `kpis` | Como é somado |
|---|---|---|
| 🎓 Cursos | `liq` | líquido Hotmart do mês + receita externa |
| 🤝 Mentorias | `mentorias` (+ `mentorias_qtd`) | slots do mês já ocupados × preço configurado |
| 🏪 Assessorias | `assessorias` | pagamentos registrados no mês |
| 💳 SaaS | `saas` | assinaturas pagas no mês, sem teste/canceladas, menos 4,99% do Mercado Pago |
| 💰 Receitas avulsas | `extra_receita` | lançamentos `tipo: receita` com data no mês |

| Sai | Campo em `kpis` | Como é somado |
|---|---|---|
| Meta Ads | `gasto_meta` | gasto do mês |
| Custos fixos | `fixos` (+ `fixos_qtd`) | todos os itens cadastrados, todo mês |
| Gastos avulsos | `extra_despesa` | lançamentos `tipo: despesa` com data no mês |

O número em destaque é o **lucro líquido**:

```
receita = cursos + mentorias + assessorias + SaaS + receitas avulsas
custos  = Meta Ads + custos fixos + gastos avulsos
lucro   = receita − custos
```

| Tamanho | Conteúdo |
|---|---|
| **Pequeno** | Lucro líquido, margem, barra de proporção, faturou × gastou |
| **Médio** | Lucro líquido, margem, a conta resumida, as fontes e a barra |
| **Grande** | Lucro líquido e margem no topo, depois o demonstrativo: ENTROU (fontes + receita total) e SAIU (Meta Ads, fixos, avulsos, custo total) |

**Campo ausente significa desconhecido, não zero.** Se o pipeline ainda não publicou
uma frente, ela aparece como `—`, o cabeçalho ganha `⚠︎` e o rodapé do tamanho
grande lista exatamente o que falta. O widget nunca inventa R$ 0 para uma fonte que
não leu — foi esse o bug que fazia a assessoria "sumir" em silêncio.

## Secrets que o pipeline precisa

Os dados de assessorias, mentorias, custos e SaaS não são públicos nas suas origens:
as regras do Realtime Database liberam `/slots` e `/config` para qualquer um, mas
`/assessorias` e `/financeiro` só para a equipe autenticada, e as licenças SaaS
estão em outro projeto, restritas ao e-mail de administrador. Por isso quem lê é o
`gerar_dados.py`, no GitHub Actions, com contas de serviço — e publica **somente
totais**: nenhum nome de loja, descrição de lançamento ou e-mail de assinante vai
para o JSON.

| Secret | Projeto | Papel mínimo | Sem ele |
|---|---|---|---|
| `FIREBASE_DB_SA_JSON` | `mentorias-bruno` | Firebase Realtime Database Viewer | assessorias, mentorias e custos ficam como `—` |
| `FIREBASE_SA_JSON` | `shopee-relatorio` | Cloud Datastore User | SaaS fica como `—` |

Em *Settings → Secrets and variables → Actions*, salve o JSON inteiro da chave em
cada secret. O pipeline roda normalmente sem eles, só publica menos campos. E se uma
rodada falhar ao ler, o script reaproveita o valor já publicado naquele mês em vez
de gravar zero por cima.

Como esses totais passam a ficar no JSON público do Pages, qualquer pessoa com a URL
consegue lê-los — foi uma escolha consciente, em troca de o widget não precisar
guardar credencial no aparelho.

## O que entra no "líquido" (widget de faturamento)

O número é a soma de **todas** as vendas aprovadas na Hotmart no mês — curso,
mentoria, order bumps, upsells, qualquer produto — já descontada a taxa da
plataforma, mais a receita externa registrada em `RECEITA_EXTERNA` no
`gerar_dados.py`.

O pipeline não separa por produto: ele soma tudo sem olhar qual é
(`gerar_dados.py`, função de agregação da Hotmart). Consequências práticas:

- **Não dá para ver o split** curso × mentoria hoje — o dado por produto existe na
  API da Hotmart, mas é descartado na geração. Exige mudança no `gerar_dados.py`.
- **Venda fora da Hotmart não entra automaticamente.** Se a mentoria for fechada
  por PIX, transferência ou outra plataforma, ela só aparece se for lançada à mão
  no dicionário `RECEITA_EXTERNA`.
- **Reembolso posterior** sai da conta na próxima atualização, porque só somam
  vendas com status `COMPLETE` ou `APPROVED`.

## Detalhes

- **Toque no widget** abre o painel completo no navegador.
- **Os widgets de resultado e faturamento compartilham o mesmo cache local**, então
  instalar ambos não dobra o tráfego de rede. O consolidado usa cache próprio.
- **Sem internet**: mostra o último dado baixado com um `⚠︎` no cabeçalho.
  Se nunca tiver baixado nada, exibe "Sem dados".
- **Valores grandes** aparecem compactados (`R$ 14,3 mil`) para caber no widget.
- **iPad** aceita os mesmos tamanhos; o grande fica bem na tela de início em modo retrato.

## Personalizar

Tudo fica no topo do `acelera-widget.js`:

- `DATA_URL` — origem dos dados (troque se o painel mudar de endereço).
- `PANEL_URL` — para onde o toque leva.
- `C` — paleta de cores.
- Em `acelera-widget.js`, `dias.slice(-14)` define quantos dias entram no mini-gráfico.
- Em `acelera-faturamento.js`, a função `projecao(...)` define o cálculo da projeção.
- `acelera-consolidado.js` não tem nada para configurar: tudo vem do JSON.
