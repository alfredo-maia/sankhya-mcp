import * as stylex from '@stylexjs/stylex';
import { Children, cloneElement, forwardRef, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { colors, fonts, space } from './tokens.stylex';
import { isProductionEnv, envLabel, type Access } from './env';
import type { ReactNode, ButtonHTMLAttributes, InputHTMLAttributes, KeyboardEvent as ReactKeyboardEvent } from 'react';

const s = stylex.create({
  card: {
    backgroundColor: colors.surface,
    border: `1px solid ${colors.border}`,
    borderRadius: space.radius,
    padding: space.lg,
  },
  stack: { display: 'flex', flexDirection: 'column', gap: space.md },
  row: { display: 'flex', gap: space.sm, alignItems: 'center' },
  // fieldset só para desligar os campos de uma vez: sem a borda e o recuo do navegador
  fieldsetLimpo: { border: 'none', margin: 0, padding: 0, minWidth: 0 },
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
    // desativado com cor própria (não opacidade): o contraste não depende do fundo
    backgroundColor: { default: colors.surfaceAlt, ':disabled': colors.disabledBg },
    color: { default: colors.text, ':disabled': colors.disabledText },
    transitionProperty: 'filter, background-color',
    transitionDuration: '140ms',
    filter: { default: 'none', ':hover:not(:disabled)': 'brightness(0.92)' },
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
  },
  btnPrimary: {
    backgroundColor: { default: colors.primary, ':disabled': colors.disabledBg },
    color: { default: colors.primaryText, ':disabled': colors.disabledText },
    borderColor: { default: 'transparent', ':disabled': colors.border },
  },
  btnDanger: {
    backgroundColor: { default: 'transparent', ':disabled': colors.disabledBg },
    color: { default: colors.danger, ':disabled': colors.disabledText },
    borderColor: colors.border,
  },
  // secundário: sem fundo, mas com contorno leve para não parecer texto solto
  btnGhost: {
    backgroundColor: { default: 'transparent', ':disabled': colors.disabledBg },
    borderColor: colors.border,
  },

  input: {
    width: '100%',
    boxSizing: 'border-box',
    border: `1px solid ${colors.border}`,
    borderRadius: 8,
    padding: `${space.sm} ${space.md}`,
    fontSize: 14,
    backgroundColor: colors.surface,
    color: colors.text,
    // um só anel de foco: borda + 1px de sombra na cor de foco (2px, ≥ 3:1).
    // Contorno transparente só aparece no modo de alto contraste do sistema.
    borderColor: { default: colors.borderStrong, ':focus': colors.focus },
    boxShadow: { default: 'none', ':focus': `0 0 0 1px ${colors.focus}` },
    outline: { default: 'none', ':focus': '2px solid transparent' },
    '::placeholder': { color: colors.placeholder, opacity: 1 },
  },
  // inválido (aria-invalid): a borda fica vermelha também com foco; o anel de
  // foco vai para fora dela (contorno com folga), então os dois aparecem.
  inputInvalid: {
    borderColor: { default: colors.danger, ':focus': colors.danger },
    boxShadow: { default: 'none', ':focus': `0 0 0 1px ${colors.danger}` },
    outline: { default: 'none', ':focus': `2px solid ${colors.focus}` },
    outlineOffset: 2,
  },
  // valores técnicos (host, CIDR, URL): digitados em mono, como aparecem nas listas
  inputMono: {
    fontFamily: fonts.mono,
    fontSize: 13,
  },
  label: { fontSize: 13, fontWeight: 600, color: colors.textMuted },
  field: { display: 'flex', flexDirection: 'column', gap: space.xs },

  // Etiqueta: retângulo discreto, sem contorno, caixa normal. Cor de fundo
  // leve por significado; o texto sempre diz o estado.
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    fontSize: 12,
    fontWeight: 600,
    lineHeight: 1.5,
    padding: '0 6px',
    borderRadius: 4,
    backgroundColor: colors.surfaceAlt,
    color: colors.textMuted,
    whiteSpace: 'nowrap',
  },
  // Tons por significado (sempre com rótulo, nunca só a cor):
  // ok = funcionando · warn = atenção · err = falha · off = desligado/revogado
  badgeOk: { color: colors.success, backgroundColor: colors.successBg },
  badgeWarn: { color: colors.warn, backgroundColor: colors.warnBg },
  badgeErr: { color: colors.danger, backgroundColor: colors.dangerBg },
  badgeOff: { backgroundColor: 'transparent', color: colors.textMuted, paddingLeft: 0, paddingRight: 0 },

  // Estado em texto corrido: ponto de cor + palavra, sem caixa em volta.
  status: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 13.5,
    color: colors.text,
    whiteSpace: 'nowrap',
  },
  statusOff: { color: colors.textMuted },
  dot: { width: 7, height: 7, borderRadius: '50%', flexShrink: 0, backgroundColor: colors.borderStrong },
  dotOk: { backgroundColor: colors.success },
  dotWarn: { backgroundColor: colors.warn },
  dotErr: { backgroundColor: colors.danger },

  table: { width: '100%', borderCollapse: 'collapse', fontSize: 14 },
  th: {
    textAlign: 'left',
    padding: space.sm,
    // cabeçalho baixo, como o da lista de Clientes
    paddingTop: space.xs,
    paddingBottom: space.xs,
    borderBottom: `1px solid ${colors.border}`,
    color: colors.textMuted,
    fontWeight: 600,
    fontSize: 13,
    // tabela encostada no cartão (tableBleed): 1ª e última coluna com o recuo
    // da lista de Clientes, para o texto alinhar entre as telas
    paddingLeft: { default: null, ':first-child': { default: null, '@media (min-width: 641px)': space.md } },
    paddingRight: { default: null, ':last-child': { default: null, '@media (min-width: 641px)': space.md } },
  },
  td: {
    padding: space.sm,
    borderBottom: `1px solid ${colors.border}`,
    verticalAlign: 'middle',
    paddingLeft: { default: null, ':first-child': { default: null, '@media (min-width: 641px)': space.md } },
    paddingRight: { default: null, ':last-child': { default: null, '@media (min-width: 641px)': space.md } },
  },
  // Casca única das tabelas do admin: o cartão mantém o recuo (filtros, contagem),
  // a tabela vai de borda a borda como a lista de Clientes. No celular, sem sangria.
  tableBleed: { width: 'auto', marginInline: { default: `calc(-1 * ${space.lg})`, '@media (max-width: 640px)': 0 } },
  // Cartão que é só a tabela (Clientes, Tokens, Usuários): sem recuo, cabeçalho
  // encostado no topo, linhas e divisórias de borda a borda (também no celular).
  tableCard: { padding: 0, overflow: 'hidden' },
  // na última linha, a divisória some sob a borda do cartão (sem linha dupla)
  tableEnd: { marginBottom: -1 },

  alert: {
    padding: `${space.sm} ${space.md}`,
    borderRadius: 8,
    fontSize: 14,
    lineHeight: 1.5,
  },
  alertErr: { color: colors.danger, backgroundColor: colors.dangerBg },
  alertOk: { color: colors.success, backgroundColor: colors.successBg },
  alertWarn: { color: colors.warn, backgroundColor: colors.warnBg },
  // erro de carga: mensagem + ação de repetir na mesma faixa
  loadErr: { display: 'flex', alignItems: 'center', gap: space.md, flexWrap: 'wrap' },
  loadErrMsg: { flex: '1 1 240px', minWidth: 0 },
  // bloco estático de espera (sem brilho nem pulsação)
  skel: {
    display: 'block',
    height: 12,
    maxWidth: '100%',
    borderRadius: 4,
    backgroundColor: colors.surfaceAlt,
    boxShadow: `inset 0 0 0 1px ${colors.border}`,
  },

  // Selo de ambiente: produção tem forma própria (canto reto + ícone + caixa
  // alta), não só cor — o estado precisa ser legível sem distinguir cores.
  envBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    fontSize: 12,
    fontWeight: 600,
    lineHeight: 1.5,
    padding: '0 6px',
    borderRadius: 4,
    backgroundColor: colors.surfaceAlt,
    color: colors.textMuted,
    whiteSpace: 'nowrap',
  },
  // Produção é o único selo cheio: a diferença é de forma (preenchido) e de
  // palavra, não só de matiz.
  envProd: {
    backgroundColor: colors.prod,
    color: colors.prodText,
  },
  envProdDetail: { fontWeight: 500, color: colors.prodText },
  // homologação: neutro, mas presente (fundo um tom acima, texto cheio)
  envOther: { backgroundColor: colors.border, color: colors.text },
  accessWrite: {
    backgroundColor: colors.warnBg,
    color: colors.warn,
  },

  h2: { fontSize: 20, fontWeight: 700, margin: 0 },
  // título de página (h1)
  h1: { fontSize: 24, fontWeight: 700, margin: 0, letterSpacing: '-0.015em', lineHeight: 1.25 },
  // cabeçalho de página: título e descrição colados, ações alinhadas ao título
  pageHead: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: space.md,
    flexWrap: 'wrap',
    marginBottom: space.sm,
  },
  pageHeadText: { flex: '1 1 320px', display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 },
  pageLede: { margin: 0, color: colors.textMuted, fontSize: 14, maxWidth: '68ch', lineHeight: 1.5, textWrap: 'pretty' },
  pageActions: { display: 'flex', gap: space.sm, alignItems: 'center', flexWrap: 'wrap' },
  // escolha segmentada (2–4 opções mutuamente exclusivas)
  // colunas iguais: a largura não muda com a opção escolhida (linhas alinhadas)
  seg: {
    display: 'inline-grid',
    gridAutoFlow: 'column',
    gridAutoColumns: '1fr',
    borderRadius: 8,
    border: `1px solid ${colors.borderStrong}`,
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  segBtn: {
    appearance: 'none',
    border: 'none',
    borderLeft: { default: `1px solid ${colors.border}`, ':first-child': 'none' },
    padding: '6px 12px',
    fontSize: 13,
    fontWeight: 500,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    backgroundColor: { default: 'transparent', ':hover': colors.surfaceAlt },
    color: colors.textMuted,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: -2,
    // reserva a largura do rótulo em negrito: escolher não empurra as vizinhas
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    '::after': {
      content: 'attr(data-label)',
      fontWeight: 700,
      height: 0,
      overflow: 'hidden',
      visibility: 'hidden',
    },
  },
  // obrigatório sem escolha (após tentar salvar): contorno vermelho
  segInvalid: { borderColor: colors.danger, boxShadow: `0 0 0 1px ${colors.danger}` },
  // selecionado: fundo leve + contorno interno + peso 700 (não depende só da cor);
  // preenchimento sólido fica reservado a produção
  segOn: {
    backgroundColor: { default: colors.primaryBg, ':hover': colors.primaryBg },
    color: colors.text,
    fontWeight: 700,
    boxShadow: `inset 0 0 0 1px ${colors.primary}`,
  },
  segOnProd: {
    backgroundColor: { default: colors.prod, ':hover': colors.prod },
    color: colors.prodText,
    fontWeight: 700,
  },
  segOnWarn: {
    backgroundColor: { default: colors.warnBg, ':hover': colors.warnBg },
    color: colors.warn,
    fontWeight: 700,
    boxShadow: `inset 0 0 0 1px ${colors.warn}`,
  },
  // link com aparência de botão primário (navega, não executa ação)
  linkBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    borderRadius: 8,
    padding: `${space.sm} ${space.md}`,
    fontSize: 14,
    fontWeight: 600,
    textDecoration: 'none',
    backgroundColor: colors.primary,
    color: colors.primaryText,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
  },
  // link de texto: cor da marca, sublinhado fino e afastado
  link: {
    color: colors.primary,
    fontWeight: 600,
    textDecorationLine: 'underline',
    textDecorationThickness: '1px',
    textUnderlineOffset: '3px',
    textDecorationColor: { default: 'currentColor', ':hover': colors.primary },
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
    borderRadius: 2,
  },
  // ação em linha de tabela: só texto, sem caixa; sublinha ao passar o mouse
  textAction: {
    appearance: 'none',
    border: 'none',
    background: 'none',
    padding: '4px 2px',
    fontSize: 14,
    fontWeight: 600,
    color: colors.primary,
    cursor: 'pointer',
    textDecorationLine: { default: 'none', ':hover': 'underline' },
    textUnderlineOffset: '3px',
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
    borderRadius: 4,
  },
  textActionDanger: { color: colors.danger },
  // visível só para leitor de tela
  srOnly: {
    position: 'absolute',
    width: 1,
    height: 1,
    padding: 0,
    margin: -1,
    overflow: 'hidden',
    clip: 'rect(0,0,0,0)',
    whiteSpace: 'nowrap',
    borderWidth: 0,
  },
  // abas sublinhadas: uma linha só, sem caixa; a linha de base fica com quem envolve (ver Segurança)
  tabs: {
    display: 'flex',
    flexWrap: 'nowrap',
    gap: space.md,
    // no celular as abas rolam de lado em vez de empurrar a página
    overflowX: 'auto',
    scrollbarWidth: 'none',
    maxWidth: '100%',
  },
  tab: {
    appearance: 'none',
    border: 'none',
    borderBottom: '2px solid transparent',
    borderRadius: 0,
    padding: `10px ${space.xs} 8px`,
    fontSize: 14,
    fontWeight: 600,
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    backgroundColor: 'transparent',
    color: { default: colors.textMuted, ':hover': colors.text },
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: -2,
    scrollSnapAlign: 'start',
  },
  tabOn: { color: colors.text, borderBottomColor: colors.primary },
  // interruptor liga/desliga (role="switch")
  switchBtn: {
    appearance: 'none',
    display: 'inline-flex',
    alignItems: 'center',
    gap: space.sm,
    alignSelf: 'flex-start',
    padding: '4px 0',
    border: 'none',
    background: 'none',
    color: colors.text,
    font: 'inherit',
    fontSize: 14,
    fontWeight: 600,
    cursor: { default: 'pointer', ':disabled': 'not-allowed' },
    opacity: { default: 1, ':disabled': 0.55 },
    outline: { default: 'none' },
    ':focus-visible > span:first-child': { boxShadow: `0 0 0 2px ${colors.bg}, 0 0 0 4px ${colors.focus}` },
  },
  switchTrack: {
    position: 'relative',
    width: 36,
    height: 20,
    flexShrink: 0,
    borderRadius: 999,
    backgroundColor: colors.borderStrong,
    transition: 'background-color 160ms cubic-bezier(0.16, 1, 0.3, 1)',
  },
  switchTrackOn: { backgroundColor: colors.primary },
  switchThumb: {
    position: 'absolute',
    top: 2,
    left: 2,
    width: 16,
    height: 16,
    borderRadius: '50%',
    backgroundColor: '#ffffff',
    boxShadow: '0 1px 2px rgba(0, 0, 0, 0.3)',
    transition: 'transform 160ms cubic-bezier(0.16, 1, 0.3, 1)',
    '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
  },
  switchThumbOn: { transform: 'translateX(16px)' },
  muted: { color: colors.textMuted, fontSize: 13 },
  mono: {
    fontFamily: fonts.mono,
    fontSize: 13,
    wordBreak: 'break-all',
  },
  // URL e identificador em linha: quebra em hífen ou nos <wbr> de breakableUrl(), nunca no meio de "https://"
  monoWords: { wordBreak: 'normal', overflowWrap: 'break-word' },
  monoUrlHead: { whiteSpace: 'nowrap' },

  // Seções de formulário
  section: { display: 'flex', flexDirection: 'column', gap: space.sm },
  sectionHead: { display: 'flex', flexDirection: 'column', gap: space.xs },
  sectionTitle: { fontSize: 15, fontWeight: 700, color: colors.text },
  sectionDesc: { fontSize: 12.5, color: colors.textMuted, lineHeight: 1.45 },
  sectionDivider: { borderTop: `1px solid ${colors.border}`, paddingTop: space.md },
  details: { display: 'block' },
  // seta própria (Icon em [data-chevron], gira ao abrir; ver base.css)
  summary: {
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'flex-start',
    gap: space.sm,
    borderRadius: 6,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 4,
  },
  detailsBody: { marginTop: space.md },
  sectionGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
    gap: space.md,
    // alinha os campos pela base: rótulos de 1 ou 2 linhas deixam os inputs
    // na mesma altura dentro da linha.
    alignItems: 'end',
  },

  // Descrição do campo: linha discreta sob o controle, ligada por aria-describedby
  hint: {
    fontSize: 12.5,
    fontWeight: 400,
    lineHeight: 1.45,
    color: colors.textMuted,
    maxWidth: '68ch',
  },
});

