import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
  CODEX_TOKEN_ENV,
  endpointUrl,
  headerPairs,
  oauthUrl,
  serverName,
  type AgentId,
} from '../connect';
import {
  Card,
  Alert,
  Status,
  CodeBlock,
  Input,
  Field,
  EnvBadge,
  AccessBadge,
  ConfirmDialog,
  CopyButton,
  PageHeader,
  Button,
  Icon,
  arrowIndex,
  ui,
  breakableUrl,
} from '../ui';
import { useLeaveGuard } from '../leave-guard';
import { WhatsappCard } from './WhatsappCard';
import { envLabel, isProductionEnv } from '../env';

const MOBILE = '@media (max-width: 640px)';

const s = stylex.create({
  grid: { display: 'grid', gap: space.md, gridTemplateColumns: 'minmax(0, 1fr)' },
  step: { display: 'flex', gap: space.md, alignItems: 'flex-start' },
  // numeral simples, não um círculo de stepper; a cor da marca só no passo ativo
  num: {
    flexShrink: 0,
    width: 18,
    fontWeight: 700,
    fontSize: 16,
    lineHeight: 1.35,
    fontVariantNumeric: 'tabular-nums',
    color: colors.textMuted,
  },
  numOn: { color: colors.primary },
  stepBody: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: space.sm },
  stepTitle: {
    fontWeight: 700,
    fontSize: 16,
    lineHeight: 1.35,
    margin: 0,
    outline: 'none',
    scrollMarginTop: space.lg,
  },
  // passo concluído: uma linha com a escolha e "Alterar"
  summary: {
    display: 'flex',
    alignItems: 'center',
    gap: space.md,
    flexWrap: 'wrap',
    rowGap: space.xs,
  },
  summaryLabel: { fontWeight: 600, fontSize: 15, margin: 0, color: colors.textMuted },
  summaryValue: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    flexWrap: 'wrap',
    fontSize: 15,
    fontWeight: 600,
    minWidth: 0,
  },
  summaryEdit: { marginLeft: 'auto', color: colors.primary },
  compact: { paddingTop: space.md, paddingBottom: space.md },
  chips: { display: 'flex', flexWrap: 'wrap', gap: space.sm },
  // mesma forma das opções de agente (agentOpt): retângulo 8px, nada de pílula
  chip: {
    padding: `${space.sm} ${space.md}`,
    borderRadius: 8,
    border: `1px solid ${colors.borderStrong}`,
    backgroundColor: colors.surface,
    color: colors.text,
    fontFamily: 'inherit',
    fontSize: 14,
    fontWeight: 600,
    cursor: 'pointer',
    minHeight: 40,
    display: 'inline-flex',
    alignItems: 'center',
    gap: space.sm,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
  },
  // selecionado por contorno + fundo leve da marca (cheio brigaria com o selo de produção)
  chipActive: {
    borderColor: colors.focus,
    boxShadow: `inset 0 0 0 1px ${colors.focus}`,
    backgroundColor: colors.primaryBg,
  },
  // marca de seleção à esquerda do chip de empresa (checkbox)
  chipMark: {
    width: 16,
    height: 16,
    flexShrink: 0,
    borderRadius: 4,
    border: `1.5px solid ${colors.borderStrong}`,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: colors.surface,
  },
  chipMarkOn: { borderColor: colors.focus, backgroundColor: colors.primary },
  specifics: { display: 'flex', flexDirection: 'column', gap: space.sm, marginTop: space.sm },
  agentRow: { display: 'flex', flexWrap: 'wrap', gap: space.sm, alignItems: 'stretch' },
  agentOpt: {
    padding: `${space.sm} ${space.md}`,
    borderRadius: 8,
    border: `1px solid ${colors.borderStrong}`,
    backgroundColor: colors.surface,
    color: colors.text,
    fontFamily: 'inherit',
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
    backgroundColor: colors.primaryBg,
  },
  // linha de estado da primeira chamada: ponto + texto, sem caixa
  waitNote: { display: 'flex', flexDirection: 'column', gap: space.xs },
  waitHint: { fontSize: 13, color: colors.textMuted, lineHeight: 1.45 },
  elapsed: { fontVariantNumeric: 'tabular-nums', color: colors.textMuted },
  scopeSet: {
    border: 'none',
    margin: 0,
    marginTop: space.sm,
    padding: 0,
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
    gap: space.sm,
    alignItems: 'start',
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
  scopeOn: { borderColor: colors.focus, backgroundColor: colors.primaryBg },
  scopeText: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 14 },
  opts: { fontSize: 14 },
  optsBody: { display: 'flex', flexDirection: 'column', gap: space.sm },
  optsSummary: {
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    width: 'fit-content',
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
  // segredo mostrado uma vez: o token e "Copiar token" numa linha só
  secret: {
    display: 'flex',
    flexDirection: 'column',
    gap: space.sm,
    padding: space.md,
    borderRadius: 8,
    backgroundColor: colors.warnBg,
  },
  secretDone: { backgroundColor: colors.surfaceAlt },
  secretHead: { color: colors.warn, fontSize: 14, lineHeight: 1.45 },
  secretRow: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    [MOBILE]: { flexDirection: 'column', alignItems: 'stretch' },
  },
  secretVal: {
    flex: 1,
    minWidth: 0,
    display: 'block',
    padding: `${space.sm} ${space.md}`,
    borderRadius: 6,
    backgroundColor: colors.surface,
    border: `1px solid ${colors.borderStrong}`,
    color: colors.text,
    userSelect: 'all',
    overflowWrap: 'anywhere',
  },
  copied: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    color: colors.success,
    fontSize: 14,
    fontWeight: 600,
  },
  check: { width: 16, height: 16, flexShrink: 0 },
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
    fontSize: 13,
    fontWeight: 600,
    color: colors.textMuted,
    flexShrink: 0,
    minWidth: 92,
  },
  copyVal: { flex: 1, minWidth: 0, overflowX: 'auto', whiteSpace: 'nowrap' },
  olSteps: { margin: 0, paddingLeft: space.lg, display: 'flex', flexDirection: 'column', gap: space.xs, fontSize: 14 },
  lead: { fontSize: 14, lineHeight: 1.5, margin: 0 },
});

