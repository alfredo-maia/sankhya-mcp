import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import type { AgentKind } from '../connect';

/**
 * Ilustrações ESQUEMÁTICAS do fluxo de conexão por cliente. Não são capturas de
 * tela reais (as telas de configuração desses apps exigem login) — são diagramas
 * theme-aware. Se um print real for fornecido em `imgSrc`, ele substitui o SVG.
 */

const s = stylex.create({
  // três etapas em HTML (não SVG): o texto quebra linha e se lê no celular
  list: {
    listStyle: 'none',
    margin: 0,
    padding: 0,
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
    gap: space.sm,
  },
  item: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    padding: `${space.sm} ${space.md}`,
    borderRadius: 8,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surfaceAlt,
    fontSize: 13,
    lineHeight: 1.35,
    color: colors.text,
    minWidth: 0,
  },
  icon: { width: 18, height: 18, flexShrink: 0, color: colors.textMuted },
  letter: { fontWeight: 700, color: colors.textMuted, flexShrink: 0 },
  img: { width: '100%', height: 'auto', display: 'block', borderRadius: 8 },
});

const STEPS: Record<AgentKind, [string, string, string]> = {
  json: ['Abra as configurações do agente', 'Adicione um servidor MCP', 'Cole o JSON abaixo'],
  'ui-headers': ['Settings → Connectors', 'Add custom connector', 'Cole a URL e os headers'],
  oauth: ['Settings → Connectors', 'Developer mode → Create', 'Cole a URL e autorize'],
  toml: ['Abra o config.toml', 'Cole o bloco abaixo', 'Defina o token no terminal'],
  cli: ['Abra o terminal', 'Rode o comando abaixo', 'Confira a conexão'],
};

// Ícone simples por etapa (engrenagem, tomada, chave), paths em currentColor.
const ICONS: [string, string, string] = [
  'M12 8.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zm8-0.5l-1.8-.3a6.3 6.3 0 00-.5-1.2l1-1.5-1.4-1.4-1.5 1a6.3 6.3 0 00-1.2-.5L14 2h-2l-.3 1.6a6.3 6.3 0 00-1.2.5l-1.5-1L7.6 4.6l1 1.5a6.3 6.3 0 00-.5 1.2L6 8v2l1.6.3a6.3 6.3 0 00.5 1.2l-1 1.5 1.4 1.4 1.5-1a6.3 6.3 0 001.2.5L12 16h2l.3-1.6a6.3 6.3 0 001.2-.5l1.5 1 1.4-1.4-1-1.5a6.3 6.3 0 00.5-1.2L20 10z',
  'M8 3v5m8-5v5M6 8h12v3a6 6 0 01-6 6 6 6 0 01-6-6V8zm6 9v4',
  'M14 7a4 4 0 10-3.9 5l.9.9H14v2h2v2h3l1-1v-2.2l-3.1-3.1A4 4 0 0014 7zm-4 0a1 1 0 110 2 1 1 0 010-2z',
];

/**
 * Roteiro curto de onde colar no agente. Letras (a, b, c) e não números: fica
 * dentro do passo 4 e não pode competir com a numeração da página.
 */
export function ConnectIllustration({
  label,
  kind,
  imgSrc,
}: {
  label: string;
  kind: AgentKind;
  imgSrc?: string;
}) {
  if (imgSrc) {
    return <img {...stylex.props(s.img)} src={imgSrc} alt={`Como conectar no ${label}`} />;
  }
  return (
    <ol {...stylex.props(s.list)} aria-label={`Onde colar no ${label}`}>
      {STEPS[kind].map((text, i) => (
        <li key={i} {...stylex.props(s.item)}>
          <svg viewBox="0 0 24 24" aria-hidden="true" {...stylex.props(s.icon)}>
            <path
              d={ICONS[i]}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.6}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </svg>
          <span>
            <span {...stylex.props(s.letter)}>{'abc'[i]}.</span> {text}
          </span>
        </li>
      ))}
    </ol>
  );
}