type Variant = 'default' | 'primary' | 'danger' | 'ghost';

type ButtonProps = { variant?: Variant; xstyle?: stylex.StyleXStyles } & Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'style'
>;

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'default', xstyle, ...rest },
  ref,
) {
  const v =
    variant === 'primary'
      ? s.btnPrimary
      : variant === 'danger'
        ? s.btnDanger
        : variant === 'ghost'
          ? s.btnGhost
          : null;
  return <button ref={ref} {...rest} {...stylex.props(s.btn, v, xstyle)} />;
});

export function Input({ mono, ...props }: InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }) {
  const bad = props['aria-invalid'] === true || props['aria-invalid'] === 'true';
  return <input {...props} {...stylex.props(s.input, mono && s.inputMono, bad && s.inputInvalid)} />;
}

/** Descrição de um campo: texto discreto, sem botão nem foco extra no Tab. */
export function Hint({ text, id }: { text: ReactNode; id?: string }) {
  return (
    <span id={id} {...stylex.props(s.hint)}>
      {text}
    </span>
  );
}

const DESCRIBABLE = new Set<unknown>(['input', 'select', 'textarea', Input, Switch]);

/** Liga `id` ao primeiro input/select/textarea dentro de `node` (somando ao aria-describedby existente). */
function withDescribedBy(node: ReactNode, id: string): ReactNode {
  let done = false;
  function walk(n: ReactNode): ReactNode {
    return Children.map(n, (child) => {
      if (done || !isValidElement<{ children?: ReactNode; 'aria-describedby'?: string }>(child)) {
        return child;
      }
      if (DESCRIBABLE.has(child.type)) {
        done = true;
        const prev = child.props['aria-describedby'];
        return cloneElement(child, { 'aria-describedby': prev ? `${prev} ${id}` : id });
      }
      if (child.props.children == null) return child;
      const inner = walk(child.props.children);
      return done ? cloneElement(child, undefined, inner) : child;
    });
  }
  const out = walk(node);
  return done ? out : node;
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  const hintId = useId();
  return (
    <div {...stylex.props(s.field)}>
      <label {...stylex.props(s.field)}>
        <span {...stylex.props(s.label)}>{label}</span>
        {hint ? withDescribedBy(children, hintId) : children}
      </label>
      {hint && <Hint id={hintId} text={hint} />}
    </div>
  );
}

