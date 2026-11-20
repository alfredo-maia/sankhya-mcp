import * as stylex from '@stylexjs/stylex';
import { useState } from 'react';
import { colors, space } from './tokens.stylex';
import type { ReactNode, ButtonHTMLAttributes, InputHTMLAttributes } from 'react';

const s = stylex.create({
  card: {
    backgroundColor: colors.surface,
    border: `1px solid ${colors.border}`,
    borderRadius: space.radius,
    boxShadow: colors.shadow,
    padding: space.lg,
  },
  stack: { display: 'flex', flexDirection: 'column', gap: space.md },
  row: { display: 'flex', gap: space.sm, alignItems: 'center' },
  rowWrap: { display: 'flex', gap: space.sm, alignItems: 'center', flexWrap: 'wrap' },
  grow: { flex: 1, minWidth: 0 },

  btn: {
    appearance: 'none',
    border: `1px solid ${colors.border}`,
    borderRadius: 8,
    padding: `${space.sm} ${space.md}`,
    fontSize: 14,
    fontWeight: 600,
    cursor: { default: 'pointer', ':disabled': 'not-allowed' },
    opacity: { default: 1, ':disabled': 0.55 },
    backgroundColor: colors.surfaceAlt,
    color: colors.text,
    transitionProperty: 'filter, background-color',
    transitionDuration: '140ms',
    filter: { default: 'none', ':hover': 'brightness(0.97)' },
  },
  btnPrimary: {
    backgroundColor: colors.primary,
    color: colors.primaryText,
    borderColor: 'transparent',
  },
  btnDanger: {
    backgroundColor: 'transparent',
    color: colors.danger,
    borderColor: colors.border,
  },
  btnGhost: { backgroundColor: 'transparent', borderColor: 'transparent' },

  input: {
    width: '100%',
    boxSizing: 'border-box',
    border: `1px solid ${colors.border}`,
    borderRadius: 8,
    padding: `${space.sm} ${space.md}`,
    fontSize: 14,
    backgroundColor: colors.surface,
    color: colors.text,
    outline: { default: 'none', ':focus': 'none' },
    borderColor: { default: colors.border, ':focus': colors.primary },
  },
  label: { fontSize: 13, fontWeight: 600, color: colors.textMuted },
  field: { display: 'flex', flexDirection: 'column', gap: space.xs },

  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    fontSize: 12,
    fontWeight: 700,
    padding: `2px ${space.sm}`,
    borderRadius: 999,
    backgroundColor: colors.surfaceAlt,
    color: colors.textMuted,
    border: `1px solid ${colors.border}`,
  },
  badgeOk: { color: colors.success },
  badgeWarn: { color: colors.danger },

  table: { width: '100%', borderCollapse: 'collapse', fontSize: 14 },
  th: {
    textAlign: 'left',
    padding: space.sm,
    borderBottom: `1px solid ${colors.border}`,
    color: colors.textMuted,
    fontWeight: 600,
    fontSize: 12,
    textTransform: 'uppercase',
    letterSpacing: '.03em',
  },
  td: {
    padding: space.sm,
    borderBottom: `1px solid ${colors.border}`,
    verticalAlign: 'middle',
  },

  alert: {
    padding: space.md,
    borderRadius: 8,
    fontSize: 14,
    border: `1px solid ${colors.border}`,
  },
  alertErr: { color: colors.danger, borderColor: colors.danger },
  alertOk: { color: colors.success, borderColor: colors.success },

  h2: { fontSize: 20, fontWeight: 700, margin: 0 },
  muted: { color: colors.textMuted, fontSize: 13 },
  mono: {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: 13,
    wordBreak: 'break-all',
  },
});

type Variant = 'default' | 'primary' | 'danger' | 'ghost';

export function Button({
  variant = 'default',
  xstyle,
  ...rest
}: { variant?: Variant; xstyle?: stylex.StyleXStyles } & Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'style'
>) {
  const v =
    variant === 'primary'
      ? s.btnPrimary
      : variant === 'danger'
        ? s.btnDanger
        : variant === 'ghost'
          ? s.btnGhost
          : null;
  return <button {...rest} {...stylex.props(s.btn, v, xstyle)} />;
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} {...stylex.props(s.input)} />;
}

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label {...stylex.props(s.field)}>
      <span {...stylex.props(s.label)}>{label}</span>
      {children}
    </label>
  );
}

export function Card({ children, xstyle }: { children: ReactNode; xstyle?: stylex.StyleXStyles }) {
  return <section {...stylex.props(s.card, xstyle)}>{children}</section>;
}

export function Badge({
  children,
  tone,
}: {
  children: ReactNode;
  tone?: 'ok' | 'warn';
}) {
  return (
    <span {...stylex.props(s.badge, tone === 'ok' && s.badgeOk, tone === 'warn' && s.badgeWarn)}>
      {children}
    </span>
  );
}

export function Alert({ kind, children }: { kind: 'err' | 'ok'; children: ReactNode }) {
  return (
    <div {...stylex.props(s.alert, kind === 'err' ? s.alertErr : s.alertOk)} role="alert">
      {children}
    </div>
  );
}

const s2 = stylex.create({
  scroll: { width: '100%', overflowX: 'auto', WebkitOverflowScrolling: 'touch' },
  code: {
    position: 'relative',
    backgroundColor: colors.surfaceAlt,
    border: `1px solid ${colors.border}`,
    borderRadius: 8,
    padding: space.md,
    paddingTop: 36,
    overflowX: 'auto',
  },
  pre: {
    margin: 0,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: 12.5,
    lineHeight: 1.55,
    whiteSpace: 'pre',
  },
  copyBtn: {
    position: 'absolute',
    top: 6,
    right: 6,
    fontSize: 12,
    fontWeight: 700,
    padding: '4px 10px',
    borderRadius: 7,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.text,
    cursor: 'pointer',
  },
});

/** Faz a tabela rolar horizontalmente no celular sem quebrar o layout. */
export function Scroll({ children }: { children: ReactNode }) {
  return <div {...stylex.props(s2.scroll)}>{children}</div>;
}

export function CodeBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard?.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  }
  return (
    <div {...stylex.props(s2.code)}>
      <button type="button" onClick={copy} {...stylex.props(s2.copyBtn)}>
        {copied ? '✓ copiado' : 'copiar'}
      </button>
      <pre {...stylex.props(s2.pre)}>{text}</pre>
    </div>
  );
}

export const ui = s;
