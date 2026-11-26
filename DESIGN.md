---
name: Sankhya MCP — Portal
description: Portal da DM Tech que conecta agentes de IA ao Sankhya ERP sem expor senhas.
colors:
  dm-teal: "#4fd1c5"
  dm-teal-deep: "#0d7a71"
  dm-teal-wash: "#e3f4f1"
  dm-teal-wash-dark: "#0e2624"
  dm-cyan: "#00bfff"
  dm-mint: "#64ffda"
  graphite-night: "#080a0f"
  graphite-surface: "#0f131a"
  graphite-card: "#161b22"
  graphite-line: "#232a35"
  cool-paper: "#f5f7f8"
  white: "#ffffff"
  mist: "#eef2f3"
  hairline: "#dfe4e7"
  steel: "#86909e"
  ink: "#14191f"
  ink-dark: "#e8edf3"
  slate: "#5b6573"
  slate-dark: "#94a3b8"
  success: "#1a7f45"
  danger: "#c53025"
  warn: "#8a5300"
  dm-amber: "#ff9d00"
  production: "#a3261b"
typography:
  title:
    fontFamily: "Work Sans, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    lineHeight: 1.3
  heading:
    fontFamily: "Work Sans, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 700
    lineHeight: 1.35
  body:
    fontFamily: "Work Sans, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  control:
    fontFamily: "Work Sans, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 600
  label:
    fontFamily: "Work Sans, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 600
  code:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "12.5px"
rounded:
  control: "8px"
  card: "10px"
  dialog: "12px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "40px"
components:
  button-primary:
    backgroundColor: "{colors.dm-teal-deep}"
    textColor: "{colors.white}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
  button-primary-dark:
    backgroundColor: "{colors.dm-teal}"
    textColor: "{colors.graphite-night}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
  button-secondary:
    backgroundColor: "{colors.mist}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
  card:
    backgroundColor: "{colors.white}"
    rounded: "{rounded.card}"
    padding: "24px"
  card-dark:
    backgroundColor: "{colors.graphite-surface}"
    rounded: "{rounded.card}"
    padding: "24px"
  input:
    backgroundColor: "{colors.white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
  nav-item-active:
    backgroundColor: "{colors.dm-teal-wash}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
---

# Design System: Sankhya MCP — Portal

## Overview

**Creative North Star: "O painel de credenciais"**

O portal é uma ferramenta de trabalho (modo Operate): consultores da DM e equipes de TI de clientes entram, liberam acesso, geram um token e voltam para o agente. A identidade vem do site da DM Tech (dmtecnologia.com.br): teal da marca sobre grafite quase preto e a fonte Work Sans. No portal ela vira um **painel de credenciais**: denso, rotulado, tabular. Superfícies sólidas com contorno fino, nenhum fundo decorativo, nenhuma transparência de enfeite. Os dados (quem, qual cliente, qual ambiente, que nível) são o desenho; a cor só aparece onde há ação ou risco. O neon do site fica só no logotipo e no cartão grafite do login.