/** Grupo de campos com título e descrição curta. */
export function Section({
  title,
  desc,
  divider,
  collapsible,
  defaultOpen,
  children,
}: {
  title: string;
  desc?: string;
  divider?: boolean;
  /** recolhível (seções opcionais); abre sozinha se `defaultOpen` */
  collapsible?: boolean;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  if (collapsible) {
    return (
      <details
        open={defaultOpen}
        {...stylex.props(s.section, divider && s.sectionDivider, s.details)}
      >
        <summary {...stylex.props(s.summary)}>
          <span data-chevron style={{ marginTop: 3 }}>
            <Icon name="chevron-down" />
          </span>
          <span {...stylex.props(s.sectionHead)}>
            <span {...stylex.props(s.sectionTitle)}>{title}</span>
            {desc && <span {...stylex.props(s.sectionDesc)}>{desc}</span>}
          </span>
        </summary>
        <div {...stylex.props(s.sectionGrid, s.detailsBody)}>{children}</div>
      </details>
    );
  }
  return (
    <div {...stylex.props(s.section, divider && s.sectionDivider)}>
      <div {...stylex.props(s.sectionHead)}>
        <span {...stylex.props(s.sectionTitle)}>{title}</span>
        {desc && <span {...stylex.props(s.sectionDesc)}>{desc}</span>}
      </div>
      <div {...stylex.props(s.sectionGrid)}>{children}</div>
    </div>
  );
}

/** Cabeçalho de página: h1 + descrição (4–8px) e ações à direita do título. */
export function PageHeader({
  title,
  lede,
  actions,
}: {
  title: ReactNode;
  lede?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header {...stylex.props(s.pageHead)}>
      <div {...stylex.props(s.pageHeadText)}>
        <h1 {...stylex.props(s.h1)}>{title}</h1>
        {lede && <p {...stylex.props(s.pageLede)}>{lede}</p>}
      </div>
      {actions && <div {...stylex.props(s.pageActions)}>{actions}</div>}
    </header>
  );
}

/**
 * Escolha segmentada acessível (radiogroup). `tone` por opção pinta a escolha
 * de risco: 'prod' (vermelho cheio) e 'warn' (âmbar), o resto fica neutro.
 */
export function Segmented<T extends string>({
  items,
  value,
  onChange,
  label,
  invalid,
  describedBy,
}: {
  items: { id: T; label: ReactNode; tone?: 'prod' | 'warn' }[];
  value: T | null;
  onChange: (id: T) => void;
  label: string;
  /** obrigatório não preenchido: borda vermelha + aria-invalid */
  invalid?: boolean;
  describedBy?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      onKeyDown={(e) => {
        const i = items.findIndex((it) => it.id === value);
        const next = arrowIndex(e, i, items.length);
        if (next === null) return;
        e.preventDefault();
        onChange(items[next].id);
        (e.currentTarget.children[next] as HTMLElement | undefined)?.focus();
      }}
      {...stylex.props(s.seg, invalid && s.segInvalid)}
    >
      {items.map((it, i) => {
        const on = value === it.id;
        return (
          <button
            key={it.id}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on || (value === null && i === 0) ? 0 : -1}
            onClick={() => onChange(it.id)}
            data-label={typeof it.label === 'string' ? it.label : undefined}
            {...stylex.props(
              s.segBtn,
              on && (it.tone === 'prod' ? s.segOnProd : it.tone === 'warn' ? s.segOnWarn : s.segOn),
            )}
          >
            {it.label}
          </button>
        );
      })}
    </div>
  );
}

