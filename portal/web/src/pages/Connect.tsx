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
  oauthUrl,
  serverName,
  type AgentId,
} from '../connect';
import {
  Button,
  Card,
  Alert,
  CodeBlock,
  Input,
  Field,
  EnvBadge,
  AccessBadge,
  ConfirmDialog,
  CopyButton,
  SecretOnce,
  arrowIndex,
  ui,
} from '../ui';
import { useLeaveGuard } from '../leave-guard';
import { envLabel, isProductionEnv } from '../env';
import { ConnectIllustration } from './connect-illustrations';

const MOBILE = '@media (max-width: 640px)';

const s = stylex.create({
  grid: { display: 'grid', gap: space.lg, gridTemplateColumns: 'minmax(0, 1fr)' },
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
  // selecionado por contorno (não por preenchimento azul, que brigava com o selo de produção)
  chipActive: {
    borderColor: colors.focus,
    boxShadow: `inset 0 0 0 1px ${colors.focus}`,
    backgroundColor: colors.surfaceAlt,
  },
  agentRow: { display: 'flex', flexWrap: 'wrap', gap: space.sm, alignItems: 'stretch' },
  agentOpt: {
    padding: `${space.sm} ${space.md}`,
    borderRadius: 8,
    border: `1px solid ${colors.borderStrong}`,
    backgroundColor: colors.surface,
    color: colors.text,
    fontSize: 14,
    fontWeight: 600,
    cursor: 'pointer',
    minHeight: 40,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
  },
  agentOn: {
    borderColor: colors.focus,
    boxShadow: `inset 0 0 0 1px ${colors.focus}`,
    backgroundColor: colors.surfaceAlt,
  },
  agentSelect: { width: 'auto', minWidth: 180, minHeight: 40 },
  waitNote: {
    fontSize: 13,
    color: colors.textMuted,
    padding: `${space.sm} ${space.md}`,
    borderRadius: 8,
    border: `1px dashed ${colors.borderStrong}`,
  },
  scopeSet: {
    border: 'none',
    margin: 0,
    padding: 0,
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
    gap: space.sm,
  },
  scopeLegend: { padding: 0, marginBottom: space.sm, fontSize: 13, fontWeight: 700 },
  scopeOpt: {
    display: 'flex',
    gap: space.sm,
    alignItems: 'flex-start',
    padding: space.md,
    borderRadius: 8,
    border: `1px solid ${colors.borderStrong}`,
    cursor: 'pointer',
  },
  scopeOn: { borderColor: colors.focus, backgroundColor: colors.surfaceAlt },
  scopeText: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 14 },
  opts: { fontSize: 14 },
  optsSummary: {
    cursor: 'pointer',
    color: colors.textMuted,
    fontWeight: 600,
    borderRadius: 6,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 4,
    marginBottom: space.sm,
  },
  nameRow: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 280px) minmax(140px, 180px)',
    gap: space.sm,
    alignItems: 'end',
    justifyContent: 'start',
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

function CopyField({
  label,
  value,
  onCopied,
}: {
  label: string;
  value: string;
  onCopied?: () => void;
}) {
  return (
    <div {...stylex.props(s.copyField)}>
      <span {...stylex.props(s.copyLabel)}>{label}</span>
      <code {...stylex.props(ui.mono, s.copyVal)}>{value}</code>
      <CopyButton value={value} label="copiar" variant="ghost" onCopied={onCopied} />
    </div>
  );
}

// Chave antiga: o token do servidor ficava salvo no navegador. Não existe mais;
// é apagada para não deixar o segredo compartilhado para trás.
const LEGACY_SERVER_TOKEN_KEY = 'smcp_server_token';

type Scope = 'one' | 'all';

// Último cliente/agente usados neste navegador: só conveniência. Leitura e
// escrita protegidas (modo privado ou armazenamento bloqueado não quebram).
const LAST_KEY = 'smcp_connect_last';
function readLast(): { client?: string; agent?: AgentId } {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) || '{}');
  } catch {
    return {};
  }
}
function writeLast(patch: { client?: string; agent?: AgentId }) {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ ...readLast(), ...patch }));
  } catch {
    /* ignore */
  }
}

