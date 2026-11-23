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
import {
  Button,
  Card,
  Alert,
  Badge,
  CodeBlock,
  Input,
  Field,
  EnvBadge,
  AccessBadge,
  ConfirmDialog,
  CopyButton,
  SecretOnce,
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
  nameRow: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 360px) auto',
    gap: space.sm,
    alignItems: 'end',
    justifyContent: 'start',
    [MOBILE]: { gridTemplateColumns: '1fr' },
  },
  serverRow: {
    display: 'flex',
    flexDirection: 'column',
    gap: space.sm,
    maxWidth: 720,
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

const SERVER_TOKEN_KEY = 'smcp_server_token';

type Scope = 'one' | 'all';

export function Connect() {
  const [clients, setClients] = useState<MyClient[]>([]);
  const [tokens, setTokens] = useState<AgentTokenPublic[]>([]);
  const [selected, setSelected] = useState<string>('');
  const [agent, setAgent] = useState<AgentId>('claude-desktop');
  const [plaintext, setPlaintext] = useState<string>(''); // token recém-gerado (1x)
  const [createdId, setCreatedId] = useState<string>('');
  // escopo escolhido e escopo do token já gerado (a config segue o gerado)
  const [scope, setScope] = useState<Scope>('one');
  const [createdScope, setCreatedScope] = useState<Scope>('one');
  const [keyCopied, setKeyCopied] = useState(false);
  const [agentName, setAgentName] = useState('');
  // ação que descartaria o token não copiado; espera confirmação
  const [pendingDiscard, setPendingDiscard] = useState<(() => void) | null>(null);
  const [revoking, setRevoking] = useState<AgentTokenPublic | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);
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

  // O MCP marca lastUsedAt quando valida o token de agente — e só chega lá
  // depois de passar pelo token do servidor. Então "usado" = conectou de fato.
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
  const prodCount = clients.filter((c) => isProductionEnv(c.environment)).length;
  const agentInfo = AGENTS.find((a) => a.id === agent)!;
  // Nome do token = agente + alcance: distingue os tokens na hora de revogar
  // ("Cursor · Social (Produção)" em vez de "Social-producao").
  const reach =
    effScope === 'all'
      ? 'todos os meus clientes'
      : client
        ? `${client.name} (${envLabel(client.environment)})`
        : '';
  const keyName = `${agentName.trim() || agentInfo.label} · ${reach}`;
  const dupName = clientTokens.some((t) => t.name === keyName);
  // a configuração segue o token gerado; antes de gerar, segue a escolha
  const cfgScope: Scope = plaintext ? createdScope : effScope;
  const cfgClientId = cfgScope === 'all' ? null : (client?.id ?? null);

  async function genKey() {
    if (!client) return;
    setErr(null);
    setBusy(true);
    try {
      // sem clientIds = todos os clientes concedidos (inclusive futuros)
      const res = await api.createTokenForMe(
        effScope === 'all' ? { name: keyName } : { name: keyName, clientIds: [client.id] },
      );
      setPlaintext(res.plaintext);
      setCreatedId(res.token.id);
      setCreatedScope(effScope);
      setKeyCopied(false);
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível gerar o token de agente.');
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    if (!revoking) return;
    setRevokeBusy(true);
    try {
      await api.revokeToken(revoking.id);
      if (revoking.id === createdId) discardKey();
      setRevoking(null);
      await load();
    } catch (e) {
      setRevoking(null);
      setErr(e instanceof ApiError ? e.message : 'Falha ao revogar');
    } finally {
      setRevokeBusy(false);
    }
  }
  const snippet = client
    ? buildSnippet(agent, {
        clientId: cfgClientId,
        env: client.environment,
        agentToken: plaintext,
        serverToken,
      })
    : '';

  return (
    <div {...stylex.props(s.grid)}>
      <h2 {...stylex.props(ui.h2)}>Conectar seu agente</h2>
      <p {...stylex.props(ui.muted)}>
        Em 3 passos: escolha o cliente, gere um token de agente e cole a configuração no seu agente.
      </p>
      {err && <Alert kind="err">{err}</Alert>}

      {/* passo 1 */}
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
              <div {...stylex.props(s.chips)}>
                {clients.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => {
                      if (c.id === selected) return;
                      guarded(() => {
                        discardKey();
                        setSelected(c.id);
                      });
                    }}
                    aria-pressed={selected === c.id}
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
              <span {...stylex.props(s.stepTitle)}>Gere um token de agente</span>
              <span {...stylex.props(ui.muted)}>
                O token é pessoal: identifica você no MCP e só alcança clientes concedidos a você.
                Gere um por agente, para revogar um sem derrubar os outros.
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
                        O agente escolhe o cliente em cada sessão (sankhya_selecionar_cliente) e não
                        grava sem um cliente escolhido. Vale também para clientes concedidos depois.
                        {prodCount > 0 &&
                          (prodCount === 1
                            ? ' Inclui 1 cliente de produção.'
                            : ` Inclui ${prodCount} clientes de produção.`)}
                      </span>
                    </span>
                  </label>
                </fieldset>
              )}
              <div {...stylex.props(s.nameRow)}>
                <Field label="Em qual agente vai usar?">
                  <Input
                    value={agentName}
                    onChange={(e) => setAgentName(e.target.value)}
                    placeholder={`${agentInfo.label} (ou ex.: Cursor do notebook)`}
                    maxLength={60}
                  />
                </Field>
                <Button
                  variant="primary"
                  onClick={() => guarded(genKey)}
                  disabled={busy}
                >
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
                  configuração do passo 3 segue ele. Para{' '}
                  {effScope === 'all' ? 'todos os clientes' : `só ${client.name}`}, gere outro token.
                </Alert>
              )}
              {dupName && !plaintext && (
                <Alert kind="warn">
                  Já existe um token ativo com esse nome. Dê outro nome ao agente ou revogue o antigo
                  abaixo, para não confundir os dois.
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
                <div {...stylex.props(ui.stack)}>
                  <span {...stylex.props(ui.muted)}>Tokens ativos que alcançam {client.name}:</span>
                  <div {...stylex.props(s.chips)}>
                    {clientTokens.map((t) => (
                      <span key={t.id} {...stylex.props(ui.row)}>
                        <Badge tone="ok">{t.name}</Badge>
                        <Button
                          variant="ghost"
                          onClick={() => setRevoking(t)}
                          aria-label={`Revogar o token ${t.name}`}
                        >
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
                  <Field label="Token do servidor MCP">
                    <Input
                      value={serverToken}
                      onChange={(e) => saveServerToken(e.target.value)}
                      placeholder="cole aqui o token do servidor"
                      autoComplete="off"
                    />
                  </Field>
                  <span {...stylex.props(ui.muted)}>
                    São dois tokens diferentes. O <strong>token do servidor</strong> abre a porta do
                    MCP e é o mesmo para todos os usuários deste servidor (vai no header{' '}
                    <code {...stylex.props(ui.mono)}>Authorization</code>); peça a quem administra o
                    servidor MCP. O <strong>token de agente</strong>, do passo 2, é só seu e define
                    quais clientes você alcança. Este campo fica salvo só neste navegador.
                  </span>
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

              {(agentInfo.kind === 'json' ||
                agentInfo.kind === 'toml' ||
                agentInfo.kind === 'cli') && (
                <CodeBlock text={snippet} onCopied={plaintext ? () => setKeyCopied(true) : undefined} />
              )}

              {agentInfo.kind === 'ui-headers' && (
                <div {...stylex.props(ui.stack)}>
                  <CopyField label="URL" value={endpointUrl(cfgClientId)} />
                  {headerPairs({
                    clientId: cfgClientId,
                    env: client.environment,
                    agentToken: plaintext,
                    serverToken,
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
                    OAuth não usa headers nem o token de agente do passo 2: você autoriza no
                    portal e escolhe ali o cliente (ou todos). Requer o servidor OAuth do portal ativo.
                  </Alert>
                </div>
              )}

              {agentInfo.kind !== 'oauth' && firstUse?.state === 'waiting' && (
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
              {agentInfo.kind !== 'oauth' && firstUse?.state === 'timeout' && (
                <Alert kind="warn">
                  Nenhuma chamada com este token em 10 minutos. Confira o token do servidor (header
                  Authorization), se a configuração foi salva no lugar certo e reinicie o agente. Se
                  ainda falhar, revogue este token e gere outro.
                </Alert>
              )}

              <span {...stylex.props(ui.muted)}>
                Endpoint:{' '}
                <span {...stylex.props(ui.mono)}>
                  {agentInfo.kind === 'oauth' ? MCP_URL : endpointUrl(cfgClientId)}
                </span>
                {agentInfo.kind !== 'oauth' &&
                  !plaintext &&
                  ' — gere o token no passo 2 para preencher a configuração.'}
              </span>
            </div>
          </div>
        </Card>
      )}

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

      <ConfirmDialog
        open={revoking !== null}
        tone="danger"
        title={revoking ? `Revogar o token “${revoking.name}”?` : 'Revogar token?'}
        confirmLabel="Revogar token"
        busy={revokeBusy}
        onConfirm={revoke}
        onCancel={() => setRevoking(null)}
      >
        <span>O agente configurado com este token perde o acesso. Não dá para desfazer.</span>
      </ConfirmDialog>
    </div>
  );
}
