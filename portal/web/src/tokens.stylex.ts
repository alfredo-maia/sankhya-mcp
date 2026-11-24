import * as stylex from '@stylexjs/stylex';

const DARK = '@media (prefers-color-scheme: dark)';
// Quem pede menos transparência no sistema recebe superfícies sólidas.
const SOLID = '@media (prefers-reduced-transparency: reduce)';
const DARK_SOLID = '@media (prefers-color-scheme: dark) and (prefers-reduced-transparency: reduce)';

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
 * Vidro líquido: cartões, barras e diálogos são lâminas translúcidas com
 * desfoque sobre um fundo de água nas cores da marca. A opacidade de cada
 * lâmina foi calculada para o texto manter AA no ponto mais saturado do fundo.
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
  // ≥ 4.5:1 também sobre o ponto mais saturado do fundo de água
  textMuted: { default: '#4a5361', [DARK]: '#b0bccc' },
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
  // Atenção (não é erro): segredo mostrado uma vez, escrita habilitada, 4xx.
  // No escuro, o laranja de destaque do site DM.
  warn: { default: '#8a5300', [DARK]: '#ff9d00' },
  warnBg: { default: '#fff5e6', [DARK]: '#2e2410' },
  // Produção: o estado de maior risco do produto; sempre com forma + texto.
  prod: { default: '#a3261b', [DARK]: '#ff9187' },
  prodBg: { default: '#fdecea', [DARK]: '#3a1916' },

  // Vidro líquido: superfícies translúcidas com desfoque sobre o fundo de água.
  // Opacidade mínima calculada para manter AA no pior ponto do fundo.
  glass: {
    default: 'rgba(255,255,255,.62)',
    [DARK]: 'rgba(15,19,26,.6)',
    [SOLID]: '#ffffff',
    [DARK_SOLID]: '#0f131a',
  },
  glassStrong: {
    default: 'rgba(255,255,255,.72)',
    [DARK]: 'rgba(15,19,26,.7)',
    [SOLID]: '#ffffff',
    [DARK_SOLID]: '#0f131a',
  },
  glassBorder: { default: 'rgba(16,40,48,.10)', [DARK]: 'rgba(148,163,184,.14)' },
  // reflexo na borda de cima: a luz batendo na lâmina d'água
  glassSheen: {
    default: 'inset 0 1px 0 rgba(255,255,255,.9)',
    [DARK]: 'inset 0 1px 0 rgba(255,255,255,.07)',
  },
  glassBlur: {
    default: 'blur(22px) saturate(170%)',
    [SOLID]: 'none',
  },
  // manchas do fundo de água (cores da marca, bem diluídas)
  waterA: { default: 'rgba(79,209,197,.36)', [DARK]: 'rgba(79,209,197,.24)' },
  waterB: { default: 'rgba(0,191,255,.24)', [DARK]: 'rgba(0,191,255,.14)' },
  waterC: { default: 'rgba(100,255,218,.28)', [DARK]: 'rgba(13,122,113,.32)' },
  // botão principal: degradê líquido teal → azul-petróleo (≥ 5:1 em todo o trecho)
  primaryFill: {
    default: 'linear-gradient(135deg, #0d7a71 0%, #0b6b8c 100%)',
    [DARK]: 'linear-gradient(135deg, #64ffda 0%, #4fd1c5 45%, #38bdf8 100%)',
  },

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
