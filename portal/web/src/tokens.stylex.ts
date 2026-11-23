import * as stylex from '@stylexjs/stylex';

const DARK = '@media (prefers-color-scheme: dark)';

/**
 * Tokens de cor/espaçamento do portal, com modo claro/escuro automático.
 *
 * Papéis, não amostras. Contraste (WCAG AA) conferido nos pares de uso:
 * texto ≥ 4.5:1 sobre surface e surfaceAlt; borderStrong ≥ 3:1 sobre surface.
 * Matizes neutros/azul provisórios até a identidade DM chegar: trocar aqui
 * `primary` (e só ele) quando a paleta da marca for definida.
 */
export const colors = stylex.defineVars({
  // superfícies
  bg: { default: '#f6f7f9', [DARK]: '#0f1115' },
  surface: { default: '#ffffff', [DARK]: '#171a21' },
  surfaceAlt: { default: '#f0f2f5', [DARK]: '#1e222b' },
  // bordas: `border` separa blocos; `borderStrong` delimita controles (≥ 3:1)
  border: { default: '#e2e5ea', [DARK]: '#2a2f3a' },
  borderStrong: { default: '#8b95a5', [DARK]: '#636d80' },
  // texto
  text: { default: '#1a1d23', [DARK]: '#e7eaf0' },
  textMuted: { default: '#616a78', [DARK]: '#9aa3b2' },
  // ação, foco e seleção (5.2:1 com o texto do botão no claro)
  primary: { default: '#2860f0', [DARK]: '#5b8bff' },
  primaryText: { default: '#ffffff', [DARK]: '#0b1020' },
  focus: { default: '#2860f0', [DARK]: '#8fb0ff' },

  // status — cada um com par texto/fundo; nunca só a cor (sempre rótulo).
  success: { default: '#1a7f45', [DARK]: '#45d888' },
  successBg: { default: '#e8f6ee', [DARK]: '#13291d' },
  danger: { default: '#c53025', [DARK]: '#ff6b5e' },
  dangerBg: { default: '#fdeeec', [DARK]: '#33171a' },
  // Atenção (não é erro): segredo mostrado uma vez, escrita habilitada, 4xx.
  warn: { default: '#8a5300', [DARK]: '#f2b557' },
  warnBg: { default: '#fff5e6', [DARK]: '#2e2410' },
  // Produção: o estado de maior risco do produto; sempre com forma + texto.
  prod: { default: '#a3261b', [DARK]: '#ff9187' },
  prodBg: { default: '#fdecea', [DARK]: '#3a1916' },

  shadow: {
    default: '0 1px 3px rgba(16,24,40,.08), 0 1px 2px rgba(16,24,40,.06)',
    [DARK]: '0 1px 3px rgba(0,0,0,.5)',
  },
});

export const space = stylex.defineVars({
  xs: '4px',
  sm: '8px',
  md: '16px',
  lg: '24px',
  xl: '40px',
  radius: '10px',
});