const norm = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const EXPIRY_LABEL: Record<string, string> = {
  '': 'sem validade',
  '30': '30 dias',
  '90': '90 dias',
  '365': '1 ano',
};

// os mais usados ficam à vista; o resto vai no seletor "Outro agente"
const PRIMARY_AGENTS: AgentId[] = ['claude-code', 'codex', 'claude-desktop', 'cursor'];

export function Connect() {
  const [clients, setClients] = useState<MyClient[]>([]);
  const [tokens, setTokens] = useState<AgentTokenPublic[]>([]);
  const [selected, setSelected] = useState<string>('');
  // sem agente pré-escolhido: o nome do token nasce do agente certo
  // último agente usado neste navegador (conveniência; nada sensível)
  const [agent, setAgentState] = useState<AgentId | ''>(() => readLast().agent ?? '');
  const [clientQuery, setClientQuery] = useState('');
  function setAgent(id: AgentId) {
    setAgentState(id);
    writeLast({ agent: id });
  }
  const [createdAgent, setCreatedAgent] = useState<AgentId | ''>('');
  // validade padrão de 90 dias: token sem validade só por escolha explícita
  const [expiry, setExpiry] = useState<'' | '30' | '90' | '365'>('90');
  const [confirmWrite, setConfirmWrite] = useState(false);
  const [plaintext, setPlaintext] = useState<string>(''); // token recém-gerado (1x)
  const [createdId, setCreatedId] = useState<string>('');
  // escopo escolhido e escopo do token já gerado (a config segue o gerado)
  const [scope, setScope] = useState<Scope>('one');
  const [createdScope, setCreatedScope] = useState<Scope>('one');
  const [keyCopied, setKeyCopied] = useState(false);
  const [agentName, setAgentName] = useState('');
  // ação que descartaria o token não copiado; espera confirmação
  const [pendingDiscard, setPendingDiscard] = useState<(() => void) | null>(null);
  // primeira chamada do agente com o token recém-gerado (lastUsedAt na API)
  const [firstUse, setFirstUse] = useState<
    { state: 'waiting' } | { state: 'ok'; at: string } | { state: 'timeout' } | null
  >(null);

  const unsavedKey = !!plaintext && !keyCopied;
  useLeaveGuard(
    unsavedKey,
    'O token de agente gerado ainda não foi copiado e não aparece de novo. Sair mesmo assim?',
  );

  function discardKey() {
    setPlaintext('');
    setCreatedId('');
    setKeyCopied(false);
  }

  // O MCP valida o token de agente no portal ao abrir a sessão, o que marca
  // lastUsedAt. Então "usado" = o agente conectou de fato.
  useEffect(() => {
    if (!createdId) {
      setFirstUse(null);
      return;
    }
    setFirstUse({ state: 'waiting' });
    let stop = false;
    const started = Date.now();
    const LIMIT_MS = 10 * 60 * 1000;
    const tick = async () => {
      if (stop) return;
      try {
        const list = await api.listTokens();
        const tk = list.find((x) => x.id === createdId);
        if (tk?.lastUsedAt) {
          setFirstUse({ state: 'ok', at: tk.lastUsedAt });
          setTokens(list);
          return;
        }
      } catch {
        /* falha momentânea: tenta de novo no próximo ciclo */
      }
      if (Date.now() - started > LIMIT_MS) {
        setFirstUse({ state: 'timeout' });
        return;
      }
      timer = window.setTimeout(tick, 5000);
    };
    let timer = window.setTimeout(tick, 5000);
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [createdId]);

  /** Roda `action`; se houver token não copiado, pede confirmação antes. */
  function guarded(action: () => void) {
    if (unsavedKey) setPendingDiscard(() => action);
    else action();
  }
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const [c, t] = await Promise.all([api.myClients(), api.listTokens()]);
      // admin recebe todos os clientes, inclusive inativos: só os ativos conectam
      const live = c.filter((x) => x.active !== false);
      setClients(live);
      setTokens(t);
      if (!selected && live.length > 0) {
        // volta ao último cliente usado, se ainda estiver liberado
        const last = readLast().client;
        setSelected(live.some((x) => x.id === last) ? last! : live[0].id);
      }
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao carregar');
    }
  }
  useEffect(() => {
    load();
    try {
      localStorage.removeItem(LEGACY_SERVER_TOKEN_KEY);
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const client = clients.find((c) => c.id === selected) || null;
  const qn = norm(clientQuery.trim());
  const shownClients = qn
    ? clients.filter((c) => norm(`${c.name} ${c.environment} ${envLabel(c.environment)}`).includes(qn))
    : clients;

  function pickClient(id: string) {
    if (id === selected) return;
    guarded(() => {
      discardKey();
      setSelected(id);
      writeLast({ client: id });
    });
  }

  // tokens ativos que alcançam ESTE cliente (só ele ou todos os clientes)
  const clientTokens = useMemo(
    () =>
      tokens.filter(
        (t) => t.active && (t.clientIds === null || t.clientIds.includes(selected)),
      ),
    [tokens, selected],
  );

  const multi = clients.length > 1;
  const effScope: Scope = multi ? scope : 'one';
  // Desde o PR #35 a concessão é a única trava de escrita: o token herda a
  // escrita de cada cliente que alcança. Mostrar e confirmar quando há produção.
  const writeAll = clients.filter((c) => c.access === 'write');
  const writeProdAll = writeAll.filter((c) => isProductionEnv(c.environment));
  const reachWriteProd =
    effScope === 'all'
      ? writeProdAll
      : client && client.access === 'write' && isProductionEnv(client.environment)
        ? [client]
        : [];
  const agentInfo = agent ? AGENTS.find((a) => a.id === agent)! : null;
  const isOauth = agentInfo?.kind === 'oauth';
  // Nome do token = agente + alcance: distingue os tokens na hora de revogar
  // ("Cursor · Social (Produção)" em vez de "Social-producao").
  const reach =
    effScope === 'all'
      ? 'todos os meus clientes'
      : client
        ? `${client.name} (${envLabel(client.environment)})`
        : '';
  // nome = agente (+ apelido opcional) + alcance
  const keyName = agentInfo
    ? `${agentInfo.label}${agentName.trim() ? ` (${agentName.trim()})` : ''} · ${reach}`
    : '';
  const dupName = clientTokens.some((t) => t.name === keyName);
  // a configuração segue o token gerado; antes de gerar, segue a escolha
  const cfgScope: Scope = plaintext ? createdScope : effScope;
  const cfgClientId = cfgScope === 'all' ? null : (client?.id ?? null);

  function requestGen() {
    if (reachWriteProd.length > 0) setConfirmWrite(true);
    else genKey();
  }

  async function genKey() {
    setConfirmWrite(false);
    if (!client || !agentInfo) return;
    setErr(null);
    setBusy(true);
    try {
      // sem clientIds = todos os clientes concedidos (inclusive futuros)
      const dto: { name: string; clientIds?: string[]; expiresInDays?: number } = { name: keyName };
      if (effScope === 'one') dto.clientIds = [client.id];
      if (expiry) dto.expiresInDays = Number(expiry);
      const res = await api.createTokenForMe(dto);
      setPlaintext(res.plaintext);
      setCreatedId(res.token.id);
      setCreatedScope(effScope);
      setCreatedAgent(agent);
      setKeyCopied(false);
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível gerar o token de agente.');
    } finally {
      setBusy(false);
    }
  }

  const snippet = client && agent
    ? buildSnippet(agent, {
        clientId: cfgClientId,
        env: client.environment,
        clientName: client.name,
        agentToken: plaintext,
      })
    : '';

  return (
    <div {...stylex.props(s.grid)}>
      <h2 {...stylex.props(ui.h2)}>Conectar seu agente</h2>
      <p {...stylex.props(ui.muted)}>
        {agentInfo?.kind === 'oauth'
          ? 'Em 3 passos: escolha o cliente e o agente e autorize pelo portal.'
          : 'Em 4 passos: escolha o cliente e o agente, gere o token e cole a configuração no agente.'}
      </p>
      {err && <Alert kind="err">{err}</Alert>}

      {/* passo 1: cliente */}
      <Card>
        <div {...stylex.props(s.step)}>
          <div {...stylex.props(s.num)}>1</div>
          <div {...stylex.props(s.stepBody)}>
            <span {...stylex.props(s.stepTitle)}>Escolha o cliente</span>
            {clients.length === 0 ? (
              <span {...stylex.props(ui.muted)}>
                Nenhum cliente liberado para você ainda. Peça a quem administra o portal para
                conceder acesso a um cliente; ele aparece aqui na próxima vez que abrir esta tela.
              </span>
            ) : (
              <>
                {clients.length > 6 && (
                  <Input
                    type="search"
                    value={clientQuery}
                    onChange={(e) => setClientQuery(e.target.value)}
                    placeholder="Buscar cliente por nome ou ambiente"
                    aria-label="Buscar cliente"
                  />
                )}
                <div
                  {...stylex.props(s.chips)}
                  role="radiogroup"
                  aria-label="Cliente"
                  onKeyDown={(e) => {
                    const i = shownClients.findIndex((c) => c.id === selected);
                    const next = arrowIndex(e, i, shownClients.length);
                    if (next === null) return;
                    e.preventDefault();
                    pickClient(shownClients[next].id);
                    (e.currentTarget.children[next] as HTMLElement | undefined)?.focus();
                  }}
                >
                  {shownClients.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      role="radio"
                      aria-checked={selected === c.id}
                      tabIndex={selected === c.id || (!shownClients.some((x) => x.id === selected) && c === shownClients[0]) ? 0 : -1}
                      onClick={() => pickClient(c.id)}
                      {...stylex.props(s.chip, selected === c.id && s.chipActive)}
                    >
                      {c.name} <EnvBadge environment={c.environment} /> <AccessBadge access={c.access} />
                    </button>
                  ))}
                  {shownClients.length === 0 && (
                    <span {...stylex.props(ui.muted)}>Nenhum cliente encontrado.</span>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </Card>

      {/* passo 2: agente (antes do token: é ele que dá nome ao token) */}
      {client && (
        <Card>
          <div {...stylex.props(s.step)}>
            <div {...stylex.props(s.num)}>2</div>
            <div {...stylex.props(s.stepBody)}>
              <span {...stylex.props(s.stepTitle)} id="agent-label">
                Qual agente vai usar?
              </span>
              <div
                {...stylex.props(s.agentRow)}
                role="radiogroup"
                aria-labelledby="agent-label"
                onKeyDown={(e) => {
                  if ((e.target as HTMLElement).tagName === 'SELECT') return;
                  const i = PRIMARY_AGENTS.findIndex((id) => id === agent);
                  const next = arrowIndex(e, i, PRIMARY_AGENTS.length);
                  if (next === null) return;
                  e.preventDefault();
                  setAgent(PRIMARY_AGENTS[next]);
                  (e.currentTarget.children[next] as HTMLElement | undefined)?.focus();
                }}
              >
                {PRIMARY_AGENTS.map((id) => {
                  const a = AGENTS.find((x) => x.id === id)!;
                  const on = agent === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      tabIndex={on || (!PRIMARY_AGENTS.includes(agent as AgentId) && id === PRIMARY_AGENTS[0]) ? 0 : -1}
                      onClick={() => setAgent(id)}
                      {...stylex.props(s.agentOpt, on && s.agentOn)}
                    >
                      {a.label}
                    </button>
                  );
                })}
                <select
                  aria-label="Outro agente"
                  value={agent && !PRIMARY_AGENTS.includes(agent) ? agent : ''}
                  onChange={(e) => e.target.value && setAgent(e.target.value as AgentId)}
                  {...stylex.props(
                    ui.input,
                    s.agentSelect,
                    !!agent && !PRIMARY_AGENTS.includes(agent) && s.agentOn,
                  )}
                >
                  <option value="">Outro agente…</option>
                  {AGENTS.filter((a) => !PRIMARY_AGENTS.includes(a.id)).map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>
              {plaintext && createdAgent && agent && createdAgent !== agent && (
                <Alert kind="warn">
                  O token gerado está com o nome de{' '}
                  {AGENTS.find((a) => a.id === createdAgent)?.label}. Ele funciona aqui também, mas
                  para os nomes baterem na hora de revogar, gere outro token para este agente.
                </Alert>
              )}
            </div>
          </div>
        </Card>
      )}

      {/* passo 3: token (ou autorização, para agentes OAuth) */}
      {client && agentInfo && (
        <Card>
          <div {...stylex.props(s.step)}>
            <div {...stylex.props(s.num)}>3</div>
            <div {...stylex.props(s.stepBody)}>
              {isOauth ? (
                <>
                  <span {...stylex.props(s.stepTitle)}>Autorize pelo portal</span>
                  <span {...stylex.props(ui.muted)}>
                    O {agentInfo.label} entra por OAuth: não precisa de token de agente. Você autoriza
                    no portal e escolhe ali o cliente (ou todos).
                  </span>
                  <CopyField label="Server URL" value={oauthUrl()} />
                  <ol {...stylex.props(s.olSteps)}>
                    <li>No ChatGPT: Settings → Connectors → Developer mode → Create.</li>
                    <li>
                      Cole a <strong>Server URL</strong> acima.
                    </li>
                    <li>
                      Authentication: <strong>OAuth</strong>.
                    </li>
                    <li>
                      Ao criar, o ChatGPT abre o login do portal: entre e escolha o cliente/ambiente
                      a liberar.
                    </li>
                  </ol>
                  <span {...stylex.props(ui.muted)}>Requer o servidor OAuth do portal ativo.</span>
                </>
              ) : (
                <>
                  <span {...stylex.props(s.stepTitle)}>Gere o token de agente</span>
                  <span {...stylex.props(ui.muted)}>
                    O token é pessoal: identifica você no MCP e só alcança clientes concedidos a
                    você. Um por agente, para revogar um sem derrubar os outros.
                  </span>
                  {multi && (
                    <fieldset {...stylex.props(s.scopeSet)}>
                      <legend {...stylex.props(s.scopeLegend)}>O que este token alcança?</legend>
                      <label {...stylex.props(s.scopeOpt, effScope === 'one' && s.scopeOn)}>
                        <input
                          type="radio"
                          name="scope"
                          checked={effScope === 'one'}
                          onChange={() => setScope('one')}
                        />
                        <span {...stylex.props(s.scopeText)}>
                          <span {...stylex.props(ui.rowWrap)}>
                            <strong>Só {client.name}</strong>
                            <EnvBadge environment={client.environment} />
                          </span>
                          <span {...stylex.props(ui.muted)}>
                            O agente sempre opera neste cliente. Mais seguro.
                          </span>
                        </span>
                      </label>
                      <label {...stylex.props(s.scopeOpt, effScope === 'all' && s.scopeOn)}>
                        <input
                          type="radio"
                          name="scope"
                          checked={effScope === 'all'}
                          onChange={() => setScope('all')}
                        />
                        <span {...stylex.props(s.scopeText)}>
                          <strong>Todos os meus clientes ({clients.length})</strong>
                          <span {...stylex.props(ui.muted)}>
                            O agente escolhe o cliente em cada sessão e não grava sem um cliente
                            escolhido. Vale também para clientes concedidos depois.{' '}
                            {writeAll.length === 0
                              ? 'Só leitura em todos.'
                              : `Escrita em ${writeAll.length} ${
                                  writeAll.length === 1 ? 'cliente' : 'clientes'
                                }${
                                  writeProdAll.length > 0
                                    ? `, ${writeProdAll.length} de produção`
                                    : ''
                                }.`}
                          </span>
                        </span>
                      </label>
                    </fieldset>
                  )}
                  <details {...stylex.props(s.opts)}>
                    <summary {...stylex.props(s.optsSummary)}>
                      Opções: validade {EXPIRY_LABEL[expiry]}
                      {agentName.trim() ? `, apelido “${agentName.trim()}”` : ''}
                    </summary>
                    <div {...stylex.props(s.nameRow)}>
                      <Field label="Apelido (opcional)">
                        <Input
                          value={agentName}
                          onChange={(e) => setAgentName(e.target.value)}
                          placeholder="ex.: notebook, servidor de CI"
                          maxLength={40}
                        />
                      </Field>
                      <Field label="Validade">
                        <select
                          value={expiry}
                          onChange={(e) => setExpiry(e.target.value as typeof expiry)}
                          {...stylex.props(ui.input)}
                        >
                          <option value="30">30 dias</option>
                          <option value="90">90 dias</option>
                          <option value="365">1 ano</option>
                          <option value="">Sem validade</option>
                        </select>
                      </Field>
                    </div>
                  </details>
                  <div>
                    <Button variant="primary" onClick={() => guarded(requestGen)} disabled={busy}>
                      {busy ? 'Gerando…' : plaintext ? 'Gerar outro token' : 'Gerar token'}
                    </Button>
                  </div>
                  <span {...stylex.props(ui.muted)}>
                    {plaintext ? 'Nome do próximo token' : 'Nome do token'}: <strong>{keyName}</strong>
                  </span>
                  {plaintext && createdScope !== effScope && (
                    <Alert kind="warn">
                      O token abaixo alcança{' '}
                      {createdScope === 'all' ? 'todos os seus clientes' : `só ${client.name}`}, e a
                      configuração do passo 4 segue ele. Para{' '}
                      {effScope === 'all' ? 'todos os clientes' : `só ${client.name}`}, gere outro
                      token.
                    </Alert>
                  )}
                  {dupName && !plaintext && (
                    <Alert kind="warn">
                      Já existe um token ativo com esse nome. Dê um apelido (em Opções) ou revogue o
                      antigo em Meus tokens, para não confundir os dois.
                    </Alert>
                  )}

                  {plaintext && (
                    <SecretOnce
                      value={plaintext}
                      noun="o token"
                      copied={keyCopied}
                      onCopied={() => setKeyCopied(true)}
                    />
                  )}

                  {clientTokens.length > 0 && (
                    <span {...stylex.props(ui.muted)}>
                      Você tem {clientTokens.length}{' '}
                      {clientTokens.length === 1 ? 'token ativo que alcança' : 'tokens ativos que alcançam'}{' '}
                      {client.name}. <a href="#/tokens">Ver e revogar em Meus tokens</a>.
                    </span>
                  )}
                </>
              )}
            </div>
          </div>
        </Card>
      )}

      {/* passo 4: configuração do agente escolhido */}
      {client && agentInfo && !isOauth && (
        <Card>
          <div {...stylex.props(s.step)}>
            <div {...stylex.props(s.num)}>4</div>
            <div {...stylex.props(s.stepBody)}>
              <span {...stylex.props(s.stepTitle)}>Configure o {agentInfo.label}</span>
              <span {...stylex.props(ui.muted)}>
                Nome do servidor no agente:{' '}
                <code {...stylex.props(ui.mono)}>
                  {cfgClientId ? serverName(client.environment, client.name) : serverName(null)}
                </code>
                {cfgClientId ? ' (um por cliente, para não misturar).' : ' (escolhe o cliente na sessão).'}
              </span>

              <span {...stylex.props(ui.muted)}>
                Onde colar: <strong>{agentInfo.file}</strong>. {agentInfo.note}
              </span>

              <ConnectIllustration agent={agentInfo.id} kind={agentInfo.kind} />

              {!plaintext && (
                <span {...stylex.props(s.waitNote)}>
                  A configuração aparece aqui depois que você gerar o token no passo 3: assim você
                  não cola no agente um trecho que ainda não funciona.
                </span>
              )}

              {plaintext &&
                (agentInfo.kind === 'json' ||
                agentInfo.kind === 'toml' ||
                agentInfo.kind === 'cli') && (
                <CodeBlock text={snippet} onCopied={plaintext ? () => setKeyCopied(true) : undefined} />
              )}

              {plaintext && agentInfo.kind === 'ui-headers' && (
                <div {...stylex.props(ui.stack)}>
                  <CopyField label="URL" value={endpointUrl(cfgClientId)} />
                  {headerPairs({
                    clientId: cfgClientId,
                    env: client.environment,
                    agentToken: plaintext,
                  }).map((h) => (
                    <CopyField
                      key={h.name}
                      label={h.name}
                      value={h.value}
                      onCopied={
                        plaintext && h.value.includes(plaintext) ? () => setKeyCopied(true) : undefined
                      }
                    />
                  ))}
                </div>
              )}

              {firstUse?.state === 'waiting' && (
                <span {...stylex.props(s.waitNote)} role="status">
                  Aguardando a primeira chamada do seu agente com este token… Cole a configuração,
                  reinicie o agente e peça uma consulta simples ao Sankhya.
                </span>
              )}
              {firstUse?.state === 'ok' && (
                <Alert kind="ok">
                  <strong>Seu agente conectou.</strong> Primeira chamada às{' '}
                  {new Date(firstUse.at).toLocaleTimeString('pt-BR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                  . Já pode usar o MCP por ele.
                </Alert>
              )}
              {firstUse?.state === 'timeout' && (
                <Alert kind="warn">
                  Nenhuma chamada com este token em 10 minutos. Confira se colou a configuração
                  inteira, com o token completo, no lugar indicado acima, e reinicie o agente. Se
                  ainda falhar, revogue este token em Meus tokens e gere outro.
                </Alert>
              )}

              <span {...stylex.props(ui.muted)}>
                Endpoint: <span {...stylex.props(ui.mono)}>{endpointUrl(cfgClientId)}</span>
                {!plaintext && ' — gere o token no passo 3 para preencher a configuração.'}
              </span>
            </div>
          </div>
        </Card>
      )}

      <ConfirmDialog
        open={confirmWrite}
        tone="prod"
        title={`Gerar token com escrita em produção?`}
        confirmLabel="Gerar token com escrita"
        busy={busy}
        onConfirm={genKey}
        onCancel={() => setConfirmWrite(false)}
      >
        <span>
          Com este token, o agente pode gravar no ERP de{' '}
          <strong>{reachWriteProd.map((c) => c.name).join(', ')}</strong>
          {' '}(produção): subir JARs, alterar botões,
          eventos e campos.
        </span>
        <Alert kind="warn">
          Não há outra trava além da sua concessão de escrita. O portal registra os acessos do
          agente, não as gravações no ERP.
        </Alert>
        <span {...stylex.props(ui.muted)}>
          Validade: {EXPIRY_LABEL[expiry]}. Para só consultar, peça uma concessão de leitura ou use
          um cliente de homologação.
        </span>
      </ConfirmDialog>

      <ConfirmDialog
        open={pendingDiscard !== null}
        tone="danger"
        title="Descartar o token que ainda não foi copiado?"
        confirmLabel="Descartar token"
        onConfirm={() => {
          const action = pendingDiscard;
          setPendingDiscard(null);
          action?.();
        }}
        onCancel={() => setPendingDiscard(null)}
      >
        <span>
          O token continua ativo, mas não aparece de novo. Se não copiou, revogue-o depois na lista
          de tokens ativos.
        </span>
      </ConfirmDialog>

    </div>
  );
}