export function Card({ children, xstyle }: { children: ReactNode; xstyle?: stylex.StyleXStyles }) {
  return <section {...stylex.props(s.card, xstyle)}>{children}</section>;
}

// ───────────── Estado vazio ─────────────
// Um só padrão para "nada aqui ainda": frase centrada e, se houver, uma ação.
// Sem cabeçalho de tabela vazio em cima.
const se = stylex.create({
  box: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: space.md,
    paddingBlock: space.xl,
    paddingInline: space.md,
    textAlign: 'center',
  },
  text: { margin: 0, maxWidth: '52ch', fontSize: 14, lineHeight: 1.5, color: colors.textMuted },
});

export function EmptyState({
  children,
  action,
  role,
}: {
  /** a frase: o que falta e onde resolver */
  children: ReactNode;
  /** no máximo uma ação (botão ou link) */
  action?: ReactNode;
  /** "status" para o texto de carregamento */
  role?: 'status';
}) {
  return (
    <div role={role} {...stylex.props(se.box)}>
      <p {...stylex.props(se.text)}>{children}</p>
      {action}
    </div>
  );
}

export function Badge({
  children,
  tone,
}: {
  children: ReactNode;
  tone?: 'ok' | 'warn' | 'err' | 'off';
}) {
  const t =
    tone === 'ok'
      ? s.badgeOk
      : tone === 'warn'
        ? s.badgeWarn
        : tone === 'err'
          ? s.badgeErr
          : tone === 'off'
            ? s.badgeOff
            : null;
  return (
    <span {...stylex.props(s.badge, t)}>
      {children}
    </span>
  );
}

/** Estado em texto: ponto de cor + palavra (ex.: tokens, usuários, redes). */
export function Status({
  children,
  tone,
}: {
  children: ReactNode;
  tone?: 'ok' | 'warn' | 'err' | 'off';
}) {
  const d = tone === 'ok' ? s.dotOk : tone === 'warn' ? s.dotWarn : tone === 'err' ? s.dotErr : null;
  return (
    <span {...stylex.props(s.status, tone === 'off' && s.statusOff)}>
      <span {...stylex.props(s.dot, d)} aria-hidden="true" />
      {children}
    </span>
  );
}

export function Alert({
  kind,
  children,
  live = true,
}: {
  kind: 'err' | 'ok' | 'warn';
  children: ReactNode;
  /** false: aviso que já vem com a página (não é anunciado como novidade) */
  live?: boolean;
}) {
  const tone = kind === 'err' ? s.alertErr : kind === 'warn' ? s.alertWarn : s.alertOk;
  return (
    <div {...stylex.props(s.alert, tone)} role={live ? (kind === 'ok' ? 'status' : 'alert') : undefined}>
      {children}
    </div>
  );
}

/** Falha ao carregar uma lista: diz o que houve e oferece repetir. */
export function LoadError({ message, onRetry }: { message: ReactNode; onRetry: () => void }) {
  return (
    <div {...stylex.props(s.alert, s.alertErr, s.loadErr)} role="alert">
      <span {...stylex.props(s.loadErrMsg)}>{message}</span>
      <Button onClick={onRetry}>Tentar de novo</Button>
    </div>
  );
}

/** Marcador de espera com o tamanho do conteúdo que vem (estático). */
export function Skeleton({ width = '100%', height }: { width?: number | string; height?: number }) {
  return <span {...stylex.props(s.skel)} style={{ width, height }} aria-hidden="true" />;
}

/**
 * Ambiente do cliente. Produção (mesma regra do MCP) ganha selo próprio;
 * rótulos livres reconhecidos como produção mostram o rótulo original junto.
 */
export function EnvBadge({ environment }: { environment: string | null | undefined }) {
  const prod = isProductionEnv(environment);
  const label = envLabel(environment);
  if (!prod) return <span {...stylex.props(s.envBadge, s.envOther)}>{label}</span>;
  const custom = label.toLowerCase() !== 'produção';
  return (
    <span {...stylex.props(s.envBadge, s.envProd)} title="Ambiente de produção">
      Produção
      {custom && <span {...stylex.props(s.envProdDetail)}>· {label}</span>}
    </span>
  );
}

