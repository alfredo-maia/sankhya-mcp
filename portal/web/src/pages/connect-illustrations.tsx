import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import type { AgentId, AgentKind } from '../connect';

/**
 * Ilustrações ESQUEMÁTICAS do fluxo de conexão por cliente. Não são capturas de
 * tela reais (as telas de configuração desses apps exigem login) — são diagramas
 * theme-aware. Se um print real for fornecido em `imgSrc`, ele substitui o SVG.
 */

const s = stylex.create({
  wrap: {
    border: `1px solid ${colors.border}`,
    borderRadius: 10,
    backgroundColor: colors.surfaceAlt,
    padding: space.md,
    display: 'flex',
    flexDirection: 'column',
    gap: space.xs,
    color: colors.textMuted,
  },
  svg: { width: '100%', height: 'auto', display: 'block', color: colors.text },
  cap: { fontSize: 11, color: colors.textMuted, fontStyle: 'italic' },
  img: { width: '100%', height: 'auto', display: 'block', borderRadius: 8 },
});

const STEPS: Record<AgentKind, [string, string, string]> = {
  json: ['Abrir config / Settings', 'Add MCP server', 'Colar o JSON abaixo'],
  'ui-headers': [
    'Settings → Connectors',
    'Add custom connector',
    'Colar URL + 2 headers',
  ],
  oauth: [
    'Settings → Connectors',
    'Developer mode → Create',
    'Colar URL → OAuth → Autorizar',
  ],
  toml: ['Abrir config.toml', 'Colar o bloco abaixo', 'Exportar o token do servidor'],
  cli: ['Abrir o terminal', 'Rodar o comando abaixo', 'Conferir: claude mcp list'],
};

// Ícone simples por passo (engrenagem, tomada, chave), paths em currentColor.
const ICONS: [string, string, string] = [
  // engrenagem
  'M12 8.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zm8-0.5l-1.8-.3a6.3 6.3 0 00-.5-1.2l1-1.5-1.4-1.4-1.5 1a6.3 6.3 0 00-1.2-.5L14 2h-2l-.3 1.6a6.3 6.3 0 00-1.2.5l-1.5-1L7.6 4.6l1 1.5a6.3 6.3 0 00-.5 1.2L6 8v2l1.6.3a6.3 6.3 0 00.5 1.2l-1 1.5 1.4 1.4 1.5-1a6.3 6.3 0 001.2.5L12 16h2l.3-1.6a6.3 6.3 0 001.2-.5l1.5 1 1.4-1.4-1-1.5a6.3 6.3 0 00.5-1.2L20 10z',
  // tomada / plug
  'M8 3v5m8-5v5M6 8h12v3a6 6 0 01-6 6 6 6 0 01-6-6V8zm6 9v4',
  // chave
  'M14 7a4 4 0 10-3.9 5l.9.9H14v2h2v2h3l1-1v-2.2l-3.1-3.1A4 4 0 0014 7zm-4 0a1 1 0 110 2 1 1 0 010-2z',
];

export function ConnectIllustration({
  agent,
  kind,
  imgSrc,
}: {
  agent: AgentId;
  kind: AgentKind;
  imgSrc?: string;
}) {
  const steps = STEPS[kind];

  if (imgSrc) {
    return (
      <div {...stylex.props(s.wrap)}>
        <img {...stylex.props(s.img)} src={imgSrc} alt={`Como conectar no ${agent}`} />
      </div>
    );
  }

  // 3 caixas + setas, viewBox responsivo
  const boxW = 150;
  const gap = 34;
  const h = 86;
  const totalW = boxW * 3 + gap * 2;

  return (
    <div {...stylex.props(s.wrap)}>
      <svg
        {...stylex.props(s.svg)}
        viewBox={`0 0 ${totalW} ${h}`}
        role="img"
        aria-label={`Fluxo esquemático para conectar no ${agent}`}
      >
        {steps.map((label, i) => {
          const x = i * (boxW + gap);
          return (
            <g key={i}>
              <rect
                x={x}
                y={10}
                width={boxW}
                height={h - 20}
                rx={10}
                fill="none"
                stroke="currentColor"
                strokeOpacity={0.5}
                strokeWidth={1.5}
              />
              <g transform={`translate(${x + 14}, ${24})`}>
                <circle cx={9} cy={9} r={13} fill="currentColor" fillOpacity={0.08} />
                <path
                  d={ICONS[i]}
                  transform="translate(-3 -3) scale(0.6)"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.6}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </g>
              <text
                x={x + 12}
                y={h - 26}
                fill="currentColor"
                fillOpacity={0.55}
                fontSize={9.5}
                fontWeight={700}
              >
                PASSO {i + 1}
              </text>
              <text x={x + 12} y={h - 14} fill="currentColor" fontSize={11}>
                {label.length > 24 ? label.slice(0, 23) + '…' : label}
              </text>
              {i < 2 && (
                <path
                  d={`M${x + boxW + 6} ${h / 2} h${gap - 12}`}
                  stroke="currentColor"
                  strokeOpacity={0.5}
                  strokeWidth={1.5}
                  markerEnd="url(#arrow)"
                />
              )}
            </g>
          );
        })}
        <defs>
          <marker
            id="arrow"
            viewBox="0 0 10 10"
            refX={8}
            refY={5}
            markerWidth={6}
            markerHeight={6}
            orient="auto-start-reverse"
          >
            <path d="M0 0 L10 5 L0 10 z" fill="currentColor" fillOpacity={0.6} />
          </marker>
        </defs>
      </svg>
      <span {...stylex.props(s.cap)}>
        Ilustração esquemática do fluxo — não é uma captura real da tela do {agent}.
      </span>
    </div>
  );
}
