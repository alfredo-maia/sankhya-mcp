import * as stylex from '@stylexjs/stylex';

const DARK = '@media (prefers-color-scheme: dark)';

/**
 * Tokens de cor/espaçamento do portal, com modo claro/escuro automático.
 *
 * Identidade DM Tech (dmtecnologia.com.br): teal da marca (#4FD1C5) sobre
 * neutros grafite quase pretos. O teal claro do site não tem contraste sobre
 * branco, então o tema claro usa o mesmo matiz escurecido; o escuro usa a cor
 * da marca e os fundos do próprio site.
 *
 * Papéis, não amostras. Contraste (WCAG AA) conferido nos pares de uso:
 * texto ≥ 4.5:1 sobre surface e surfaceAlt; borderStrong ≥ 3:1 sobre surface;
 * primary ≥ 4.5:1 com primaryText e como texto sobre surface.
 *
 * Superfícies sólidas: fundo grafite/claro, cartões opacos com contorno fino.
 * Nada de transparência decorativa; a cor só aparece onde há ação ou risco.
 * Estados como "desativado" têm cor própria, nunca opacidade.
 */
export const colors = stylex.defineVars({
  // superfícies (escuro: bg-primary / bg-secondary / bg-card do site DM)
  bg: { default: '#f5f7f8', [DARK]: '#080a0f' },
  surface: { default: '#ffffff', [DARK]: '#0f131a' },
  surfaceAlt: { default: '#eef2f3', [DARK]: '#161b22' },
  // bordas: `border` separa blocos; `borderStrong` delimita controles (≥ 3:1)
  border: { default: '#dfe4e7', [DARK]: '#232a35' },
  borderStrong: { default: '#86909e', [DARK]: '#6a778b' },
  // texto
  text: { default: '#14191f', [DARK]: '#e8edf3' },
  textMuted: { default: '#4a5361', [DARK]: '#b0bccc' },
  // exemplo dentro do campo: mais claro que o texto digitado, para não
  // parecer preenchido; ainda ≥ 4.5:1 sobre surface (4.8:1 claro, 5.4:1 escuro)
  placeholder: { default: '#6a7380', [DARK]: '#7f8b9c' },
  // ação, foco e seleção: teal DM (5.2:1 com o texto do botão no claro)
  primary: { default: '#0d7a71', [DARK]: '#4fd1c5' },
  primaryText: { default: '#ffffff', [DARK]: '#04201d' },
  // fundo leve da marca: item ativo do menu, opção escolhida
  primaryBg: { default: '#e3f4f1', [DARK]: '#0e2624' },
  focus: { default: '#0d7a71', [DARK]: '#4fd1c5' },

  // desativado: cor própria em vez de opacidade (≥ 3:1, legível sem competir)
  disabledBg: { default: '#e9edf0', [DARK]: '#1b212a' },
  disabledText: { default: '#7c8693', [DARK]: '#6b7686' },

  // status — cada um com par texto/fundo; nunca só a cor (sempre rótulo).
  success: { default: '#1a7f45', [DARK]: '#45d888' },
  successBg: { default: '#e8f6ee', [DARK]: '#13291d' },
  danger: { default: '#c53025', [DARK]: '#ff6b5e' },
  dangerBg: { default: '#fdeeec', [DARK]: '#33171a' },
  // Preenchimento do botão de ação irreversível (confirmar revogar/descartar).
  // Branco sobre ele: 5.5:1 no claro, 5.2:1 no escuro (o `danger` escuro é claro demais).
  dangerFill: { default: '#c53025', [DARK]: '#c9372c' },
  dangerFillText: { default: '#ffffff', [DARK]: '#ffffff' },
  // Atenção (não é erro): segredo mostrado uma vez, escrita habilitada, 4xx.
  // No escuro, o laranja de destaque do site DM.
  warn: { default: '#8a5300', [DARK]: '#ff9d00' },
  warnBg: { default: '#fff5e6', [DARK]: '#2e2410' },
  // Produção: o estado de maior risco do produto; sempre com forma + texto.
  // `prod` é preenchimento (selo, botão, moldura) com texto branco:
  // 7:1 no claro, 5.2:1 no escuro. Vermelho fundo nos dois temas, nunca rosa.
  prod: { default: '#a3261b', [DARK]: '#c9372c' },
  prodBg: { default: '#fdecea', [DARK]: '#3a1916' },
  prodText: { default: '#ffffff', [DARK]: '#ffffff' },
  // produção como texto sobre surface (≥ 4.5:1)
  prodInk: { default: '#a3261b', [DARK]: '#ff6b5e' },

  // Cartão grafite das telas de autenticação (login e consentimento OAuth).
  // No claro, o grafite noite contrasta com a página; no escuro a página já é
  // grafite noite, então o cartão sobe um degrau (#161b22) com contorno visível.
  authCard: { default: '#080a0f', [DARK]: '#161b22' },
  authCardBorder: { default: '#232a35', [DARK]: '#3d4757' },
  // Contorno do ladrilho do logotipo (sempre #080a0f): só aparece onde o fundo
  // em volta é o mesmo grafite (lateral escura, cartão de login). No claro, nada.
  markRing: { default: 'transparent', [DARK]: '#3d4757' },

  // véu atrás de modal, gaveta e menu lateral do celular
  overlay: { default: 'rgba(8,24,30,.42)', [DARK]: 'rgba(0,0,0,.6)' },

  // elevação, do mais baixo ao mais alto
  shadow: {
    default: '0 1px 3px rgba(16,24,40,.08), 0 1px 2px rgba(16,24,40,.06)',
    [DARK]: '0 1px 3px rgba(0,0,0,.5)',
  },
  shadowMenu: {
    default: '0 8px 24px rgba(16,24,40,.14)',
    [DARK]: '0 8px 24px rgba(0,0,0,.55)',
  },
  shadowDrawer: {
    default: '-12px 0 40px rgba(16,24,40,.18)',
    [DARK]: '-12px 0 40px rgba(0,0,0,.6)',
  },
  shadowModal: {
    default: '0 18px 48px rgba(16,24,40,.24)',
    [DARK]: '0 18px 48px rgba(0,0,0,.7)',
  },
});

/** Fontes: Work Sans (a da DM), servida pelo próprio portal. */
export const fonts = stylex.defineVars({
  sans: "'Work Sans', system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif",
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
});

export const space = stylex.defineVars({
  xs: '4px',
  sm: '8px',
  md: '16px',
  lg: '24px',
  xl: '40px',
  radius: '10px',
});