/** Nível de acesso: escrita é destacada; leitura fica neutra. */
export function AccessBadge({ access }: { access: Access }) {
  if (access === 'write') {
    return (
      <span {...stylex.props(s.envBadge, s.accessWrite)}>
        escrita
      </span>
    );
  }
  return <span {...stylex.props(s.envBadge)}>só leitura</span>;
}

const s2 = stylex.create({
  // position: relative segura filhos absolutos (ex.: srOnly) dentro da rolagem
  scroll: { position: 'relative', width: '100%', overflowX: 'auto', WebkitOverflowScrolling: 'touch' },
  code: {
    backgroundColor: colors.surfaceAlt,
    border: `1px solid ${colors.border}`,
    borderRadius: 8,
    minWidth: 0,
  },
  // barra acima do código: rótulo + Copiar (o botão nunca cobre o texto)
  codeHead: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    padding: `4px 6px 4px ${space.md}`,
    borderBottom: `1px solid ${colors.border}`,
  },
  codeLabel: { fontSize: 13, fontWeight: 600, color: colors.textMuted, minWidth: 0 },
  pre: {
    margin: 0,
    padding: space.md,
    fontFamily: fonts.mono,
    fontSize: 12.5,
    lineHeight: 1.55,
    // comando não quebra no meio da palavra: a linha longa rola dentro do bloco
    whiteSpace: 'pre',
    overflowX: 'auto',
    scrollbarColor: `${colors.borderStrong} transparent`,
    scrollbarWidth: 'thin',
  },
  // Copiar à direita mesmo sem rótulo
  copyBtn: { flexShrink: 0, marginLeft: 'auto' },
});

/** Faz a tabela rolar horizontalmente no celular sem quebrar o layout. */
export function Scroll({ children, xstyle }: { children: ReactNode; xstyle?: stylex.StyleXStyles }) {
  return <div {...stylex.props(s2.scroll, xstyle)}>{children}</div>;
}

/**
 * Copia texto e diz a verdade sobre o resultado. A API de clipboard só existe
 * em contexto seguro (HTTPS/localhost); fora dele cai no execCommand.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* tenta o fallback */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

type CopyState = 'idle' | 'ok' | 'fail';

function useCopy(onCopied?: () => void) {
  const [state, setState] = useState<CopyState>('idle');
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  async function copy(text: string) {
    const ok = await copyText(text);
    setState(ok ? 'ok' : 'fail');
    if (ok) onCopied?.();
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), ok ? 2000 : 4000);
  }
  return { state, copy };
}

/** Botão de copiar com retorno visível e anunciado (aria-live). */
/** Ícones de traço (1.8px), herdam a cor do texto. */
export function Icon({ name, size = 14 }: { name: 'check' | 'x' | 'chevron-down'; size?: number }) {
  const d =
    name === 'check' ? 'M3 8.5 6.5 12 13 4.5' : name === 'x' ? 'M4 4l8 8M12 4l-8 8' : 'M4 6l4 4 4-4';
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      width={size}
      height={size}
      style={{ flexShrink: 0, verticalAlign: '-0.15em' }}
    >
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const Copied = () => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
    <Icon name="check" /> Copiado
  </span>
);

export function CopyButton({
  value,
  label = 'Copiar',
  variant,
  onCopied,
}: {
  value: string;
  label?: string;
  variant?: Variant;
  onCopied?: () => void;
}) {
  const { state, copy } = useCopy(onCopied);
  return (
    <Button type="button" variant={variant} onClick={() => copy(value)}>
      <span aria-live="polite">
        {state === 'ok' ? <Copied /> : state === 'fail' ? 'Não copiou — selecione e copie' : label}
      </span>
    </Button>
  );
}

const so = stylex.create({
  box: {
    display: 'flex',
    flexDirection: 'column',
    gap: space.sm,
    padding: space.md,
    borderRadius: 8,
    backgroundColor: colors.warnBg,
  },
  head: { color: colors.warn, fontSize: 14, lineHeight: 1.45 },
  value: {
    display: 'block',
    padding: `${space.sm} ${space.md}`,
    borderRadius: 6,
    backgroundColor: colors.surface,
    border: `1px solid ${colors.borderStrong}`,
    color: colors.text,
    userSelect: 'all',
  },
  done: { color: colors.success, fontSize: 13, fontWeight: 600 },
});

/**
 * Segredo mostrado uma única vez (token de agente). Avisa em tom de atenção,
 * deixa o valor selecionável com um clique e confirma a cópia.
 */
export function SecretOnce({
  value,
  noun,
  copied,
  onCopied,
  children,
}: {
  value: string;
  /** ex.: "o token" / "a chave" */
  noun: string;
  copied: boolean;
  onCopied: () => void;
  children?: ReactNode;
}) {
  return (
    <div {...stylex.props(so.box)}>
      <span {...stylex.props(so.head)}>
        <strong>Copie agora:</strong> {noun} aparece só esta vez. Se perder, revogue e gere{' '}
        {noun.startsWith('a ') ? 'outra' : 'outro'}.
      </span>
      <code {...stylex.props(ui.mono, so.value)}>{value}</code>
      <div {...stylex.props(ui.rowWrap)}>
        <CopyButton value={value} label={`Copiar ${noun.replace(/^(o|a) /, '')}`} variant="primary" onCopied={onCopied} />
        {children}
      </div>
      {copied && (
        <span {...stylex.props(so.done)}>
          <Icon name="check" /> Copiado. Guarde em local seguro.
        </span>
      )}
    </div>
  );
}

