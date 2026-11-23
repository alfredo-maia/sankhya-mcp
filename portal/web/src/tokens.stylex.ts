import * as stylex from '@stylexjs/stylex';

const DARK = '@media (prefers-color-scheme: dark)';

/** Tokens de cor/espaçamento do portal, com modo claro/escuro automático. */
export const colors = stylex.defineVars({
  bg: { default: '#f6f7f9', [DARK]: '#0f1115' },
  surface: { default: '#ffffff', [DARK]: '#171a21' },
  surfaceAlt: { default: '#f0f2f5', [DARK]: '#1e222b' },
  border: { default: '#e2e5ea', [DARK]: '#2a2f3a' },
  text: { default: '#1a1d23', [DARK]: '#e7eaf0' },
  textMuted: { default: '#616a78', [DARK]: '#9aa3b2' },
  primary: { default: '#2f6bff', [DARK]: '#5b8bff' },
  primaryText: { default: '#ffffff', [DARK]: '#0b1020' },
  danger: { default: '#d8392b', [DARK]: '#ff6b5e' },
  success: { default: '#1f9d55', [DARK]: '#45d888' },
  // Atenção (não é erro): segredo mostrado uma vez, escrita habilitada.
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
