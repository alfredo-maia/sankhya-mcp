import { useEffect, useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import {
  api,
  ApiError,
  type AgentTokenPublic,
  type MyClient,
} from '../api';
import {
  AGENTS,
  buildSnippet,
  endpointUrl,
  headerPairs,
  MCP_URL,
  oauthUrl,
  type AgentId,
} from '../connect';
import { Button, Card, Alert, Badge, CodeBlock, Input, Field, EnvBadge, AccessBadge, ui } from '../ui';
import { envLabel } from '../env';
import { ConnectIllustration } from './connect-illustrations';

const MOBILE = '@media (max-width: 640px)';

const s = stylex.create({
  grid: { display: 'grid', gap: space.lg },
  step: { display: 'flex', gap: space.md, alignItems: 'flex-start' },
  num: {
    flexShrink: 0,
    width: 30,
    height: 30,
    borderRadius: 999,
    display: 'grid',
    placeItems: 'center',
    fontWeight: 800,
    fontSize: 14,
    backgroundColor: colors.primary,
    color: colors.primaryText,
  },
  stepBody: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: space.sm },
  stepTitle: { fontWeight: 700, fontSize: 16 },
  chips: { display: 'flex', flexWrap: 'wrap', gap: space.sm },
  chip: {
    padding: `${space.sm} ${space.md}`,
    borderRadius: 999,
    border: `1px solid ${colors.borderStrong}`,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
    backgroundColor: colors.surface,
    color: colors.text,
    cursor: 'pointer',
    fontSize: 14,
    fontWeight: 600,
  },
  chipActive: { backgroundColor: colors.primary, color: colors.primaryText, borderColor: 'transparent' },
  tabs: { display: 'flex', flexWrap: 'wrap', gap: space.xs },
  tab: {
    padding: `${space.sm} ${space.md}`,
    borderRadius: 8,
    border: `1px solid ${colors.borderStrong}`,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
    backgroundColor: colors.surface,
    color: colors.textMuted,
    cursor: 'pointer',
    fontWeight: 700,
    fontSize: 14,
  },
  tabActive: { backgroundColor: colors.surfaceAlt, color: colors.text, borderColor: colors.primary },
  secretBox: {
    backgroundColor: colors.surfaceAlt,
    border: `1px dashed ${colors.border}`,
    borderRadius: 8,
    padding: space.md,
    display: 'flex',
    flexDirection: 'column',
    gap: space.sm,
  },
  serverRow: {
    display: 'grid',
    gridTemplateColumns: '1fr auto',
    gap: space.sm,
    alignItems: 'end',
    [MOBILE]: { gridTemplateColumns: '1fr' },
  },
  copyField: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    border: `1px solid ${colors.border}`,
    borderRadius: 8,
    padding: `${space.xs} ${space.sm}`,
    backgroundColor: colors.surfaceAlt,
  },
  copyLabel: {
    fontSize: 11,
    fontWeight: 700,
    textTransform: 'uppercase',
    letterSpacing: '.03em',
    color: colors.textMuted,
    flexShrink: 0,
    minWidth: 92,
  },
  copyVal: { flex: 1, minWidth: 0, overflowX: 'auto', whiteSpace: 'nowrap' },
  olSteps: { margin: 0, paddingLeft: space.lg, display: 'flex', flexDirection: 'column', gap: space.xs, fontSize: 14 },
});

function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <div {...stylex.props(s.copyField)}>
      <span {...stylex.props(s.copyLabel)}>{label}</span>
      <code {...stylex.props(ui.mono, s.copyVal)}>{value}</code>
      <Button variant="ghost" onClick={() => navigator.clipboard?.writeText(value)}>
        copiar
      </Button>
    </div>
  );
}

const SERVER_TOKEN_KEY = 'smcp_server_token';