// esquema + primeiro pedaço do host ficam colados ("https://sankhya-"), para "https://" nunca quebrar
const SCHEME_HEAD_RE = /^[a-z][a-z0-9+.-]*:\/\/[^/?#\s.-]*[.-]?/i;

/** URL com pontos de quebra (<wbr>) depois de / ? & = (e de "." no host). "https://" nunca quebra. */
export function breakableUrl(url: string): ReactNode[] {
  const head = SCHEME_HEAD_RE.exec(url)?.[0] ?? '';
  const out: ReactNode[] = head ? [<span key="h" {...stylex.props(ui.monoUrlHead)}>{head}</span>, <wbr key="hw" />] : [];
  let inHost = head !== '' && !/[/?#]/.test(url.slice(head.length, head.length + 1));
  let seg = '';
  let n = 0;
  for (const ch of url.slice(head.length)) {
    seg += ch;
    if (ch === '/' || ch === '?' || ch === '#') inHost = false;
    if (ch === '/' || ch === '?' || ch === '&' || ch === '=' || (inHost && ch === '.')) {
      out.push(seg, <wbr key={`w${n++}`} />);
      seg = '';
    }
  }
  if (seg) out.push(seg);
  return out;
}

export function CodeBlock({
  text,
  label,
  onCopied,
}: {
  text: string;
  /** rótulo na barra acima do código, ex.: "Comando" ou o nome do arquivo */
  label?: string;
  onCopied?: () => void;
}) {
  return (
    <div {...stylex.props(s2.code)}>
      <div {...stylex.props(s2.codeHead)}>
        {label && <span {...stylex.props(s2.codeLabel)}>{label}</span>}
        <span {...stylex.props(s2.copyBtn)}>
          <CopyButton value={text} variant="ghost" onCopied={onCopied} />
        </span>
      </div>
      <pre tabIndex={0} {...stylex.props(s2.pre)}>
        <code>{text}</code>
      </pre>
    </div>
  );
}

// ───────────────────────── Diálogos ─────────────────────────
// Um só comportamento para modal, painel lateral e confirmação: foco inicial,
// Tab preso dentro, Esc fecha, foco volta para quem abriu, rolagem da página
// travada. Animações respeitam prefers-reduced-motion.
const REDUCED = '@media (prefers-reduced-motion: reduce)';

const fadeIn = stylex.keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });
const rise = stylex.keyframes({
  from: { opacity: 0, transform: 'translateY(6px)' },
  to: { opacity: 1, transform: 'translateY(0)' },
});
const slideIn = stylex.keyframes({
  from: { transform: 'translateX(24px)', opacity: 0 },
  to: { transform: 'translateX(0)', opacity: 1 },
});

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

