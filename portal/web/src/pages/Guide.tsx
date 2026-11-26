import * as stylex from '@stylexjs/stylex';
import { colors, fonts, space } from './../tokens.stylex';
import { ui, roleLabel } from '../ui';
import { MCP_URL } from '../connect';

// hosts reais desta instalação (não fixos no texto)
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
const MCP_HOST = hostOf(MCP_URL);
// Não há URL do portal configurada: vem do próprio navegador, e some quando
// é máquina local (localhost não diz nada a quem lê).
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]', '::1'];
const PORTAL_HOST =
  typeof window !== 'undefined' && !LOCAL_HOSTS.includes(window.location.hostname)
    ? window.location.host
    : null;

const s = stylex.create({
  wrap: { display: 'flex', flexDirection: 'column', gap: space.xl, maxWidth: '68ch' },
  section: { display: 'flex', flexDirection: 'column', gap: space.md },
  lead: { color: colors.textMuted, fontSize: 14, lineHeight: 1.55, margin: 0 },

  // fluxo: lista ordenada; número à esquerda e um traço fino até a próxima etapa
  flow: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column' },
  step: { display: 'grid', gridTemplateColumns: '24px 1fr', columnGap: space.md },
  rail: { display: 'flex', flexDirection: 'column', alignItems: 'center' },
  num: {
    fontSize: 13,
    fontWeight: 600,
    color: colors.textMuted,
    fontVariantNumeric: 'tabular-nums',
    lineHeight: '22px',
  },
  line: {
    width: 1,
    flexGrow: 1,
    minHeight: space.md,
    backgroundColor: colors.border,
    marginTop: space.xs,
    marginBottom: space.xs,
  },
  body: { display: 'flex', flexDirection: 'column', gap: 2, paddingBottom: space.lg, minWidth: 0 },
  bodyLast: { paddingBottom: 0 },
  name: { fontWeight: 600, fontSize: 15, color: colors.text, lineHeight: '22px' },
  text: { color: colors.textMuted, fontSize: 14, lineHeight: 1.55, margin: 0 },
  host: { fontFamily: fonts.mono, fontSize: 13, color: colors.text, overflowWrap: 'anywhere' },

  dl: { margin: 0, display: 'flex', flexDirection: 'column', gap: space.md },
  dt: { fontWeight: 600, fontSize: 14, color: colors.text },
  dd: { margin: 0, color: colors.textMuted, fontSize: 14, lineHeight: 1.55 },

  steps: { margin: 0, paddingLeft: space.lg, color: colors.textMuted, fontSize: 14, lineHeight: 1.7 },
});

type Step = { name: string; text: string; host?: string | null };

const FLOW: Step[] = [
  {
    name: 'Seu agente',
    text:
      'Claude Code, Codex, Claude, Cursor, Gemini, Antigravity ou ChatGPT chamam o MCP com o token de agente no cabeçalho Authorization, ou por OAuth no ChatGPT.',
  },
  {
    name: 'MCP Sankhya',
    text:
      'Recebe a chamada da ferramenta, valida o token e pede a credencial ao portal. Nunca armazena segredo.',
    host: MCP_HOST,
  },
  {
    name: 'Portal e cofre',
    text:
      'Resolve quem chama, a concessão e o cliente/ambiente, e devolve os segredos, cifrados em repouso com AES-256-GCM. Toda resolução é auditada.',
    host: PORTAL_HOST,
  },
  {
    name: 'ERP do cliente',
    text:
      'Executa a chamada pela URL pública do ERP ou, para clientes só em LAN, por VPN FortiGate (um teste TCP antes evita bloquear a conta). Leitura sempre; escrita só com concessão de escrita (administradores têm em todos os clientes) e token que não seja só de leitura.',
  },
];

export function Guide() {
  return (
    <div {...stylex.props(s.wrap)}>
      <section {...stylex.props(s.section)}>
        <h2 {...stylex.props(ui.h2)}>Como o Sankhya MCP funciona</h2>
        <p {...stylex.props(s.lead)}>
          Um único servidor MCP conecta assistentes de IA ao Sankhya ERP de vários
          clientes, sem expor senha a ninguém: o portal guarda os segredos
          cifrados e decide quem acessa o quê. O caminho de uma chamada:
        </p>
        <ol {...stylex.props(s.flow)}>
          {FLOW.map((st, i) => {
            const last = i === FLOW.length - 1;
            return (
              <li key={st.name} {...stylex.props(s.step)}>
                <div aria-hidden="true" {...stylex.props(s.rail)}>
                  <span {...stylex.props(s.num)}>{i + 1}</span>
                  {!last && <span {...stylex.props(s.line)} />}
                </div>
                <div {...stylex.props(s.body, last && s.bodyLast)}>
                  <span {...stylex.props(s.name)}>{st.name}</span>
                  <p {...stylex.props(s.text)}>{st.text}</p>
                  {st.host && <span {...stylex.props(s.host)}>{st.host}</span>}
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <section {...stylex.props(s.section)}>
        <h2 {...stylex.props(ui.h2)}>Governança e segurança</h2>
        <dl {...stylex.props(s.dl)}>
          <div>
            <dt {...stylex.props(s.dt)}>Controle de acesso</dt>
            <dd {...stylex.props(s.dd)}>
              Papéis {roleLabel('admin')}, {roleLabel('operador')} e {roleLabel('leitor')}, e
              concessões por cliente (leitura ou escrita). Quem administra libera; cada pessoa só vê o
              que lhe foi concedido. Um token pode ficar abaixo da concessão: só leitura.
            </dd>
          </div>
          <div>
            <dt {...stylex.props(s.dt)}>Auditoria</dt>
            <dd {...stylex.props(s.dd)}>
              Acessos ao portal e ao MCP (quem, quando, qual cliente, com qual token) e histórico dos
              testes de conexão, na página{' '}
              <a href="#/seguranca" {...stylex.props(ui.link)}>Segurança</a>. As gravações no ERP não ficam
              aqui: confira no próprio ERP. Nenhum segredo é gravado.
            </dd>
          </div>
          <div>
            <dt {...stylex.props(s.dt)}>Retenção</dt>
            <dd {...stylex.props(s.dd)}>
              Limpeza automática a cada 24 h, mantendo 30 dias de logs e auditoria.
            </dd>
          </div>
        </dl>
      </section>

      <section {...stylex.props(s.section)}>
        <h2 {...stylex.props(ui.h2)}>Primeiros passos</h2>
        <ol {...stylex.props(s.steps)}>
          <li>
            Em <a href="#/clientes" {...stylex.props(ui.link)}>Clientes</a> (admin), cadastre a
            empresa/ambiente com a URL e as credenciais do ERP, guardadas no cofre.
          </li>
          <li>
            Em <a href="#/usuarios" {...stylex.props(ui.link)}>Usuários</a> (admin), crie o
            usuário; o painel de acessos abre em seguida para conceder leitura ou escrita em cada
            cliente.
          </li>
          <li>
            Em <a href="#/conectar" {...stylex.props(ui.link)}>Conectar</a>, escolha o cliente e o
            agente, gere o token (só leitura, se o agente só vai consultar) ou use OAuth, e cole a
            configuração no agente.
          </li>
          <li>
            Em <a href="#/clientes" {...stylex.props(ui.link)}>Clientes</a>, teste a conexão. O
            teste confere o alcance de rede antes do login e, se o ERP não responder, nem tenta
            entrar, para não bloquear a conta.
          </li>
        </ol>
      </section>
    </div>
  );
}