export function Connect() {
  const [clients, setClients] = useState<MyClient[]>([]);
  const [tokens, setTokens] = useState<AgentTokenPublic[]>([]);
  const [selected, setSelected] = useState<string>('');
  const [agent, setAgent] = useState<AgentId>('claude-desktop');
  const [plaintext, setPlaintext] = useState<string>(''); // chave recém-gerada (1x)
  const [serverToken, setServerToken] = useState<string>('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const [c, t] = await Promise.all([api.myClients(), api.listTokens()]);
      setClients(c);
      setTokens(t);
      if (!selected && c.length > 0) setSelected(c[0].id);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao carregar');
    }
  }
  useEffect(() => {
    load();
    try {
      setServerToken(localStorage.getItem(SERVER_TOKEN_KEY) || '');
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function saveServerToken(v: string) {
    setServerToken(v);
    try {
      if (v) localStorage.setItem(SERVER_TOKEN_KEY, v);
      else localStorage.removeItem(SERVER_TOKEN_KEY);
    } catch {
      /* ignore */
    }
  }

  const client = clients.find((c) => c.id === selected) || null;

  // tokens ativos vinculados a ESTE cliente
  const clientTokens = useMemo(
    () => tokens.filter((t) => t.active && t.clientIds && t.clientIds.includes(selected)),
    [tokens, selected],
  );

  async function genKey() {
    if (!client) return;
    setErr(null);
    setBusy(true);
    try {
      const res = await api.createTokenForMe({
        name: `${client.name}-${client.environment}`,
        clientIds: [client.id],
      });
      setPlaintext(res.plaintext);
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao gerar chave');
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    if (!confirm('Revogar esta chave? Os agentes que a usam perdem acesso.')) return;
    try {
      await api.revokeToken(id);
      if (plaintext.includes(id)) setPlaintext('');
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao revogar');
    }
  }

  const agentInfo = AGENTS.find((a) => a.id === agent)!;
  const snippet = client
    ? buildSnippet(agent, {
        clientId: client.id,
        env: client.environment,
        agentToken: plaintext || '<SUA_CHAVE_DO_PORTAL>',
        serverToken,
      })
    : '';

  return (
    <div {...stylex.props(s.grid)}>
      <h2 {...stylex.props(ui.h2)}>Conectar seu agente</h2>
      <p {...stylex.props(ui.muted)}>
        Em 3 passos: escolha o cliente, gere a chave desse cliente e cole a configuração no seu agente.
      </p>
      {err && <Alert kind="err">{err}</Alert>}

      {/* passo 1 */}
      <Card>
        <div {...stylex.props(s.step)}>
          <div {...stylex.props(s.num)}>1</div>
          <div {...stylex.props(s.stepBody)}>
            <span {...stylex.props(s.stepTitle)}>Escolha o cliente</span>
            {clients.length === 0 ? (
              <Alert kind="err">
                Nenhum cliente liberado para você ainda. Peça a um admin para conceder acesso.
              </Alert>
            ) : (
              <div {...stylex.props(s.chips)}>
                {clients.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => {
                      setSelected(c.id);
                      setPlaintext('');
                    }}
                    {...stylex.props(s.chip, selected === c.id && s.chipActive)}
                  >
                    {c.name} <EnvBadge environment={c.environment} /> <AccessBadge access={c.access} />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* passo 2 */}
      {client && (
        <Card>
          <div {...stylex.props(s.step)}>
            <div {...stylex.props(s.num)}>2</div>
            <div {...stylex.props(s.stepBody)}>
              <span {...stylex.props(s.stepTitle)}>Gere a chave deste cliente</span>
              <span {...stylex.props(ui.muted)}>
                A chave fica vinculada a <strong>{client.name} ({envLabel(client.environment)})</strong> e só a
                você. Pode ter uma por agente.
              </span>
              <div>
                <Button variant="primary" onClick={genKey} disabled={busy}>
                  {busy ? 'Gerando…' : 'Gerar chave para este cliente'}
                </Button>
              </div>

              {plaintext && (
                <div {...stylex.props(s.secretBox)}>
                  <Alert kind="ok">
                    Copie agora — a chave só aparece <strong>uma vez</strong>.
                  </Alert>
                  <code {...stylex.props(ui.mono)}>{plaintext}</code>
                  <div>
                    <Button onClick={() => navigator.clipboard?.writeText(plaintext)}>Copiar chave</Button>
                  </div>
                </div>
              )}

              {clientTokens.length > 0 && (
                <div {...stylex.props(ui.stack)}>
                  <span {...stylex.props(ui.muted)}>Chaves ativas deste cliente:</span>
                  <div {...stylex.props(s.chips)}>
                    {clientTokens.map((t) => (
                      <span key={t.id} {...stylex.props(ui.row)}>
                        <Badge tone="ok">{t.name}</Badge>
                        <Button variant="ghost" onClick={() => revoke(t.id)}>
                          revogar
                        </Button>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </Card>
      )}

      {/* passo 3 */}
      {client && (
        <Card>
          <div {...stylex.props(s.step)}>
            <div {...stylex.props(s.num)}>3</div>
            <div {...stylex.props(s.stepBody)}>
              <span {...stylex.props(s.stepTitle)}>Configure seu agente</span>

              {agentInfo.kind !== 'oauth' && (
                <div {...stylex.props(s.serverRow)}>
                  <Field label="Token do servidor MCP (Authorization). Peça ao admin; fica salvo neste navegador.">
                    <Input
                      value={serverToken}
                      onChange={(e) => saveServerToken(e.target.value)}
                      placeholder="SANKHYA_HTTP_TOKEN do servidor"
                    />
                  </Field>
                </div>
              )}

              <div {...stylex.props(s.tabs)}>
                {AGENTS.map((a) => (
                  <button
                    key={a.id}
                    onClick={() => setAgent(a.id)}
                    {...stylex.props(s.tab, agent === a.id && s.tabActive)}
                  >
                    {a.label}
                  </button>
                ))}
              </div>

              <span {...stylex.props(ui.muted)}>
                Onde colar: <strong>{agentInfo.file}</strong>. {agentInfo.note}
              </span>

              <ConnectIllustration agent={agent} kind={agentInfo.kind} />

              {agentInfo.kind === 'json' && <CodeBlock text={snippet} />}

              {agentInfo.kind === 'ui-headers' && (
                <div {...stylex.props(ui.stack)}>
                  <CopyField label="URL" value={endpointUrl(client.id)} />
                  {headerPairs({
                    clientId: client.id,
                    env: client.environment,
                    agentToken: plaintext,
                    serverToken,
                  }).map((h) => (
                    <CopyField key={h.name} label={h.name} value={h.value} />
                  ))}
                </div>
              )}

              {agentInfo.kind === 'oauth' && (
                <div {...stylex.props(ui.stack)}>
                  <CopyField label="Server URL" value={oauthUrl()} />
                  <ol {...stylex.props(s.olSteps)}>
                    <li>No ChatGPT: Settings → Connectors → Developer mode → Create.</li>
                    <li>Cole a <strong>Server URL</strong> acima.</li>
                    <li>Authentication: <strong>OAuth</strong>.</li>
                    <li>Ao criar, o ChatGPT abre o login do portal — entre e escolha o cliente/ambiente a liberar.</li>
                  </ol>
                  <Alert kind="ok">
                    OAuth não usa headers nem chave do passo 2: a autorização é feita no
                    portal. Requer o servidor OAuth do portal ativo.
                  </Alert>
                </div>
              )}

              <span {...stylex.props(ui.muted)}>
                Endpoint:{' '}
                <span {...stylex.props(ui.mono)}>
                  {agentInfo.kind === 'oauth'
                    ? MCP_URL
                    : `${MCP_URL}?profile=${client.id}`}
                </span>
                {agentInfo.kind !== 'oauth' &&
                  !plaintext &&
                  ' — gere a chave no passo 2 para preencher a configuração.'}
              </span>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