// Pilha de diálogos abertos: só o do topo reage a Esc e prende o Tab
// (ex.: confirmação aberta por cima do painel lateral).
const dialogStack: object[] = [];
// Trava de rolagem da página compartilhada pela pilha: liga no primeiro diálogo
// e só volta quando o último fecha. Guardar o overflow por diálogo deixava a
// página presa em 'hidden' quando dois diálogos fechavam juntos (ex.: confirmar
// "descartar alterações" por cima do painel lateral).
let bodyOverflowBefore: string | null = null;
function lockBodyScroll() {
  if (bodyOverflowBefore === null) {
    bodyOverflowBefore = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
}
function unlockBodyScroll() {
  if (dialogStack.length === 0 && bodyOverflowBefore !== null) {
    document.body.style.overflow = bodyOverflowBefore === 'hidden' ? '' : bodyOverflowBefore;
    bodyOverflowBefore = null;
  }
}

export function useDialog(
  open: boolean,
  panelRef: React.RefObject<HTMLElement>,
  onEscape: () => void,
  initialRef?: React.RefObject<HTMLElement>,
  /** seletor do foco inicial dentro do painel (ex.: primeiro campo) */
  initialSelector?: string,
) {
  const escFn = useRef(onEscape);
  escFn.current = onEscape;
  useEffect(() => {
    if (!open) return;
    const me = {};
    dialogStack.push(me);
    const isTop = () => dialogStack[dialogStack.length - 1] === me;
    const opener = document.activeElement as HTMLElement | null;
    const first =
      initialRef?.current ??
      (initialSelector ? panelRef.current?.querySelector<HTMLElement>(initialSelector) : null) ??
      panelRef.current?.querySelector<HTMLElement>(FOCUSABLE) ??
      null;
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (!isTop()) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        escFn.current();
        return;
      }
      if (e.key !== 'Tab' || !panelRef.current) return;
      const els = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null,
      );
      if (els.length === 0) return;
      const a = els[0];
      const z = els[els.length - 1];
      if (e.shiftKey && document.activeElement === a) {
        e.preventDefault();
        z.focus();
      } else if (!e.shiftKey && document.activeElement === z) {
        e.preventDefault();
        a.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    lockBodyScroll();
    return () => {
      window.removeEventListener('keydown', onKey);
      const i = dialogStack.indexOf(me);
      if (i >= 0) dialogStack.splice(i, 1);
      unlockBodyScroll();
      opener?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

const m = stylex.create({
  overlay: {
    position: 'fixed',
    inset: 0,
    zIndex: 100,
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'center',
    padding: space.md,
    overflowY: 'auto',
    backgroundColor: colors.overlay,
    animationName: fadeIn,
    animationDuration: { default: '140ms', [REDUCED]: '0s' },
  },
  panel: {
    position: 'relative',
    width: '100%',
    maxWidth: 820,
    marginTop: space.xl,
    marginBottom: space.xl,
    backgroundColor: colors.surface,
    color: colors.text,
    border: `1px solid ${colors.border}`,
    borderRadius: 12,
    boxShadow: colors.shadowModal,
    animationName: rise,
    animationDuration: { default: '180ms', [REDUCED]: '0s' },
    animationTimingFunction: 'cubic-bezier(.2,.8,.2,1)',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    padding: `${space.md} ${space.lg}`,
    borderBottom: `1px solid ${colors.border}`,
  },
  title: {
    margin: 0,
    fontSize: 16,
    fontWeight: 700,
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  close: {
    appearance: 'none',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    border: `1px solid ${colors.borderStrong}`,
    backgroundColor: colors.surfaceAlt,
    color: colors.text,
    borderRadius: 8,
    width: 36,
    height: 36,
    flexShrink: 0,
    cursor: 'pointer',
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
  },
  closeIcon: { width: 14, height: 14 },
  body: { padding: space.lg, display: 'flex', flexDirection: 'column', gap: space.lg },

  drawerOverlay: {
    position: 'fixed',
    inset: 0,
    zIndex: 90,
    backgroundColor: colors.overlay,
    animationName: fadeIn,
    animationDuration: { default: '140ms', [REDUCED]: '0s' },
  },
  drawer: {
    position: 'fixed',
    top: 0,
    right: 0,
    bottom: 0,
    zIndex: 91,
    width: 'min(720px, 100vw)',
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: colors.surface,
    color: colors.text,
    borderLeft: `1px solid ${colors.border}`,
    boxShadow: colors.shadowDrawer,
    animationName: slideIn,
    animationDuration: { default: '200ms', [REDUCED]: '0s' },
    animationTimingFunction: 'cubic-bezier(.2,.8,.2,1)',
  },
  // formulário curto (poucos campos ou lista simples): painel estreito
  drawerSm: { width: 'min(480px, 100vw)' },
  drawerBody: {
    flex: 1,
    overflowY: 'auto',
    padding: space.lg,
    display: 'flex',
    flexDirection: 'column',
    gap: space.lg,
  },
  drawerFooter: {
    display: 'flex',
    gap: space.sm,
    alignItems: 'center',
    flexWrap: 'wrap',
    padding: `${space.md} ${space.lg}`,
    borderTop: `1px solid ${colors.border}`,
    backgroundColor: 'transparent',
  },
});

function CloseButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button type="button" onClick={onClick} {...stylex.props(m.close)} aria-label={label}>
      <svg viewBox="0 0 14 14" aria-hidden="true" {...stylex.props(m.closeIcon)}>
        <path d="M2 2l10 10M12 2 2 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    </button>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useDialog(open, panelRef, onClose);
  if (!open) return null;
  // no <body>: um ancestral com backdrop-filter prenderia o position: fixed
  return createPortal(
    <div {...stylex.props(m.overlay)} onClick={onClose} role="presentation">
      <div
        ref={panelRef}
        {...stylex.props(m.panel)}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
      >
        <div {...stylex.props(m.header)}>
          <h2 id="modal-title" {...stylex.props(m.title)}>
            {title}
          </h2>
          <CloseButton onClick={onClose} label="Fechar" />
        </div>
        <div {...stylex.props(m.body)}>{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/** Painel lateral para formulários longos: a lista continua visível atrás. */
export function Drawer({
  open,
  title,
  onClose,
  footer,
  size = 'md',
  children,
}: {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  /** sm ≈ 480px para formulários curtos; md = 720px (padrão) */
  size?: 'sm' | 'md';
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  // formulário: o foco começa no primeiro campo, não no botão fechar
  useDialog(open, panelRef, onClose, undefined, '[data-drawer-body] input, [data-drawer-body] select');
  if (!open) return null;
  return createPortal(
    <>
      <div {...stylex.props(m.drawerOverlay)} onClick={onClose} role="presentation" />
      <div
        ref={panelRef}
        {...stylex.props(m.drawer, size === 'sm' && m.drawerSm)}
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-title"
      >
        <div {...stylex.props(m.header)}>
          <h2 id="drawer-title" {...stylex.props(m.title)}>
            {title}
          </h2>
          <CloseButton onClick={onClose} label="Fechar painel" />
        </div>
        <div {...stylex.props(m.drawerBody)} data-drawer-body="">
          {children}
        </div>
        {footer && <div {...stylex.props(m.drawerFooter)}>{footer}</div>}
      </div>
    </>,
    document.body,
  );
}

// ───────────────────────── Confirmação ─────────────────────────
// Diálogo sóbrio para ações de risco (escrita em produção, ativador,
// exclusões). Foco inicial em "Cancelar".
const d = stylex.create({
  overlay: {
    position: 'fixed',
    inset: 0,
    zIndex: 120,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.md,
    backgroundColor: colors.overlay,
    animationName: fadeIn,
    animationDuration: { default: '120ms', [REDUCED]: '0s' },
  },
  panel: {
    width: '100%',
    maxWidth: 480,
    boxSizing: 'border-box',
    backgroundColor: colors.surface,
    color: colors.text,
    border: `1px solid ${colors.border}`,
    borderRadius: 12,
    boxShadow: colors.shadowModal,
    padding: space.lg,
    display: 'flex',
    flexDirection: 'column',
    gap: space.md,
    animationName: rise,
    animationDuration: { default: '160ms', [REDUCED]: '0s' },
    animationTimingFunction: 'cubic-bezier(.2,.8,.2,1)',
  },
  panelProd: { borderColor: colors.prod, borderWidth: 2 },
  title: { margin: 0, fontSize: 17, fontWeight: 700, lineHeight: 1.35 },
  body: { display: 'flex', flexDirection: 'column', gap: space.sm, fontSize: 14, lineHeight: 1.5 },
  actions: {
    display: 'flex',
    gap: space.sm,
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    marginTop: space.xs,
  },
  btnProd: { backgroundColor: colors.prod, color: colors.prodText, borderColor: 'transparent' },
  btnDangerFill: {
    backgroundColor: { default: colors.dangerFill, ':disabled': colors.disabledBg },
    color: { default: colors.dangerFillText, ':disabled': colors.disabledText },
    borderColor: { default: 'transparent', ':disabled': colors.border },
  },
});

export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  tone = 'primary',
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  /** 'prod' = risco em produção; 'danger' = irreversível; 'primary' = comum. */
  tone?: 'primary' | 'danger' | 'prod';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  useDialog(
    open,
    panelRef,
    () => {
      if (!busyRef.current) onCancel();
    },
    cancelRef,
  );

  if (!open) return null;
  return createPortal(
    <div {...stylex.props(d.overlay)} onClick={busy ? undefined : onCancel} role="presentation">
      <div
        ref={panelRef}
        {...stylex.props(d.panel, tone === 'prod' && d.panelProd)}
        onClick={(e) => e.stopPropagation()}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-body"
      >
        <h2 id="confirm-title" {...stylex.props(d.title)}>
          {title}
        </h2>
        {children && (
          <div id="confirm-body" {...stylex.props(d.body)}>
            {children}
          </div>
        )}
        <div {...stylex.props(d.actions)}>
          <Button
            ref={cancelRef}
            type="button"
            variant={tone === 'danger' ? 'ghost' : 'default'}
            onClick={onCancel}
            disabled={busy}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variant="primary"
            xstyle={tone === 'prod' ? d.btnProd : tone === 'danger' ? d.btnDangerFill : undefined}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? 'Aguarde…' : confirmLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Setas do teclado em grupos de opção (abas, radiogroup): devolve o próximo
 * índice ou null se a tecla não é de navegação. Home/End vão às pontas.
 */
export function arrowIndex(e: { key: string }, i: number, n: number): number | null {
  if (n === 0) return null;
  const cur = i < 0 ? 0 : i;
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') return (cur + 1) % n;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') return (cur - 1 + n) % n;
  if (e.key === 'Home') return 0;
  if (e.key === 'End') return n - 1;
  return null;
}

/** Abas acessíveis (role tablist/tab + aria-selected), um estilo só no portal. */
export function Tabs<T extends string>({
  items,
  value,
  onChange,
  label,
}: {
  items: { id: T; label: ReactNode }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  // aba ativa sempre visível quando a lista rola de lado (celular, link direto para a aba)
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [value]);
  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      onKeyDown={(e) => {
        const i = items.findIndex((it) => it.id === value);
        const next = arrowIndex(e, i, items.length);
        if (next === null) return;
        e.preventDefault();
        onChange(items[next].id);
        (e.currentTarget.children[next] as HTMLElement | undefined)?.focus();
      }}
      {...stylex.props(s.tabs)}
    >
      {items.map((it) => (
        <button
          key={it.id}
          type="button"
          role="tab"
          aria-selected={value === it.id}
          tabIndex={value === it.id ? 0 : -1}
          onClick={() => onChange(it.id)}
          {...stylex.props(s.tab, value === it.id && s.tabOn)}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

/** Interruptor liga/desliga. Dentro de <Field> o rótulo do campo vira o nome acessível. */
export function Switch({
  checked,
  onChange,
  disabled,
  on = 'Ligado',
  off = 'Desligado',
  ...rest
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  on?: string;
  off?: string;
  'aria-describedby'?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      {...rest}
      {...stylex.props(s.switchBtn)}
    >
      <span {...stylex.props(s.switchTrack, checked && s.switchTrackOn)} aria-hidden="true">
        <span {...stylex.props(s.switchThumb, checked && s.switchThumbOn)} />
      </span>
      <span>{checked ? on : off}</span>
    </button>
  );
}

/** Um nome só para cada papel, em todo o portal. */
export const ROLE_LABEL: Record<string, string> = {
  admin: 'Administrador',
  gerente: 'Gerente',
  operador: 'Operador',
  leitor: 'Leitor',
};
export const roleLabel = (r: string | null | undefined) => (r ? ROLE_LABEL[r] ?? r : '—');

/** Status de VPN com o mesmo tom e texto em toda parte. */
export function vpnStatus(status: string | null | undefined): {
  tone: 'ok' | 'err' | undefined;
  label: string;
} {
  if (status === 'up') return { tone: 'ok', label: 'no ar' };
  if (status === 'down') return { tone: 'err', label: 'fora do ar' };
  return { tone: undefined, label: 'sem verificação' };
}

// ───────────────────────── Menu "Mais" ─────────────────────────
// Ações secundárias de uma linha: um botão abre a lista; setas navegam,
// Esc fecha e devolve o foco, clique fora fecha.
const mn = stylex.create({
  wrap: { position: 'relative', display: 'inline-flex' },
  trigger: { whiteSpace: 'nowrap' },
  // gatilho em texto (ação de linha): mesmo visual de ui.textAction, alvo ≥32px no celular
  textTrigger: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    whiteSpace: 'nowrap',
    minHeight: { default: null, '@media (max-width: 640px)': 32 },
  },
  // position: fixed para escapar do overflow da tabela (ui.scroll); top/left
  // vêm do retângulo do gatilho, calculados ao abrir.
  list: {
    position: 'fixed',
    zIndex: 30,
    minWidth: 180,
    margin: 0,
    padding: 4,
    listStyle: 'none',
    backgroundColor: colors.surface,
    border: `1px solid ${colors.border}`,
    borderRadius: 8,
    boxShadow: colors.shadowMenu,
  },
  item: {
    appearance: 'none',
    display: 'block',
    width: '100%',
    textAlign: 'left',
    border: 'none',
    borderRadius: 6,
    padding: `${space.sm} ${space.md}`,
    fontSize: 14,
    backgroundColor: { default: 'transparent', ':hover': colors.surfaceAlt, ':focus-visible': colors.surfaceAlt },
    color: colors.text,
    cursor: 'pointer',
    outline: 'none',
  },
  itemDanger: { color: colors.danger },
  sep: { height: 1, margin: '4px 0', backgroundColor: colors.border },
});

export type MenuAction = { label: string; onSelect: () => void; danger?: boolean };

export function MenuButton({
  label = 'Mais',
  ariaLabel,
  actions,
  trigger = 'text',
}: {
  label?: string;
  ariaLabel?: string;
  actions: MenuAction[];
  /** 'text': gatilho só texto, como ui.textAction (ação em linha de tabela) */
  trigger?: 'button' | 'text';
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  // Abre para baixo, alinhado à direita do gatilho; sobe quando não cabe
  // embaixo e cabe mais em cima. Nunca sai da viewport pela esquerda.
  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const b = btnRef.current?.getBoundingClientRect();
    const l = listRef.current?.getBoundingClientRect();
    if (!b || !l) return;
    const gap = 4;
    const vh = window.innerHeight;
    const below = vh - b.bottom - gap;
    const above = b.top - gap;
    const up = l.height > below && above > below;
    const top = up ? Math.max(8, b.top - gap - l.height) : b.bottom + gap;
    const left = Math.max(8, Math.min(b.right - l.width, window.innerWidth - l.width - 8));
    setPos({ top, left });
  }, [open]);

  // foco só depois de posicionado: com visibility hidden o focus() falha
  useEffect(() => {
    if (open && pos) listRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [open, pos]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    // posição fixa fica velha ao rolar ou redimensionar: fecha
    const close = (e: Event) => {
      if (e.type === 'scroll' && listRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  function onKey(e: ReactKeyboardEvent) {
    const items = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      btnRef.current?.focus();
      return;
    }
    if (e.key === 'Tab') {
      setOpen(false);
      return;
    }
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = arrowIndex(e, i, items.length);
    if (next === null) return;
    e.preventDefault();
    items[next]?.focus();
  }

  // perigosas por último, separadas
  const safe = actions.filter((a) => !a.danger);
  const danger = actions.filter((a) => a.danger);

  return (
    <div ref={wrapRef} {...stylex.props(mn.wrap)}>
      {trigger === 'text' ? (
        <button
          ref={btnRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={ariaLabel}
          onClick={() => setOpen((v) => !v)}
          {...stylex.props(ui.textAction, mn.textTrigger)}
        >
          {label} <Icon name="chevron-down" size={12} />
        </button>
      ) : (
        <Button
          ref={btnRef}
          variant="ghost"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={ariaLabel}
          xstyle={mn.trigger}
          onClick={() => setOpen((v) => !v)}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {label} <Icon name="chevron-down" size={12} />
          </span>
        </Button>
      )}
      {open && (
        <ul
          ref={listRef}
          role="menu"
          onKeyDown={onKey}
          {...stylex.props(mn.list)}
          style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: 'hidden' }}
        >
          {[...safe, ...danger].map((a, i) => (
            <li key={a.label} role="none">
              {a.danger && i === safe.length && safe.length > 0 && (
                <div role="separator" {...stylex.props(mn.sep)} />
              )}
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => {
                  setOpen(false);
                  btnRef.current?.focus();
                  a.onSelect();
                }}
                {...stylex.props(mn.item, a.danger && mn.itemDanger)}
              >
                {a.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "há 3 min" para leitura rápida; o horário completo vai no title. */
export function relTime(at: string, now = Date.now()): string {
  const t = Date.parse(at);
  if (isNaN(t)) return at;
  const s = Math.round((now - t) / 1000);
  if (s < 45) return 'agora';
  const m = Math.round(s / 60);
  if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  if (d < 7) return d === 1 ? 'ontem' : `há ${d} dias`;
  return new Date(t).toLocaleDateString('pt-BR');
}

export const ui = s;
