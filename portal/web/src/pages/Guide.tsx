import type { ReactNode } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from './../tokens.stylex';
import { ui } from '../ui';

const MOBILE = '@media (max-width: 640px)';

const s = stylex.create({
  wrap: { display: 'flex', flexDirection: 'column', gap: space.xl },
  header: { display: 'flex', flexDirection: 'column', gap: space.xs },
  lead: { color: colors.textMuted, fontSize: 14, maxWidth: 720, lineHeight: 1.5 },

  flow: {
    display: 'flex',
    flexDirection: 'column',
    gap: space.xs,
    maxWidth: 760,
    width: '100%',
    marginLeft: 'auto',
    marginRight: 'auto',
  },
  card: {
    border: `1px solid ${colors.border}`,
    borderRadius: 14,
    backgroundColor: colors.surface,
    boxShadow: colors.shadow,
    padding: space.lg,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 6,
    textAlign: 'center',
  },
  cardHi: { backgroundColor: colors.surfaceAlt, borderColor: colors.primary },
  icon: { fontSize: 26, lineHeight: 1 },
  title: { fontWeight: 700, fontSize: 16, color: colors.text },
  sub: { color: colors.textMuted, fontSize: 13, maxWidth: 560, lineHeight: 1.45 },
  tag: {
    fontSize: 11,
    fontWeight: 700,
    letterSpacing: '.04em',
    textTransform: 'uppercase',
    color: colors.primary,
  },

  arrow: {
    textAlign: 'center',
    color: colors.textMuted,
    fontSize: 18,
    padding: `${space.xs} 0`,
  },
  row2: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: space.md,
    [MOBILE]: { gridTemplateColumns: '1fr' },
  },

  grid3: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: space.md,
  },
  mini: {
    border: `1px solid ${colors.border}`,
    borderRadius: 12,
    backgroundColor: colors.surface,
    padding: space.md,
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  miniTitle: { fontWeight: 700, fontSize: 14, display: 'flex', gap: space.xs, alignItems: 'center' },
  miniSub: { color: colors.textMuted, fontSize: 13, lineHeight: 1.45 },

  steps: { margin: 0, paddingLeft: space.lg, color: colors.textMuted, fontSize: 14, lineHeight: 1.7 },
  mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', color: colors.text },
});

function Stage({
  icon,
  title,
  sub,
  tag,
  hi,
}: {
  icon: string;
  title: string;
  sub: ReactNode;
  tag?: string;
  hi?: boolean;
}) {
  return (
    <div {...stylex.props(s.card, hi && s.cardHi)}>
      <span {...stylex.props(s.icon)}>{icon}</span>
      {tag && <span {...stylex.props(s.tag)}>{tag}</span>}
      <span {...stylex.props(s.title)}>{title}</span>
      <span {...stylex.props(s.sub)}>{sub}</span>
    </div>
  );
}

const Arrow = () => <div {...stylex.props(s.arrow)}>↓</div>;

export function Guide() {
  return (
    <div {...stylex.props(s.wrap)}>
      <div {...stylex.props(s.header)}>
        <h2 {...stylex.props(ui.h2)}>Como o Sankhya MCP funciona</h2>
        <p {...stylex.props(s.lead)}>
          Um único servidor MCP conecta assistentes de IA ao Sankhya ERP de vários
          clientes, sem expor senha a ninguém: o portal guarda os segredos
          cifrados e decide quem acessa o quê. Abaixo, o caminho de uma chamada.
        </p>
      </div>

      {/* Fluxo principal */}
      <div {...stylex.props(s.flow)}>
        <Stage
          icon="🤖"
          tag="Origem"
          title="Cliente de IA"
          sub="Claude Code · Codex · Claude · Cursor · Gemini · ChatGPT. Conecta ao MCP pelo header Authorization com o token de agente, ou por OAuth no ChatGPT."
        />
        <Arrow />
        <Stage
          icon="🔌"
          tag="Resource Server"
          title="MCP — sankhya-mcp.aponta.cloud"
          sub="Recebe a chamada da tool, valida o token e pede a credencial ao portal. Nunca armazena segredo."
        />
        <Arrow />
        <Stage
          icon="🔐"
          tag="Authorization Server + Cofre"
          title="Portal — snkia.aponta.cloud"
          hi
          sub="Resolve identidade → concessão (RBAC) → cliente/ambiente e devolve os segredos, cifrados em repouso com AES-256-GCM. Toda resolução é auditada."
        />
        <Arrow />
        <div {...stylex.props(s.row2)}>
          <Stage
            icon="🌐"
            title="Acesso direto"
            sub="URL pública do ERP — a maioria dos clientes."
          />
          <Stage
            icon="🛡️"
            title="Via VPN FortiGate"
            sub="Clientes só em LAN (192.168.x): túnel no host. Preflight TCP evita bloquear a conta."
          />
        </div>
        <Arrow />
        <Stage
          icon="🗄️"
          tag="Destino"
          title="Sankhya ERP"
          sub="Executa a chamada: leitura sempre; escrita quando a concessão é de escrita (administradores têm escrita em todos os clientes)."
        />
      </div>

      {/* Governança & segurança */}
      <div {...stylex.props(s.header)}>
        <h2 {...stylex.props(ui.h2)}>Governança & segurança</h2>
      </div>
      <div {...stylex.props(s.grid3)}>
        <div {...stylex.props(s.mini)}>
          <span {...stylex.props(s.miniTitle)}>👥 Controle de acesso</span>
          <span {...stylex.props(s.miniSub)}>
            Papéis admin, operador e leitor, e concessões por cliente/ambiente
            (leitura ou escrita). O admin libera; o usuário só vê o que lhe foi
            concedido.
          </span>
        </div>
        <div {...stylex.props(s.mini)}>
          <span {...stylex.props(s.miniTitle)}>📋 Auditoria</span>
          <span {...stylex.props(s.miniSub)}>
            Acessos ao portal e ao MCP (quem, quando, qual cliente) e histórico dos
            testes de conexão, na aba <strong>Segurança</strong>. As gravações no ERP
            não ficam aqui: confira no próprio ERP. Nenhum segredo é gravado.
          </span>
        </div>
        <div {...stylex.props(s.mini)}>
          <span {...stylex.props(s.miniTitle)}>🧹 Retenção</span>
          <span {...stylex.props(s.miniSub)}>
            Limpeza automática a cada 24 h, mantendo 30 dias de logs e auditoria.
          </span>
        </div>
      </div>

      {/* Primeiros passos */}
      <div {...stylex.props(s.header)}>
        <h2 {...stylex.props(ui.h2)}>Primeiros passos</h2>
      </div>
      <ol {...stylex.props(s.steps)}>
        <li>
          <strong>Clientes</strong> (admin): cadastre a empresa/ambiente com a URL
          e as credenciais do ERP — guardadas no cofre.
        </li>
        <li>
          <strong>Usuários</strong> (admin): crie o usuário. Depois, em{' '}
          <strong>Clientes</strong>, conceda leitura ou escrita em cada cliente.
        </li>
        <li>
          <strong>Conectar</strong>: gere o token de agente ou use OAuth e cole a
          configuração no seu assistente (aba <span {...stylex.props(s.mono)}>Conectar</span>).
        </li>
        <li>
          <strong>Testar</strong>: na aba Clientes, valide a conexão — um de cada
          vez para endpoints externos.
        </li>
      </ol>
    </div>
  );
}