/** Nota do agente (connect.ts): trechos entre crases viram <code>. */
function NoteText({ text }: { text: string }) {
  return (
    <>
      {text.split('`').map((part, i) =>
        i % 2 === 1 ? (
          <code key={i} {...stylex.props(ui.mono)}>{part}</code>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** "agora" nos primeiros segundos; depois "há 12 s" / "há 2 min 05 s", recontado a cada segundo. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const sec = Math.max(0, Math.floor((now - since) / 1000));
  const txt =
    sec < 60 ? `${sec} s` : `${Math.floor(sec / 60)} min ${String(sec % 60).padStart(2, '0')} s`;
  return <span {...stylex.props(s.elapsed)}>{sec < 5 ? 'agora' : `há ${txt}`}</span>;
}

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
      <CopyButton value={value} label="Copiar" variant="ghost" onCopied={onCopied} />
    </div>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" {...stylex.props(s.check)}>
      <path
        d="M4 10.5l4 4 8-9"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Passo concluído recolhido numa linha: "1  Alcance  Zapi [Produção]   Alterar". */
function StepSummary({
  n,
  label,
  children,
  editLabel,
  onEdit,
}: {
  n: number;
  label: string;
  children: ReactNode;
  editLabel?: string;
  onEdit?: () => void;
}) {
  return (
    <div {...stylex.props(s.summary)}>
      <span {...stylex.props(s.num)}>{n}</span>
      <h2 {...stylex.props(s.summaryLabel)}>{label}</h2>
      <span {...stylex.props(s.summaryValue)}>{children}</span>
      {onEdit && (
        <button
          type="button"
          onClick={onEdit}
          aria-label={editLabel ?? 'Alterar'}
          {...stylex.props(ui.textAction, s.summaryEdit)}
        >
          Alterar
        </button>
      )}
    </div>
  );
}

// Chave antiga: o token do servidor ficava salvo no navegador. Não existe mais;
// é apagada para não deixar o segredo compartilhado para trás.
const LEGACY_SERVER_TOKEN_KEY = 'smcp_server_token';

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

const norm = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const EXPIRY_LABEL: Record<string, string> = {
  '': 'sem validade',
  '30': '30 dias',
  '90': '90 dias',
  '365': '1 ano',
};

// A escolha da ferramenta na saída NÃO muda o que o token faz: o token não
// guarda agente. Só os agentes baseados em token entram aqui (o ChatGPT usa
// OAuth, sem token, e tem uma opção à parte no rodapé).
const TOKEN_AGENTS = AGENTS.filter((a) => a.kind !== 'oauth');
const TOKEN_AGENT_ORDER: AgentId[] = TOKEN_AGENTS.map((a) => a.id);
const OAUTH_AGENT = AGENTS.find((a) => a.kind === 'oauth') ?? null;

// comando para conferir a conexão, para os agentes que têm um (ver notas em connect.ts)
const VERIFY_CMD: Partial<Record<AgentId, string>> = {
  'claude-code': 'claude mcp list',
  codex: 'codex mcp list',
  gemini: 'gemini mcp list',
};

const reducedMotion = () => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

export function Connect({ isAdmin = false }: { isAdmin?: boolean }) {
  const [clients, setClients] = useState<MyClient[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [tokens, setTokens] = useState<AgentTokenPublic[]>([]);
  // Alcance do token: allScope = todos os concedidos (inclusive futuros, clientIds=null);
  // senão, as empresas específicas marcadas. Mutuamente exclusivos (decisão do dono).
  const [allScope, setAllScopeState] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [clientQuery, setClientQuery] = useState('');
  // ferramenta da SAÍDA: só troca o trecho de configuração; o token não depende dela.
  // Último agente usado neste navegador (conveniência; nada sensível). Nunca OAuth aqui.
  const [agent, setAgentState] = useState<AgentId>(() => {
    const last = readLast().agent;
    return last && TOKEN_AGENT_ORDER.includes(last) ? last : TOKEN_AGENT_ORDER[0];
  });
  function setAgent(id: AgentId) {
    setAgentState(id);
    writeLast({ agent: id });
  }
  const [agentName, setAgentName] = useState('');
  // validade padrão de 90 dias: token sem validade só por escolha explícita
  const [expiry, setExpiry] = useState<'' | '30' | '90' | '365'>('90');
  const [confirmWrite, setConfirmWrite] = useState(false);
  // nível do token: null = padrão (só leitura quando alcança escrita em produção)
  const [accessChoice, setAccessChoice] = useState<'read' | 'write' | null>(null);
  const [plaintext, setPlaintext] = useState<string>(''); // token recém-gerado (1x)
  const [createdId, setCreatedId] = useState<string>('');
  // escopo/nível do token já gerado: a configuração segue o gerado, não a escolha atual
  const [createdClientIds, setCreatedClientIds] = useState<string[] | null>(null);
  const [createdAccess, setCreatedAccess] = useState<'read' | 'write'>('read');
  const [createdName, setCreatedName] = useState('');
  const [keyCopied, setKeyCopied] = useState(false);
  // ação que descartaria o token não copiado; espera confirmação
  const [pendingDiscard, setPendingDiscard] = useState<(() => void) | null>(null);
  // primeira chamada do agente com o token recém-gerado (lastUsedAt na API)
  const [firstUse, setFirstUse] = useState<
    { state: 'waiting'; since: number } | { state: 'ok'; at: string } | { state: 'timeout' } | null
  >(null);
  const heads = useRef<Record<number, HTMLHeadingElement | null>>({});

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
    const started = Date.now();
    setFirstUse({ state: 'waiting', since: started });
    let stop = false;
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
      // Pré-seleciona o último cliente usado neste navegador (se ainda liberado)
      // ou, com um único cliente, ele mesmo. Nunca o primeiro da lista sem a
      // pessoa escolher: poderia ser produção. Sem escolha, o passo 2 espera.
      if (live.length > 0 && picked.length === 0 && !allScope) {
        const last = readLast().client;
        const pre = live.some((x) => x.id === last) ? last! : live.length === 1 ? live[0].id : '';
        if (pre) setPicked([pre]);
      }
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao carregar');
    } finally {
      setLoaded(true);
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

  const singleGranted = clients.length === 1;

  const qn = norm(clientQuery.trim());
  const shownClients = qn
    ? clients.filter((c) => norm(`${c.name} ${c.environment} ${envLabel(c.environment)}`).includes(qn))
    : clients;

  // Mudar o alcance invalida um token já gerado: descarta (com guarda) para a
  // configuração seguir sempre o token vigente.
  function setAllScopeMode() {
    guarded(() => {
      discardKey();
      setAllScopeState(true);
    });
  }
  function setSpecificMode() {
    guarded(() => {
      discardKey();
      setAllScopeState(false);
    });
  }
  function toggleClient(id: string) {
    guarded(() => {
      discardKey();
      setAllScopeState(false);
      setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
      writeLast({ client: id });
    });
  }

  const scopeValid = singleGranted || allScope || picked.length > 0;
  // clientIds que vão (ou foram) para a API. Um cliente concedido: fixa nele.
  const effClientIds: string[] | null = singleGranted
    ? [clients[0].id]
    : allScope
      ? null
      : picked;
  const scopeClients = effClientIds === null ? clients : clients.filter((c) => effClientIds.includes(c.id));

  // Desde o PR #35 a concessão é a única trava de escrita: o token herda a
  // escrita de cada cliente que alcança. Mostrar e confirmar quando há produção.
  const reachWrite = scopeClients.filter((c) => c.access === 'write');
  const reachWriteProd = reachWrite.filter((c) => isProductionEnv(c.environment));
  // Token pode ficar ABAIXO da concessão: só leitura mesmo onde a pessoa grava.
  // Padrão seguro: só leitura quando o alcance inclui escrita em produção.
  const tokenAccess: 'read' | 'write' =
    reachWrite.length === 0 ? 'read' : accessChoice ?? (reachWriteProd.length > 0 ? 'read' : 'write');
  // selos de acesso nos chips só quando os níveis variam (admin: escrita em tudo)
  const mixedAccess = new Set(clients.map((c) => c.access)).size > 1;

  function reachText(ids: string[] | null): string {
    if (ids === null) return 'todos os meus clientes (inclusive futuros)';
    const cs = ids
      .map((id) => clients.find((c) => c.id === id))
      .filter((c): c is MyClient => !!c);
    if (cs.length === 0) return '';
    if (cs.length === 1) return `${cs[0].name} (${envLabel(cs[0].environment)})`;
    if (cs.length <= 3) return cs.map((c) => c.name).join(', ');
    return `${cs.length} empresas`;
  }

  // Nome do token = alcance (+ apelido opcional) + nível, sem agente. Distingue
  // os tokens na hora de revogar ("Zapi (Produção) · só leitura").
  const nick = agentName.trim();
  const keyName = scopeValid
    ? `${nick ? `${nick} · ` : ''}${reachText(effClientIds)}${
        reachWrite.length > 0 && tokenAccess === 'read' ? ' · só leitura' : ''
      }`
    : '';
  const activeTokens = useMemo(() => tokens.filter((t) => t.active), [tokens]);
  const dupName = activeTokens.some((t) => t.name === keyName);

  // a configuração segue o token gerado; antes de gerar, segue a escolha
  const cfgClientIds = plaintext ? createdClientIds : effClientIds;
  const cfgPinnedId = cfgClientIds && cfgClientIds.length === 1 ? cfgClientIds[0] : null;
  const cfgClient = cfgPinnedId ? clients.find((c) => c.id === cfgPinnedId) ?? null : null;

  const agentInfo = AGENTS.find((a) => a.id === agent)!;

  const generated = !!plaintext;
  // 1 = alcance, 2 = o que o token faz, 3 = configurar (saída, não numerada)
  const active: '1' | '2' | '3' = !scopeValid ? '1' : !generated ? '2' : '3';

  // Ao mudar de passo, o foco vai para o título do passo que ficou ativo
  // (nunca no carregamento da página).
  const prevActive = useRef<string | null>(null);
  useEffect(() => {
    if (!loaded) return;
    const prev = prevActive.current;
    prevActive.current = active;
    if (prev === null || prev === active) return;
    const n = Number(active);
    const el = heads.current[n];
    if (!el) return;
    el.focus({ preventScroll: true });
    // token recém-gerado: rola até a saída para o token e o começo ficarem à vista
    ((el.closest('section') ?? el)).scrollIntoView({
      behavior: reducedMotion() ? 'auto' : 'smooth',
      block: n === 3 ? 'start' : 'nearest',
    });
  }, [active, loaded]);

  function requestGen() {
    if (tokenAccess === 'write' && reachWriteProd.length > 0) setConfirmWrite(true);
    else genKey();
  }

  async function genKey() {
    setConfirmWrite(false);
    if (!scopeValid) return;
    setErr(null);
    setBusy(true);
    try {
      // sem clientIds = todos os clientes concedidos (inclusive futuros)
      const dto: {
        name: string;
        clientIds?: string[];
        expiresInDays?: number;
        access?: 'read' | 'write';
      } = { name: keyName, access: tokenAccess };
      if (effClientIds !== null) dto.clientIds = effClientIds;
      if (expiry) dto.expiresInDays = Number(expiry);
      const res = await api.createTokenForMe(dto);
      setPlaintext(res.plaintext);
      setCreatedId(res.token.id);
      setCreatedClientIds(effClientIds);
      setCreatedAccess(tokenAccess);
      setCreatedName(keyName);
      setKeyCopied(false);
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível gerar o token de agente.');
    } finally {
      setBusy(false);
    }
  }

  const snippet = plaintext
    ? buildSnippet(agent, {
        clientId: cfgPinnedId,
        env: cfgClient?.environment ?? '',
        clientName: cfgClient?.name ?? null,
        agentToken: plaintext,
      })
    : '';

  const num = (n: number, on: boolean) => (
    <span {...stylex.props(s.num, on && s.numOn)} aria-hidden="true">
      {n}
    </span>
  );
  const title = (n: number, text: ReactNode, id?: string) => (
    <h2
      id={id}
      tabIndex={-1}
      ref={(el) => {
        heads.current[n] = el;
      }}
      {...stylex.props(s.stepTitle)}
    >
      <span {...stylex.props(ui.srOnly)}>Passo {n}: </span>
      {text}
    </h2>
  );

  // nível, validade e apelido do token (passo 2). Aparece sob a escolha de alcance.
  const whatItDoes = (
    <>
      {reachWrite.length > 0 ? (
        <fieldset {...stylex.props(s.scopeSet)}>
          <legend {...stylex.props(s.scopeLegend)}>O que este token pode fazer?</legend>
          <label {...stylex.props(s.scopeOpt, tokenAccess === 'read' && s.scopeOn)}>
            <input
              type="radio"
              name="token-access"
              checked={tokenAccess === 'read'}
              onChange={() => setAccessChoice('read')}
            />
            <span {...stylex.props(s.scopeText)}>
              <span {...stylex.props(ui.rowWrap)}>
                <strong>Só leitura</strong>
                {reachWriteProd.length > 0 && <span {...stylex.props(ui.muted)}>recomendado</span>}
              </span>
              <span {...stylex.props(ui.muted)}>
                Consulta dicionário, telas e dados. Não grava, mesmo onde você tem escrita.
              </span>
            </span>
          </label>
          <label {...stylex.props(s.scopeOpt, tokenAccess === 'write' && s.scopeOn)}>
            <input
              type="radio"
              name="token-access"
              checked={tokenAccess === 'write'}
              onChange={() => setAccessChoice('write')}
            />
            <span {...stylex.props(s.scopeText)}>
              <span {...stylex.props(ui.rowWrap)}>
                <strong>Leitura e escrita</strong>
                <AccessBadge access="write" />
              </span>
              <span {...stylex.props(ui.muted)}>
                Grava onde você tem escrita
                {reachWriteProd.length > 0
                  ? `, inclusive em produção (${reachWriteProd.map((c) => c.name).join(', ')}).`
                  : '.'}
              </span>
            </span>
          </label>
        </fieldset>
      ) : (
        <span {...stylex.props(ui.muted)}>
          Só leitura: você não tem escrita nas empresas do alcance escolhido.
        </span>
      )}
      <details {...stylex.props(s.opts)}>
        <summary {...stylex.props(s.optsSummary)}>
          <span data-chevron>
            <Icon name="chevron-down" />
          </span>
          Opções: validade {EXPIRY_LABEL[expiry]}
          {nick ? `, apelido “${nick}”` : ''}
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
    </>
  );

  return (
    <div {...stylex.props(s.grid)}>
      <PageHeader
        title="Conectar seu agente"
        lede="Em 2 passos: escolha o alcance e o que o token faz; depois copie a configuração no agente."
      />
      {err && <Alert kind="err">{err}</Alert>}

      {/* passo 1: alcance (quais empresas o token alcança) */}
      <Card xstyle={generated ? s.compact : undefined}>
        {generated ? (
          <StepSummary
            n={1}
            label="Alcance"
            editLabel="Alterar alcance"
            onEdit={() => guarded(discardKey)}
          >
            {reachText(createdClientIds)}
          </StepSummary>
        ) : (
          <div {...stylex.props(s.step)}>
            {num(1, active === '1')}
            <div {...stylex.props(s.stepBody)}>
              {title(1, 'Quais empresas este token alcança?', 'scope-label')}
              {!loaded ? null : clients.length === 0 ? (
                isAdmin ? (
                  <span {...stylex.props(ui.muted)}>
                    Nenhum cliente ativo ainda. Cadastre um cliente em{' '}
                    <a href="#/clientes" {...stylex.props(ui.link)}>
                      Clientes
                    </a>
                    ; ele aparece aqui na próxima vez que abrir esta tela.
                  </span>
                ) : (
                  <span {...stylex.props(ui.muted)}>
                    Nenhum cliente liberado para você ainda. Peça a quem administra o portal para
                    conceder acesso a um cliente; ele aparece aqui na próxima vez que abrir esta tela.
                  </span>
                )
              ) : singleGranted ? (
                <span {...stylex.props(ui.rowWrap)}>
                  <strong>{clients[0].name}</strong>
                  <EnvBadge environment={clients[0].environment} />
                  <span {...stylex.props(ui.muted)}>
                    {clients[0].access === 'write'
                      ? 'Seu único cliente. No passo 2 dá para gerar um token só de leitura.'
                      : 'Seu único cliente (só leitura).'}
                  </span>
                </span>
              ) : (
                <>
                  <fieldset
                    {...stylex.props(s.scopeSet)}
                    aria-describedby="scope-label"
                  >
                    <label {...stylex.props(s.scopeOpt, !allScope && s.scopeOn)}>
                      <input
                        type="radio"
                        name="scope-mode"
                        checked={!allScope}
                        onChange={setSpecificMode}
                      />
                      <span {...stylex.props(s.scopeText)}>
                        <strong>Empresas específicas</strong>
                        <span {...stylex.props(ui.muted)}>
                          O token alcança só as empresas que você marcar. Mais seguro.
                        </span>
                      </span>
                    </label>
                    <label {...stylex.props(s.scopeOpt, allScope && s.scopeOn)}>
                      <input
                        type="radio"
                        name="scope-mode"
                        checked={allScope}
                        onChange={setAllScopeMode}
                      />
                      <span {...stylex.props(s.scopeText)}>
                        <strong>Todos os concedidos (inclusive futuros)</strong>
                        <span {...stylex.props(ui.muted)}>
                          Alcança todos os seus clientes de hoje e os concedidos depois. O agente
                          escolhe o cliente em cada sessão.
                        </span>
                      </span>
                    </label>
                  </fieldset>
                  {!allScope && (
                    <div {...stylex.props(s.specifics)}>
                      {clients.length > 6 && (
                        <Input
                          type="search"
                          value={clientQuery}
                          onChange={(e) => setClientQuery(e.target.value)}
                          placeholder="Buscar empresa por nome ou ambiente"
                          aria-label="Buscar empresa"
                        />
                      )}
                      <div {...stylex.props(s.chips)} role="group" aria-label="Empresas do alcance">
                        {shownClients.map((c) => {
                          const on = picked.includes(c.id);
                          return (
                            <button
                              key={c.id}
                              type="button"
                              role="checkbox"
                              aria-checked={on}
                              onClick={() => toggleClient(c.id)}
                              {...stylex.props(s.chip, on && s.chipActive)}
                            >
                              <span
                                {...stylex.props(s.chipMark, on && s.chipMarkOn)}
                                aria-hidden="true"
                              >
                                {on && <CheckIcon />}
                              </span>
                              {c.name} <EnvBadge environment={c.environment} />
                              {mixedAccess && (
                                <>
                                  {' '}
                                  <AccessBadge access={c.access} />
                                </>
                              )}
                            </button>
                          );
                        })}
                        {shownClients.length === 0 && (
                          <span {...stylex.props(ui.muted)}>Nenhuma empresa encontrada.</span>
                        )}
                      </div>
                      {picked.length === 0 && (
                        <span {...stylex.props(ui.muted)}>Marque pelo menos uma empresa.</span>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </Card>

      {/* passo 2: o que o token faz (nível, validade, nome) e geração */}
      {scopeValid && (
        <Card xstyle={generated ? s.compact : undefined}>
          {generated ? (
            <StepSummary
              n={2}
              label="O token faz"
              editLabel="Alterar o que o token faz"
              onEdit={() => guarded(discardKey)}
            >
              {createdAccess === 'write' ? 'Leitura e escrita' : 'Só leitura'} · {EXPIRY_LABEL[expiry]}
              {nick ? ` · apelido “${nick}”` : ''}
            </StepSummary>
          ) : (
            <div {...stylex.props(s.step)}>
              {num(2, active === '2')}
              <div {...stylex.props(s.stepBody)}>
                {title(2, 'O que este token faz?', 'what-label')}
                <span {...stylex.props(ui.muted)}>
                  O token é pessoal: identifica você no MCP e só alcança as empresas do passo 1 —
                  e vale para qualquer um dos seus agentes.
                </span>
                {whatItDoes}
                <div>
                  <Button variant="primary" onClick={() => guarded(requestGen)} disabled={busy}>
                    {busy ? 'Gerando…' : 'Gerar token'}
                  </Button>
                </div>
                <span {...stylex.props(ui.muted)}>
                  Nome do token: <strong>{keyName}</strong>
                </span>
                {dupName && (
                  <Alert kind="warn">
                    Já existe um token ativo com esse nome. Dê um apelido (em Opções) ou revogue o
                    antigo em Meus tokens, para não confundir os dois.
                  </Alert>
                )}
                {activeTokens.length > 0 && (
                  <span {...stylex.props(ui.muted)}>
                    Você tem {activeTokens.length}{' '}
                    {activeTokens.length === 1 ? 'token ativo' : 'tokens ativos'}.{' '}
                    <a href="#/tokens" {...stylex.props(ui.link)}>
                      Ver e revogar em Meus tokens
                    </a>
                  </span>
                )}
              </div>
            </div>
          )}
        </Card>
      )}

      {/* saída: token gerado + configuração do agente (não numerada) */}
      {generated && (
        <Card>
          <div {...stylex.props(s.stepBody)}>
            <h2
              tabIndex={-1}
              ref={(el) => {
                heads.current[3] = el;
              }}
              {...stylex.props(s.stepTitle)}
            >
              Pronto — configure seu agente
            </h2>

            <div {...stylex.props(s.secret, keyCopied && s.secretDone)}>
              {!keyCopied && (
                <span {...stylex.props(s.secretHead)}>
                  <strong>Copie agora:</strong> o token aparece só esta vez. Se perder, revogue e
                  gere outro.
                </span>
              )}
              <div {...stylex.props(s.secretRow)}>
                <code {...stylex.props(ui.mono, s.secretVal)}>{plaintext}</code>
                <CopyButton
                  value={plaintext}
                  label="Copiar token"
                  onCopied={() => setKeyCopied(true)}
                />
              </div>
              {keyCopied && (
                <span {...stylex.props(s.copied)} role="status">
                  <CheckIcon />
                  Copiado. Guarde em local seguro.
                </span>
              )}
            </div>
            <span {...stylex.props(ui.muted)}>
              Nome do token: <strong>{createdName}</strong>
            </span>

            <div
              {...stylex.props(s.specifics)}
              role="radiogroup"
              aria-label="Ferramenta a configurar"
              onKeyDown={(e) => {
                const i = TOKEN_AGENT_ORDER.findIndex((id) => id === agent);
                const next = arrowIndex(e, i, TOKEN_AGENT_ORDER.length);
                if (next === null) return;
                e.preventDefault();
                setAgent(TOKEN_AGENT_ORDER[next]);
                (e.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')[next])?.focus();
              }}
            >
              <span {...stylex.props(ui.muted)}>
                Escolha a ferramenta; só o trecho abaixo muda. O mesmo token vale para qualquer uma.
              </span>
              <div {...stylex.props(s.agentRow)}>
                {TOKEN_AGENTS.map((a) => {
                  const on = agent === a.id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      tabIndex={on ? 0 : -1}
                      onClick={() => setAgent(a.id)}
                      {...stylex.props(s.agentOpt, on && s.agentOn)}
                    >
                      {a.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <p {...stylex.props(s.lead)}>
              Onde colar: <strong>{agentInfo.file}</strong>. <NoteText text={agentInfo.note} />
            </p>

            {agentInfo.id === 'codex' && (
              <CodeBlock
                label="No terminal"
                text={`export ${CODEX_TOKEN_ENV}="${plaintext}"`}
                onCopied={() => setKeyCopied(true)}
              />
            )}

            {(agentInfo.kind === 'json' ||
              agentInfo.kind === 'toml' ||
              agentInfo.kind === 'cli') && (
              <CodeBlock
                label={agentInfo.kind === 'cli' ? 'Comando' : 'Configuração'}
                text={snippet}
                onCopied={() => setKeyCopied(true)}
              />
            )}

            {agentInfo.kind === 'ui-headers' && (
              <div {...stylex.props(ui.stack)}>
                <CopyField label="URL" value={endpointUrl(cfgPinnedId)} />
                {headerPairs({
                  clientId: cfgPinnedId,
                  env: cfgClient?.environment ?? '',
                  agentToken: plaintext,
                }).map((h) => (
                  <CopyField
                    key={h.name}
                    label={h.name}
                    value={h.value}
                    onCopied={h.value.includes(plaintext) ? () => setKeyCopied(true) : undefined}
                  />
                ))}
              </div>
            )}

            {VERIFY_CMD[agentInfo.id] && (
              <CodeBlock label="Para conferir" text={VERIFY_CMD[agentInfo.id]!} />
            )}

            <span {...stylex.props(ui.muted)}>
              Nome do servidor no agente:{' '}
              <code {...stylex.props(ui.mono, ui.monoWords)}>
                {cfgPinnedId && cfgClient
                  ? serverName(cfgClient.environment, cfgClient.name)
                  : serverName(null)}
              </code>
              {cfgPinnedId ? ' (um por cliente, para não misturar).' : ' (escolhe o cliente na sessão).'}{' '}
              Endpoint: <span {...stylex.props(ui.mono, ui.monoWords)}>{breakableUrl(endpointUrl(cfgPinnedId))}</span>
            </span>

            {firstUse?.state === 'waiting' && (
              <div {...stylex.props(s.waitNote)}>
                <span role="status">
                  <Status>
                    Aguardando a primeira chamada ·{' '}
                    <span aria-hidden="true">
                      <Elapsed since={firstUse.since} />
                    </span>
                  </Status>
                </span>
                <span {...stylex.props(s.waitHint)}>
                  Cole a configuração, reinicie o agente e peça uma consulta simples ao Sankhya.
                </span>
              </div>
            )}
            {firstUse?.state === 'ok' && (
              <div {...stylex.props(s.waitNote)} role="status">
                <Status tone="ok">
                  Conectado · primeira chamada às{' '}
                  {new Date(firstUse.at).toLocaleTimeString('pt-BR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </Status>
                <span {...stylex.props(s.waitHint)}>Já pode usar o MCP por ele.</span>
              </div>
            )}
            {firstUse?.state === 'timeout' && (
              <Alert kind="warn">
                Nenhuma chamada com este token em 10 minutos. Confira se colou a configuração
                inteira, com o token completo, no lugar indicado acima, e reinicie o agente. Se
                ainda falhar, revogue este token em Meus tokens e gere outro.
              </Alert>
            )}
          </div>
        </Card>
      )}

      {/* alternativa sem token: ChatGPT entra por OAuth e escolhe o cliente no portal */}
      {clients.length > 0 && OAUTH_AGENT && (
        <Card>
          <details {...stylex.props(s.opts)}>
            <summary {...stylex.props(s.optsSummary)}>
              <span data-chevron>
                <Icon name="chevron-down" />
              </span>
              Usa o {OAUTH_AGENT.label}? Conecta por OAuth, sem token.
            </summary>
            <div {...stylex.props(s.optsBody)}>
              <span {...stylex.props(ui.muted)}>
                O {OAUTH_AGENT.label} entra por OAuth: não precisa de token de agente. Você autoriza
                no portal e escolhe ali o cliente (ou todos).
              </span>
              <CopyField label="Server URL" value={oauthUrl()} />
              <ol {...stylex.props(s.olSteps)}>
                <li>No ChatGPT: <strong>Settings &gt; Connectors &gt; Developer mode &gt; Create</strong>.</li>
                <li>Cole a <strong>Server URL</strong> (endereço do servidor) acima.</li>
                <li>Authentication: <strong>OAuth</strong>.</li>
                <li>
                  Ao criar, o ChatGPT abre o login do portal: entre e escolha o cliente/ambiente a
                  liberar.
                </li>
              </ol>
              <span {...stylex.props(ui.muted)}>Requer o servidor OAuth do portal ativo.</span>
            </div>
          </details>
        </Card>
      )}

      {/* outro canal, sem token para copiar: assistente no WhatsApp (só leitura) */}
      <WhatsappCard />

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
          Validade: {EXPIRY_LABEL[expiry]}. Para só consultar, cancele e escolha “Só leitura” no
          passo 2.
        </span>
      </ConfirmDialog>

      <ConfirmDialog
        open={pendingDiscard !== null}
        tone="danger"
        title="Revogar o token que ainda não foi copiado?"
        confirmLabel="Revogar e continuar"
        busy={busy}
        onConfirm={async () => {
          const action = pendingDiscard;
          // sem cópia o token não serve a ninguém: revogar em vez de deixá-lo ativo
          if (createdId) {
            setBusy(true);
            try {
              await api.revokeToken(createdId);
            } catch {
              /* segue: aparece ativo em Meus tokens para revogar à mão */
            } finally {
              setBusy(false);
            }
          }
          setPendingDiscard(null);
          action?.();
          void load();
        }}
        onCancel={() => setPendingDiscard(null)}
      >
        <span>
          O token não aparece de novo e, sem cópia, ninguém consegue usá-lo. Ao continuar, o portal
          revoga este token. Para guardá-lo, cancele e copie primeiro.
        </span>
      </ConfirmDialog>
    </div>
  );
}