Os dois temas seguem o sistema operacional. O escuro usa os fundos do próprio site da DM; o claro é papel frio com o mesmo teal escurecido, porque o teal da marca (#4fd1c5) não tem contraste sobre branco.

**Key Characteristics:**
- Uma cor de marca (teal), usada com parcimônia: botão principal, foco, item ativo, opção escolhida.
- Estados de risco (produção, escrita, erro) têm cor **e** forma/texto; nunca só cor.
- Contraste WCAG AA conferido em cada par de uso, nos dois temas.
- Superfícies sólidas com contorno de 1px; sombra só em camadas flutuantes (menu, gaveta, modal).
- Fatos operacionais na linha (host, tipo de API, ambiente, nível), não escondidos atrás de expandir.

## Colors

Teal DM sobre neutros grafite (escuro) ou papel frio (claro). Todas as cores vivem como tokens de papel em `portal/web/src/tokens.stylex.ts`; nenhum componente usa hex solto.

### Primary
- **Teal DM** (#4fd1c5, escuro) / **Teal DM profundo** (#0d7a71, claro): token `primary`. Botão principal, foco (`focus`), filete do item ativo do menu, contorno da opção escolhida, rádios e checkboxes (`accent-color`). 5.2:1 com texto branco no claro; 9.2:1 com `#04201d` no escuro.
- **Lavado de teal** (#e3f4f1 / #0e2624): token `primaryBg`. Fundo do item ativo e da opção escolhida. O teal como texto sobre ele mantém ≥ 4.5:1.

### Secondary (só no logotipo)
- **Menta DM** (#64ffda) → **Ciano DM** (#00bfff): o degradê do monograma DM. Não é usado em controles.

### Neutral
- **Grafite noite** (#080a0f): `bg` escuro; também o ladrilho do logotipo nos dois temas.
- **Grafite superfície** (#0f131a) / **Grafite cartão** (#161b22): `surface` e `surfaceAlt` escuros.
- **Papel frio** (#f5f7f8), **Branco** (#ffffff), **Névoa** (#eef2f3): `bg`, `surface`, `surfaceAlt` claros.
- **Tinta** (#14191f / #e8edf3): `text`. **Ardósia** (#5b6573 / #94a3b8): `textMuted`, ≥ 5:1.
- **Fio** (#dfe4e7 / #232a35): `border`, separa blocos. **Aço** (#86909e / #5f6b7d): `borderStrong`, contorno de campos, ≥ 3:1.

### Status
- **Sucesso** (#1a7f45 / #45d888), **Erro** (#c53025 / #ff6b5e), **Atenção** (#8a5300 / âmbar DM #ff9d00). Cada um tem par de fundo (`*Bg`) e aparece sempre com rótulo ou ícone.
- **Produção** como preenchimento (`prod` #a3261b / #c9372c, texto `prodText` branco: 7:1 / 5.2:1) e como texto (`prodInk` #a3261b / #ff6b5e). Vermelho fundo nos dois temas: produção nunca vira rosa ou salmão.

### Named Rules
**A regra da voz única.** O teal é a única cor de marca na interface. Âmbar, vermelho e verde são estados, não decoração.

**A regra da cor própria.** Estado desativado usa `disabledBg`/`disabledText` (≥ 3:1), nunca `opacity`. Opacidade faz o contraste depender do que está atrás.

## Typography

**Fonte:** Work Sans (a do site da DM), variável 400–800, servida pelo próprio portal (`/fonts/work-sans-latin.woff2`), com `system-ui` de reserva.
**Mono:** pilha do sistema (`ui-monospace, SFMono-Regular, Menlo, Consolas`), token `fonts.mono`, para tokens, URLs, JSON e comandos.

**Character:** Work Sans é geométrica e aberta; em 600–800 dá firmeza aos títulos sem precisar de tamanho.

### Hierarchy
- **Title** (700, 24px, -0.015em): o `h1` de cada tela, sempre via `PageHeader` (título + descrição a 6px, ações alinhadas ao título).
- **Section** (700, 15px, caixa normal): títulos de seção de formulário (`Section`).
- **Heading** (700, 16–17px): título de cartão, de modal e de passo.
- **Body** (400, 15px, 1.5): texto corrido; descrições de seção em 12.5–13px na cor `textMuted`.
- **Control** (600, 14px): botões, abas, itens de menu, chips.
- **Label** (600–700, 12–13px): rótulos de campo e de grupo do menu; selos em 10–12px.

## Layout

Barra lateral fixa de navegação (agrupada em "Meu acesso" e "Administração"), com quem está logado e Sair no pé. No computador não há barra superior. Abaixo de 820px a lateral vira gaveta aberta pelo botão de menu, com véu por trás, e uma barra superior mostra só menu e marca. Tabelas viram lista empilhada abaixo de 640px, com a ação da linha sempre visível. Texto corrido com medida de até 68ch. Escala de espaço de 4/8/16/24/40px (`space.xs`…`space.xl`). Sem rolagem lateral em 390px.

## Elevation & Depth

Plano por padrão: página `bg`, cartões `surface` com contorno `border`, sem sombra. Sombra só no que flutua sobre a página (menu, gaveta, modal).

### Shadow Vocabulary
- **shadow** (`0 1px 3px rgba(16,24,40,.08), 0 1px 2px rgba(16,24,40,.06)`): aba ativa e gaveta do menu no celular.
- **shadowMenu** (`0 8px 24px rgba(16,24,40,.14)`): menus suspensos.
- **shadowDrawer** (`-12px 0 40px rgba(16,24,40,.18)`): gaveta lateral.
- **shadowModal** (`0 18px 48px rgba(16,24,40,.24)`): modais e confirmações.
- **overlay** (`rgba(8,24,30,.42)` / `rgba(0,0,0,.6)`, sem desfoque): véu atrás de modal, gaveta e menu do celular.

No escuro, as sombras usam preto puro com mais opacidade, para continuarem visíveis sobre grafite.

## Shapes

Cantos suaves e consistentes: 8px em controles, 10px em cartões, 12px em modais, 4px em selos. Bordas de 1px. O monograma DM é o único elemento com traço grosso e degradê.

## Components

### Buttons
- **Shape:** 8px, padding 8px 16px, 600/14px.
- **Primary:** chapado `primary` com texto `primaryText`. Sem degradê. Uma ação primária por contexto: depois que ela acontece (ex.: token gerado), a próxima ação vira a primária e a anterior vira texto.
- **Ação em linha de tabela** (`ui.textAction`): só texto 600/14px, sublinha no hover; `textActionDanger` para Revogar/Excluir. Sem caixa em volta.
- **Secondary:** fundo `surfaceAlt` com borda `border`. **Ghost:** transparente com borda. **Danger:** texto `danger`, transparente.
- **Hover / Focus:** `brightness(.92)` no hover (só habilitado); contorno de 2px `focus` com afastamento de 2px.
- **Disabled:** `disabledBg` + `disabledText`, cursor `not-allowed`.

### Chips e opções selecionáveis
- **Style:** contorno `borderStrong`, fundo `surface`.
- **Selected:** contorno `focus` reforçado (inset 1px) + fundo `primaryBg`. Nunca preenchimento sólido, que competiria com o selo de produção.

### Cards
- **Corner:** 10px. **Background:** `surface`. **Border:** `border`. **Shadow:** nenhuma. **Padding:** 24px. Tabelas densas podem dispensar o cartão e ficar com fios entre linhas.

### Inputs
- **Style:** borda `borderStrong`, fundo `surface`, 8px. Placeholder em `textMuted` (≥ 4.5:1 nos dois temas).
- **Focus:** borda e contorno `focus`.
- **Escolha segmentada** (`Segmented`): 2–4 opções exclusivas (Ambiente, papel, nível de acesso). Escolhida em `primaryBg` com contorno interno `primary` e texto 700; Escrita em âmbar com contorno; só Escrita em produção é `prod` cheio.
- **Dica de campo:** texto `textMuted` de 12.5px sob o controle, ligado por `aria-describedby`. Sem botão "?".
- **Erro de campo:** mensagem em `danger` sob o campo, borda `danger`, `aria-invalid`; foco vai ao primeiro campo inválido.

### Navigation
- Itens 600/14px em `textMuted`; hover `surfaceAlt`.
- **Active:** fundo neutro `surfaceAlt` e texto `text` em 700. Sem teal, sem contorno, sem filete em um lado só.
- Barra lateral no mesmo `bg` do conteúdo, separada por fio; no celular vira gaveta `surface`.
- Pé da lateral: inicial do usuário num quadrado neutro, nome, papel e Sair.

### Marca DM
- Componente `DmMark` (`portal/web/src/brand.tsx`): monograma DM do site, traço em degradê menta → ciano sobre ladrilho grafite (#080a0f) com cantos de 22%. 32px na lateral, 24px no celular, 32px no login. O login é um cartão de credenciais centrado sobre o fundo normal da página: grafite nos dois temas (`authCard`: #080a0f no claro; no escuro sobe para #161b22 com contorno `authCardBorder` #3d4757, porque a página já é #080a0f), com a marca e o nome numa linha compacta no topo e o formulário dentro; dentro do cartão os tokens assumem os valores escuros (`stylex.createTheme`), e o autofill segue pelo seletor `[data-surface='ink']` em `base.css`. Os três fatos do produto ficam abaixo do cartão, como nota de rodapé em `textMuted`, 13px, alinhada à margem interna do cartão. O consentimento OAuth usa o mesmo cartão grafite. Onde o ladrilho do `DmMark` encosta no mesmo grafite (cartão de login, lateral escura), um contorno de 1px (`markRing`, transparente no claro) o separa do fundo. Sem divisão em painéis, sem hero. Ao lado, "Sankhya MCP" com "DM Tech" em `textMuted`. O mesmo desenho é o favicon.

### Etiquetas e estados
- **Etiqueta** (`Badge`, `EnvBadge`, `AccessBadge`): retângulo de canto 4px, sem contorno, sem ícone, 600/12px, caixa normal. Neutra em `surfaceAlt`/`textMuted`; Homologação em `border`/`text` (presente, mas neutra); tons por fundo leve (`*Bg`).
- **Produção:** o único selo cheio: fundo `prod`, texto `prodText`, "Produção". A diferença é de forma (preenchido) e palavra.
- **Escrita:** etiqueta `warnBg`/`warn`, "escrita". Só leitura: neutra.
- **Estado** (`Status`): ponto de 7px + palavra em `text` ("Ativo", "Expirado", "Revogado"/`textMuted`). Usado em tokens, usuários e redes; nada de pílula verde.
- **Aviso em linha** (ex.: "vence em breve"): texto 600/12.5px em `warn`, sem caixa.

### Links
- `ui.link`: `primary`, 600, sublinhado de 1px afastado 3px. Nenhum `<a>` fica com o azul padrão do navegador.

### Alertas
- Fundo leve do tom, sem contorno colorido, padding 8px 16px.

## Do's and Don'ts

### Do:
- **Do** usar só os tokens de `tokens.stylex.ts`; uma cor nova entra lá, com versão clara e escura e contraste conferido.
- **Do** usar `primary` (#0d7a71 claro / #4fd1c5 escuro) para ação, foco e seleção, e mais nada.
- **Do** dar a todo estado de risco um rótulo ou ícone além da cor.
- **Do** usar `overlay` e `shadowMenu`/`shadowDrawer`/`shadowModal` para camadas flutuantes.
- **Do** renderizar modal, gaveta e confirmação via portal no `<body>`.
- **Do** mostrar carregamento com linhas-esqueleto estáticas (`Skeleton`) no formato da tabela, e erro de carga com `LoadError` ("Tentar de novo").
- **Do** usar botão de confirmação destrutiva cheio (`dangerFill`/`dangerFillText`), com Cancelar fantasma.
- **Do** declarar `color-scheme: light dark`: controles nativos, seleção e rolagem seguem o tema.
- **Do** criar registros raros (usuário, rede VPN, cliente) numa gaveta aberta pelo botão do cabeçalho; a lista vem primeiro.
- **Do** mostrar o nível de acesso por cliente, ao lado do nome, e confirmar antes de liberar escrita em produção.

### Don't:
- **Don't** usar o teal da marca (#4fd1c5) como fundo de botão ou texto no tema claro: 1.8:1 sobre branco.
- **Don't** levar o brilho neon, os degradês e o laranja de destaque do site para controles do portal; eles ficam no logotipo e na comunicação de marketing.
- **Don't** usar `opacity` para desativar ou esmaecer controles; use `disabledBg`/`disabledText`.
- **Don't** escrever `rgba(...)` ou `box-shadow` soltos em componentes.
- **Don't** voltar com fundo decorativo (manchas, aurora, degradê radial) nem vidro/desfoque em superfícies: foi removido por ser o principal sinal de template de IA.
- **Don't** usar rótulo-sobrancelha (eyebrow) acima de título, cartões de ícone + título + texto como estrutura, nem glifo Unicode no lugar de ícone.
- **Don't** mostrar item "em breve" ou moldura vazia: o que não está pronto não aparece.
- **Don't** usar pílulas arredondadas com contorno, ícone dentro de etiqueta, caixa alta espaçada em cabeçalhos ou selos, nem degradê em botão: é o kit genérico que dá cara de IA.
- **Don't** redesenhar o monograma DM; use `DmMark`.
