import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import * as stylex from '@stylexjs/stylex';
import './stylex.css';
import './base.css';
import { colors } from './tokens.stylex';
import { AuthProvider } from './auth';
import { App } from './App';

// Estilos globais mínimos (reset + fundo/cor conforme tema).
const g = stylex.create({
  html: {
    backgroundColor: colors.bg,
    color: colors.text,
    fontFamily:
      'system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif',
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
