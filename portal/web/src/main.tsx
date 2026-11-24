import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import * as stylex from '@stylexjs/stylex';
import './stylex.css';
import './base.css';
import { colors, fonts } from './tokens.stylex';
import { AuthProvider } from './auth';
import { App } from './App';

// Estilos globais mínimos (reset + fundo/cor conforme tema).
const g = stylex.create({
  html: {
    backgroundColor: colors.bg,
    color: colors.text,
    fontFamily: fonts.sans,
    // rádios, checkboxes e barras nativas na cor da marca
    accentColor: colors.primary,
    // controles nativos (listas de select, checkboxes, autofill) seguem o tema
    colorScheme: 'light dark',
    // barra de rolagem fina: polegar borderStrong sobre o fundo
    scrollbarColor: `${colors.borderStrong} ${colors.bg}`,
    scrollbarWidth: 'thin',
    fontSize: 15,
    lineHeight: 1.5,
  },
});

// aplica tokens de tema no <html> e zera a margem do body
const root = document.documentElement;
root.setAttribute(
  'class',
  stylex.props(g.html).className ?? '',
);
document.body.style.margin = '0';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </StrictMode>,
);
