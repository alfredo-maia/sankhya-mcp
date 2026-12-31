import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, fonts, space } from '../tokens.stylex';
import {
  api,
  type ApiLogEntry,
  type AuditEvent,
  type AllTests,
  type ClientPublic,
  type ClientTestRecord,
  type RetentionInfo,
  type UserPublic,
} from '../api';
import {
  Button,
  Card,
  Scroll,
  Alert,
  Badge,
  Tabs,
  PageHeader,
  Status,
  EnvBadge,
  AccessBadge,
  EmptyState,
  roleLabel,
  ui,
} from '../ui';
import { envLabel, isProductionEnv } from '../env';
import { ApiError } from '../api';

type Tab = 'api' | 'tests' | 'audit';

const MOBILE = '@media (max-width: 640px)';

const s = stylex.create({
  // abas sublinhadas numa linha só, com "Atualizar" no fim; no celular as abas rolam na horizontal
  tabsRow: {
    display: 'flex',
    alignItems: 'center',
    gap: space.md,
    marginBottom: space.md,
    borderBottom: `1px solid ${colors.border}`,
  },
  tabsScroll: {
    flex: '1 1 auto',
    minWidth: 0,
    overflowX: 'auto',
    overflowY: 'hidden',
    scrollSnapType: 'x proximity',
    scrollbarWidth: 'none',
    '::-webkit-scrollbar': { display: 'none' },
  },
  // largura do conteúdo: a lista de abas não quebra linha dentro do rolador
  tabsInner: { width: 'max-content' },
  refresh: { flexShrink: 0, paddingBlock: { default: null, [MOBILE]: 6 }, paddingInline: { default: null, [MOBILE]: 12 } },
  // medida de leitura: ~68 caracteres por linha
  scope: { margin: `0 0 ${space.md}`, fontSize: 13, color: colors.textMuted, maxWidth: '68ch', lineHeight: 1.5, textWrap: 'pretty' },
  filters: {
    display: 'flex',
    gap: space.sm,
    flexWrap: 'wrap',
    // rótulo visível em cima de cada select: alinha os controles pela base
    alignItems: 'flex-end',
    marginBottom: space.md,
  },
  filterField: { display: 'flex', flexDirection: 'column', gap: space.xs, minWidth: 0, width: { default: 'auto', [MOBILE]: '100%' } },
  // filtros compactos: mesmo campo do portal (ui.input), largura do conteúdo
  filter: { width: { default: 'auto', [MOBILE]: '100%' }, maxWidth: { default: 190, [MOBILE]: '100%' }, paddingBlock: 6, paddingInline: 10, fontSize: 13.5 },
  filterText: { minWidth: 200, maxWidth: 260 },
  tokenTrunc: {
    display: 'inline-block',
    maxWidth: { default: 260, [MOBILE]: 'none' },
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: { default: 'nowrap', [MOBILE]: 'normal' },
    verticalAlign: 'bottom',
  },
  // botões de texto precisam da cor explícita (button não herda)
  actLink: { color: colors.primary },
  actPlain: { color: colors.text },
  // célula do token: nome em cima, etiquetas de acesso e motivo embaixo
  tokenCell: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 3 },
  // nome de usuário longo quebra antes dos pontos (como no rodapé do menu),
  // sem cortar o nome nem empurrar a tabela
  whoTrunc: {
    display: 'inline-block',
    maxWidth: 280,
    whiteSpace: 'normal',
    overflowWrap: 'break-word',
    verticalAlign: 'bottom',
  },
  // rótulo da ação quebra em duas linhas quando a coluna aparece
  actionCell: { whiteSpace: 'normal', minWidth: 150, maxWidth: 190 },
  tagRow: { display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' },
  // motivo de negado e detalhes soltos quebram linha em vez de alargar a tabela
  detailText: { fontSize: 13, color: colors.textMuted, whiteSpace: 'normal', maxWidth: '36ch', lineHeight: 1.4 },
  check: { display: 'inline-flex', alignItems: 'center', gap: space.xs, fontSize: 14 },
  spacer: { flex: '1 1 0', minWidth: 0 },
  // aviso de negados nas últimas 24 h, acima da lista
  deniedAlert: { marginBottom: space.md },
  deniedAlertRow: { display: 'flex', alignItems: 'baseline', gap: space.sm, flexWrap: 'wrap', fontVariantNumeric: 'tabular-nums' },
  // hora do acesso negado em negrito, para a linha se destacar
  deniedTime: { fontWeight: 600, color: colors.text },
  clientCell: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'nowrap' },
  more: { marginTop: space.sm },
  cell: { whiteSpace: 'nowrap', verticalAlign: 'middle' },
  num: { fontVariantNumeric: 'tabular-nums' },
  mono: { fontFamily: fonts.mono, fontSize: 12.5, fontVariantNumeric: 'tabular-nums' },
  path: {
    fontFamily: fonts.mono,
    fontSize: 12.5,
    maxWidth: 260,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  muted: { color: colors.textMuted },
  // IP numa linha só: IPv4 cabe inteiro; IPv6 longo corta com o endereço no title
  ip: {
    display: 'block',
    minWidth: 120,
    maxWidth: 150,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontVariantNumeric: 'tabular-nums',
  },
  count: { fontSize: 12, color: colors.textMuted, marginTop: space.sm, fontVariantNumeric: 'tabular-nums' },
  // cabeçalho de dia dentro da tabela de acessos
  dayRow: {
    textAlign: 'left',
    fontSize: 13,
    fontWeight: 600,
    color: colors.textMuted,
    padding: `${space.md} ${space.md} ${space.xs}`,
    borderBottom: `1px solid ${colors.border}`,
  },
  // tabela no desktop; lista empilhada no celular
  wide: { display: { default: 'block', [MOBILE]: 'none' } },
  narrow: { display: { default: 'none', [MOBILE]: 'block' }, listStyle: 'none', margin: 0, padding: 0 },
  dayItem: {
    fontSize: 13,
    fontWeight: 600,
    color: colors.textMuted,
    paddingTop: space.md,
    paddingBottom: space.xs,
    borderBottom: `1px solid ${colors.border}`,
  },
  item: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    paddingBlock: space.sm,
    borderBottom: `1px solid ${colors.border}`,
    fontSize: 14,
  },
  // celular: duas linhas por evento (hora · resultado · quem / cliente · token)
  itemLine: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, whiteSpace: 'nowrap' },
  itemSep: { color: colors.textMuted, flexShrink: 0 },
  itemTrunc: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' },
  itemEnd: { marginLeft: 'auto', flexShrink: 0, paddingLeft: space.xs },
  itemMeta: { fontSize: 13, color: colors.textMuted },
});

// Ações registradas pelo portal (internal.service): só acessos, não escritas no ERP.
const ACTION_LABEL: Record<string, string> = {
  resolve: 'Acesso do agente a um cliente',
  'my-clients': 'Agente consultou os clientes liberados',
  'activator-nodes': 'Ativador registrou os nós do ERP',
};
const RESULT_LABEL: Record<string, string> = { ok: 'Liberado', denied: 'Negado', error: 'Erro' };
const RESULT_TONE: Record<string, 'ok' | 'warn' | 'err'> = { ok: 'ok', denied: 'err', error: 'err' };

// O que cada aba mostra, numa frase (vem do que o backend registra em cada coleção).
const SCOPE: Record<Tab, string> = {
  audit:
    'Cada pedido de acesso de um agente pelo MCP: quem, quando, a qual cliente e se foi liberado ou negado; as gravações no ERP não aparecem aqui.',
  tests:
    'Cada teste de conexão com um cliente: o tipo de API, o resultado, a duração e quantas ferramentas passaram, falharam ou foram puladas.',
  api: 'Toda chamada HTTP à API do portal, inclusive as recusadas: rota, status, duração, quem chamou e de qual IP.',
};

const AUDIT_FETCH = 2000; // o filtro roda no navegador sobre os eventos mais recentes
const PAGE = 100;
const DAY_MS = 86400_000;

/**
 * Detalhe técnico do evento em linguagem de quem lê: o nível concedido no
 * acesso, quantos clientes a consulta devolveu, por onde o agente entrou.
 * Negados já vêm em português (o motivo) e passam direto.
 */
function eventDetail(e: AuditEvent): { access?: 'read' | 'write'; tags: string[]; text: string } {
  const d = e.detail ?? '';
  if (e.result !== 'ok') return { tags: [], text: d || '—' };
  // resolve/my-clients que deram certo chegam agregados por hora: "n=<vezes> último: <detalhe>"
  const vezes = Number(d.match(/^n=(\d+)/)?.[1] ?? 1);
  const naHora = vezes > 1 ? [`${vezes}× na hora`] : [];
  if (e.action === 'resolve') {
    const access = /access=write/.test(d) ? 'write' : /access=read/.test(d) ? 'read' : undefined;
    // etiquetas curtas ao lado do nível: por onde entrou e o teto do token
    const tags: string[] = [...naHora];
    if (/via=oauth/.test(d)) tags.push('OAuth');
    if (/teto=leitura/.test(d)) tags.push('teto: leitura');
    const vpn = d.match(/vpn=(\S+)/)?.[1];
    return { access, tags, text: vpn ? `VPN ${vpn}` : '' };
  }
  if (e.action === 'my-clients') {
    const n = Number(d.match(/itens=(\d+)/)?.[1] ?? NaN);
    return { tags: naHora, text: Number.isFinite(n) ? `${n} ${n === 1 ? 'cliente liberado' : 'clientes liberados'}` : d };
  }
  if (e.action === 'activator-nodes') {
    const n = d.match(/nós=(\d+)/)?.[1];
    return { tags: [], text: n ? `${n} ${n === '1' ? 'nó' : 'nós'}` : d };
  }
  return { tags: [], text: d || '—' };
}

/** "1 chamada", "2 chamadas": número com separador pt-BR e a palavra certa. */
// quebra opcional antes de cada ponto: "alfredo<wbr>.admin<wbr>.com"
function breakAtDots(name: string) {
  return name.split('.').map((part, i) => (i === 0 ? part : [<wbr key={i} />, `.${part}`]));
}

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`;
}

function dayKey(at: string): string {
  const d = new Date(at);
  return isNaN(d.getTime()) ? at : `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** Rótulo do dia: Hoje, Ontem ou "23 de nov." (com ano se não for o atual). */
function dayLabel(at: string, now: number): string {
  const d = new Date(at);
  if (isNaN(d.getTime())) return at;
  const today = new Date(now);
  const yest = new Date(now - DAY_MS);
  if (dayKey(at) === dayKey(today.toISOString())) return 'Hoje';
  if (dayKey(at) === dayKey(yest.toISOString())) return 'Ontem';
  return d.toLocaleDateString('pt-BR', {
    day: 'numeric',
    month: 'short',
    ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}),
  });
}

function hourMin(at: string): string {
  const d = new Date(at);
  return isNaN(d.getTime()) ? at : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

/** Hora com segundos para chamadas da API (várias por minuto). */
function hourMinSec(at: string): string {
  const d = new Date(at);
  return isNaN(d.getTime()) ? at : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/** Token numa linha só: "ChatGPT · OAuth · só leitura". */
function tokenLine(e: AuditEvent): string | null {
  if (!e.token) return null;
  return [e.token.name, e.token.kind === 'oauth' ? 'OAuth' : 'token de agente', e.token.readOnly ? 'só leitura' : null]
    .filter(Boolean)
    .join(' · ');
}

function fmt(at: string): string {
  const d = new Date(at);
  return isNaN(d.getTime()) ? at : d.toLocaleString('pt-BR');
}

// status HTTP com os mesmos tons de selo do resto do portal
function StatusChip({ status }: { status: number }) {
  const cls = Math.floor(status / 100);
  const tone = cls === 2 ? 'ok' : cls === 4 ? 'warn' : cls >= 5 ? 'err' : undefined;
  return <Badge tone={tone}>{status}</Badge>;
}

export function Security({ chamadasApi }: { chamadasApi: boolean }) {
  const [tab, setTab] = useState<Tab>('audit');
  const [retention, setRetention] = useState<RetentionInfo | null>(null);
  const [clients, setClients] = useState<ClientPublic[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // dados por aba
  const [apiRows, setApiRows] = useState<ApiLogEntry[]>([]);
  const [tests, setTests] = useState<AllTests>({ history: [], snapshots: [] });
  const [events, setEvents] = useState<AuditEvent[]>([]);

  // filtros da aba API
  const [method, setMethod] = useState('');
  const [statusClass, setStatusClass] = useState('');
  const [q, setQ] = useState('');
  // a busca por rota espera a pessoa parar de digitar (~300 ms) antes de consultar
  const [qApplied, setQApplied] = useState('');
  const apiSeq = useRef(0);
  const apiFiltersMounted = useRef(false);
  const anyApiFilter = !!(method || statusClass || q);

  // filtros da aba de acessos (no navegador)
  const [fResult, setFResult] = useState('');
  const [fUser, setFUser] = useState('');
  const [fClient, setFClient] = useState('');
  const [fProd, setFProd] = useState(false);
  const [shown, setShown] = useState(PAGE);

  const [users, setUsers] = useState<UserPublic[]>([]);
  // "excluído" só quando a lista chegou e o id não está nela; lista que não
  // carregou (ou falhou) mostra "—" com o id no title
  const [clientsLoaded, setClientsLoaded] = useState(false);
  const [usersLoaded, setUsersLoaded] = useState(false);
  const clientName = useMemo(() => {
    const m = new Map(clients.map((c) => [c.id, `${c.name} · ${envLabel(c.environment)}`]));
    return (id: string | null) => (id ? m.get(id) ?? (clientsLoaded ? 'cliente excluído' : '—') : '—');
  }, [clients, clientsLoaded]);
  // quem fez: nome do usuário (o log guarda o id; o papel sozinho não identifica)
  const userName = useMemo(() => {
    const m = new Map(users.map((u) => [u.id, u.username]));
    return (id: string | null) => (id ? m.get(id) ?? (usersLoaded ? 'usuário excluído' : '—') : null);
  }, [users, usersLoaded]);
  // title do nome: o próprio nome, ou o id enquanto a lista não carregou
  const userTip = (id: string | null) => (id && !usersLoaded ? id : userName(id) ?? undefined);

  const clientById = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const filtered = useMemo(
    () =>
      events.filter((e) => {
        if (fResult && e.result !== fResult) return false;
        if (fUser && e.actorUserId !== fUser) return false;
        if (fClient && e.clientId !== fClient) return false;
        if (fProd) {
          const c = e.clientId ? clientById.get(e.clientId) : undefined;
          if (!c || !isProductionEnv(c.environment)) return false;
        }
        return true;
      }),
    [events, fResult, fUser, fClient, fProd, clientById],
  );
  const now = Date.now();
  const denied24 = events.filter((e) => e.result === 'denied' && now - Date.parse(e.at) < DAY_MS).length;
  const actors = useMemo(
    () => Array.from(new Set(events.map((e) => e.actorUserId).filter(Boolean))) as string[],
    [events],
  );
  const anyFilter = !!(fResult || fUser || fClient || fProd);
  function clearFilters() {
    setFResult('');
    setFUser('');
    setFClient('');
    setFProd(false);
    setShown(PAGE);
  }

  async function loadMeta() {
    try {
      const [r, cs, us] = await Promise.all([
        api.retentionInfo(),
        api.listClients(),
        api.listUsers().catch(() => null),
      ]);
      setRetention(r);
      setClients(cs);
      setClientsLoaded(true);
      if (us) {
        setUsers(us);
        setUsersLoaded(true);
      }
    } catch {
      /* não bloqueia as abas */
    }
  }

  async function loadTab(which: Tab = tab) {
    setLoading(true);
    setErr(null);
    try {
      if (which === 'api') {
        // só a resposta do pedido mais recente vale (filtros mudam enquanto carrega)
        const seq = ++apiSeq.current;
        const rows = await api.apiLog({
          limit: 300,
          method: method || undefined,
          statusClass: statusClass ? Number(statusClass) : undefined,
          q: q || undefined,
        });
        if (seq === apiSeq.current) setApiRows(rows);
      } else if (which === 'tests') {
        setTests(await api.allTests(300));
      } else {
        setEvents(await api.auditEvents(AUDIT_FETCH));
        setShown(PAGE);
      }
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível carregar os registros.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadMeta();
    void loadTab('audit');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setQApplied(q), 300);
    return () => clearTimeout(t);
  }, [q]);

  // filtros da aba API valem ao mudar, como na aba de acessos
  useEffect(() => {
    if (!apiFiltersMounted.current) {
      apiFiltersMounted.current = true;
      return;
    }
    if (tab === 'api') void loadTab('api');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [method, statusClass, qApplied]);

  function clearApiFilters() {
    setMethod('');
    setStatusClass('');
    setQ('');
    setQApplied('');
  }

  function switchTab(t: Tab) {
    setTab(t);
    void loadTab(t);
  }

  const page = filtered.slice(0, shown);
  // a coluna Ação só aparece quando a página mistura ações diferentes
  const mixedActions = new Set(page.map((e) => e.action)).size > 1;

  function resultEl(e: AuditEvent) {
    return <Status tone={RESULT_TONE[e.result] ?? 'err'}>{RESULT_LABEL[e.result] ?? e.result}</Status>;
  }
  function clientEl(e: AuditEvent) {
    if (!e.clientId) return <span {...stylex.props(s.muted)}>—</span>;
    const c = clientById.get(e.clientId);
    return c ? (
      <span {...stylex.props(s.clientCell)}>
        {c.name} <EnvBadge environment={c.environment} />
      </span>
    ) : (
      <span {...stylex.props(s.muted)} title={clientsLoaded ? undefined : e.clientId}>
        {clientName(e.clientId)}
      </span>
    );
  }
  // nome do token + etiquetas curtas (nível, OAuth, teto) + motivo/detalhe;
  // o texto bruto do evento fica no title
  function tokenEl(e: AuditEvent) {
    const det = eventDetail(e);
    const line = tokenLine(e);
    const name = line ? (
      <span {...stylex.props(s.tokenTrunc)} title={line}>{e.token?.name}</span>
    ) : e.tokenId ? (
      <span {...stylex.props(s.muted)} title={e.tokenId}>token removido</span>
    ) : null;
    const hasTags = !!det.access || det.tags.length > 0;
    if (!name && !hasTags && !det.text) return <span {...stylex.props(s.muted)}>—</span>;
    return (
      <span {...stylex.props(s.tokenCell)} title={e.detail || undefined}>
        {name}
        {hasTags && (
          <span {...stylex.props(s.tagRow)}>
            {det.access && <AccessBadge access={det.access} />}
            {det.tags.map((t) => (
              <Badge key={t}>{t}</Badge>
            ))}
          </span>
        )}
        {det.text && <span {...stylex.props(s.detailText)}>{det.text}</span>}
      </span>
    );
  }


  return (
    <div>
      <PageHeader
        title="Segurança"
        lede={
          retention ? (
            <>
              {chamadasApi ? 'Chamadas e testes guardados' : 'Testes guardados'} por {plural(retention.days, 'dia', 'dias')}
              {retention.auditDays ? <>, eventos por {plural(retention.auditDays, 'dia', 'dias')}</> : null}:{' '}
              {retention.counts.apiLog !== undefined && <>{plural(retention.counts.apiLog, 'chamada', 'chamadas')}, </>}
              {plural(retention.counts.audit, 'evento', 'eventos')} e{' '}
              {plural(retention.counts.tests, 'teste', 'testes')}.
            </>
          ) : undefined
        }
      />

      <div {...stylex.props(s.tabsRow)}>
        <div {...stylex.props(s.tabsScroll)}>
          <div {...stylex.props(s.tabsInner)}>
            <Tabs<Tab>
              label="Registros de segurança"
              value={tab}
              onChange={switchTab}
              items={[
                { id: 'audit', label: 'Acessos dos agentes' },
                { id: 'tests', label: 'Testes de conexão' },
                ...(chamadasApi ? [{ id: 'api' as Tab, label: 'Chamadas da API' }] : []),
              ]}
            />
          </div>
        </div>
        <Button
          variant="ghost"
          xstyle={s.refresh}
          disabled={loading}
          aria-busy={loading}
          onClick={() => { void loadMeta(); void loadTab(); }}
        >
          Atualizar
        </Button>
      </div>
      <p {...stylex.props(s.scope)}>{SCOPE[tab]}</p>

      {err && <Alert kind="err">{err}</Alert>}

      {tab === 'api' && (
        <Card>
          <div {...stylex.props(s.filters)}>
            <label {...stylex.props(s.filterField)}>
              <span {...stylex.props(ui.label)}>Método</span>
              <select {...stylex.props(ui.input, s.filter)} aria-label="Método HTTP" value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="">Todos</option>
                {['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </label>
            <label {...stylex.props(s.filterField)}>
              <span {...stylex.props(ui.label)}>Status</span>
              <select {...stylex.props(ui.input, s.filter)} aria-label="Faixa de status" value={statusClass} onChange={(e) => setStatusClass(e.target.value)}>
                <option value="">Todas</option>
                <option value="2">2xx (ok)</option>
                <option value="3">3xx (redir)</option>
                <option value="4">4xx (cliente)</option>
                <option value="5">5xx (servidor)</option>
              </select>
            </label>
            <input
              {...stylex.props(ui.input, s.filter, s.filterText)}
              placeholder="Buscar rota (ex.: /oauth)"
              aria-label="Buscar rota"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            {anyApiFilter && (
              <button type="button" {...stylex.props(ui.textAction, s.actPlain)} onClick={clearApiFilters}>
                Limpar filtros
              </button>
            )}
          </div>
          {apiRows.length > 0 && (
          <Scroll xstyle={ui.tableBleed}>
            <table {...stylex.props(ui.table)}>
              <thead>
                <tr>
                  <th {...stylex.props(ui.th)}>Hora</th>
                  <th {...stylex.props(ui.th)}>Método</th>
                  <th {...stylex.props(ui.th)}>Rota</th>
                  <th {...stylex.props(ui.th)}>Resposta</th>
                  <th {...stylex.props(ui.th)}>Duração</th>
                  <th {...stylex.props(ui.th)}>Usuário</th>
                  <th {...stylex.props(ui.th)}>IP</th>
                </tr>
              </thead>
              <tbody>
                {apiRows.map((r, i) => {
                  const newDay = i === 0 || dayKey(apiRows[i - 1].at) !== dayKey(r.at);
                  const who = r.userId ? userName(r.userId) : null;
                  return (
                    <Fragment key={r.id}>
                      {newDay && (
                        <tr>
                          <th colSpan={7} scope="colgroup" {...stylex.props(s.dayRow)}>
                            {dayLabel(r.at, now)}
                          </th>
                        </tr>
                      )}
                      <tr>
                        <td {...stylex.props(ui.td, s.cell, s.num)} title={fmt(r.at)}>{hourMinSec(r.at)}</td>
                        <td {...stylex.props(ui.td, s.cell, s.mono)}>{r.method}</td>
                        <td {...stylex.props(ui.td, s.cell)} title={r.path}><div {...stylex.props(s.path)}>{r.path}</div></td>
                        <td {...stylex.props(ui.td, s.cell)}><StatusChip status={r.status} /></td>
                        <td {...stylex.props(ui.td, s.cell, s.mono)}>{r.durationMs}ms</td>
                        <td {...stylex.props(ui.td, s.cell)}>
                          {who ? (
                            <span
                              {...stylex.props(s.whoTrunc)}
                              title={r.role ? `${userTip(r.userId)} · ${roleLabel(r.role)}` : userTip(r.userId)}
                            >
                              {breakAtDots(who)}
                            </span>
                          ) : (
                            <span {...stylex.props(s.muted)}>anônimo</span>
                          )}
                        </td>
                        <td {...stylex.props(ui.td, s.cell, s.mono)} title={r.ip ?? undefined}>
                          <span {...stylex.props(s.ip)}>{r.ip ?? '—'}</span>
                        </td>
                      </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </Scroll>
          )}
          {loading && <EmptyState role="status">Carregando chamadas…</EmptyState>}
          {!loading && apiRows.length === 0 && (
            <EmptyState>
              {method || statusClass || q
                ? 'Nenhuma chamada com estes filtros. Use Limpar filtros acima para ver todas.'
                : 'Nenhuma chamada registrada ainda.'}
            </EmptyState>
          )}
          {apiRows.length > 0 && (
            <div {...stylex.props(s.count)}>{plural(apiRows.length, 'linha', 'linhas')} (máx. 300)</div>
          )}
        </Card>
      )}

      {tab === 'tests' && (
        <Card>
          {tests.history.length > 0 && (
          <Scroll xstyle={ui.tableBleed}>
            <table {...stylex.props(ui.table)}>
              <thead>
                <tr>
                  <th {...stylex.props(ui.th)}>Hora</th>
                  <th {...stylex.props(ui.th)}>Cliente</th>
                  <th {...stylex.props(ui.th)}>Tipo</th>
                  <th {...stylex.props(ui.th)}>Resultado</th>
                  <th {...stylex.props(ui.th)}>Duração</th>
                  <th {...stylex.props(ui.th)}>Ferramentas (ok/falha/puladas)</th>
                </tr>
              </thead>
              <tbody>
                {tests.history.map((t: ClientTestRecord) => (
                  <tr key={t.id}>
                    <td {...stylex.props(ui.td, s.cell, s.mono)}>{fmt(t.at)}</td>
                    <td {...stylex.props(ui.td, s.cell)}>
                      {clientById.get(t.clientId) ? (
                        <span {...stylex.props(s.clientCell)}>
                          {clientById.get(t.clientId)!.name}{' '}
                          <EnvBadge environment={clientById.get(t.clientId)!.environment} />
                        </span>
                      ) : (
                        <span title={clientsLoaded ? undefined : t.clientId}>{clientName(t.clientId)}</span>
                      )}
                    </td>
                    <td {...stylex.props(ui.td, s.cell, s.mono)}>{t.apiType}</td>
                    <td {...stylex.props(ui.td, s.cell)}>
                      <Badge tone={t.ok ? 'ok' : 'err'}>{t.ok ? 'ok' : 'falhou'}</Badge>
                    </td>
                    <td {...stylex.props(ui.td, s.cell, s.mono)}>{t.durationMs}ms</td>
                    <td {...stylex.props(ui.td, s.cell, s.mono)}>
                      {t.result?.summary
                        ? `${t.result.summary.ok}/${t.result.summary.fail}/${t.result.summary.skip}`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
          )}
          {loading && <EmptyState role="status">Carregando testes…</EmptyState>}
          {!loading && tests.history.length === 0 && (
            <EmptyState>
              Nenhum teste ainda. Abra{' '}
              <a href="#/clientes" {...stylex.props(ui.link)}>
                Clientes
              </a>{' '}
              e use Testar conexão em um cliente.
            </EmptyState>
          )}
          {tests.history.length > 0 && (
            <div {...stylex.props(s.count)}>{plural(tests.history.length, 'teste', 'testes')} (máx. 300)</div>
          )}
        </Card>
      )}

      {tab === 'audit' && denied24 > 0 && (
        <div {...stylex.props(s.deniedAlert)}>
          <Alert kind="warn" live={false}>
            <span {...stylex.props(s.deniedAlertRow)}>
              {denied24 === 1
                ? '1 acesso negado nas últimas 24 h.'
                : `${denied24.toLocaleString('pt-BR')} acessos negados nas últimas 24 h.`}
              {fResult !== 'denied' && (
                <button
                  type="button"
                  {...stylex.props(ui.textAction, s.actLink)}
                  aria-label="Ver só os acessos negados"
                  onClick={() => {
                    setFResult('denied');
                    setShown(PAGE);
                  }}
                >
                  Ver só os negados
                </button>
              )}
            </span>
          </Alert>
        </div>
      )}

      {tab === 'audit' && (
        <Card>
          <div {...stylex.props(s.filters)}>
            <label {...stylex.props(s.filterField)}>
              <span {...stylex.props(ui.label)}>Resultado</span>
              <select
                {...stylex.props(ui.input, s.filter)}
                aria-label="Resultado"
                value={fResult}
                onChange={(e) => {
                  setFResult(e.target.value);
                  setShown(PAGE);
                }}
              >
                <option value="">Todos</option>
                <option value="ok">Liberado</option>
                <option value="denied">Negado</option>
                <option value="error">Erro</option>
              </select>
            </label>
            <label {...stylex.props(s.filterField)}>
              <span {...stylex.props(ui.label)}>Pessoa</span>
              <select
                {...stylex.props(ui.input, s.filter)}
                aria-label="Pessoa"
                value={fUser}
                onChange={(e) => {
                  setFUser(e.target.value);
                  setShown(PAGE);
                }}
              >
                <option value="">Todas</option>
                {actors.map((id) => (
                  <option key={id} value={id}>
                    {usersLoaded ? userName(id) : id}
                  </option>
                ))}
              </select>
            </label>
            <label {...stylex.props(s.filterField)}>
              <span {...stylex.props(ui.label)}>Cliente</span>
              <select
                {...stylex.props(ui.input, s.filter)}
                aria-label="Cliente"
                value={fClient}
                onChange={(e) => {
                  setFClient(e.target.value);
                  setShown(PAGE);
                }}
              >
                <option value="">Todos</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {envLabel(c.environment)}
                  </option>
                ))}
              </select>
            </label>
            <label {...stylex.props(s.check)}>
              <input
                type="checkbox"
                checked={fProd}
                onChange={(e) => {
                  setFProd(e.target.checked);
                  setShown(PAGE);
                }}
              />
              Só produção
            </label>
            {anyFilter && (
              <button type="button" {...stylex.props(ui.textAction, s.actPlain)} onClick={clearFilters}>
                Limpar filtros
              </button>
            )}
          </div>

          <div {...stylex.props(s.wide, ui.tableBleed)}>
            {filtered.length > 0 && (
            <Scroll>
              <table {...stylex.props(ui.table)}>
                <thead>
                  <tr>
                    <th {...stylex.props(ui.th)}>Hora</th>
                    <th {...stylex.props(ui.th)}>Quem</th>
                    {mixedActions && <th {...stylex.props(ui.th)}>Ação</th>}
                    <th {...stylex.props(ui.th)}>Resultado</th>
                    <th {...stylex.props(ui.th)}>Cliente</th>
                    <th {...stylex.props(ui.th)}>Token e acesso</th>
                  </tr>
                </thead>
                <tbody>
                  {page.map((e, i) => {
                    const newDay = i === 0 || dayKey(page[i - 1].at) !== dayKey(e.at);
                    return (
                      <Fragment key={e.id}>
                        {newDay && (
                          <tr>
                            <th colSpan={mixedActions ? 6 : 5} scope="colgroup" {...stylex.props(s.dayRow)}>
                              {dayLabel(e.at, now)}
                            </th>
                          </tr>
                        )}
                        <tr>
                          <td {...stylex.props(ui.td, s.cell, s.num, e.result === 'denied' && s.deniedTime)} title={fmt(e.at)}>
                            {hourMin(e.at)}
                          </td>
                          <td {...stylex.props(ui.td, s.cell)}>
                            {userName(e.actorUserId) ? (
                              <span {...stylex.props(s.whoTrunc)} title={userTip(e.actorUserId)}>
                                {breakAtDots(userName(e.actorUserId) ?? '')}
                              </span>
                            ) : (
                              <span {...stylex.props(s.muted)}>—</span>
                            )}
                          </td>
                          {mixedActions && (
                            <td {...stylex.props(ui.td, s.cell, s.actionCell)} title={e.action}>
                              {ACTION_LABEL[e.action] ?? e.action}
                            </td>
                          )}
                          <td {...stylex.props(ui.td, s.cell)}>{resultEl(e)}</td>
                          <td {...stylex.props(ui.td, s.cell)}>{clientEl(e)}</td>
                          <td {...stylex.props(ui.td, s.cell)}>{tokenEl(e)}</td>
                        </tr>
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </Scroll>
            )}
          </div>

          <ul {...stylex.props(s.narrow)} aria-label="Acessos dos agentes">
            {page.map((e, i) => {
              const newDay = i === 0 || dayKey(page[i - 1].at) !== dayKey(e.at);
              const det = eventDetail(e);
              // linha 2: token (ou ação, quando a página mistura ações)
              const line2 = [
                mixedActions ? ACTION_LABEL[e.action] ?? e.action : null,
                e.token?.name ?? (e.tokenId ? 'token removido' : null),
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <Fragment key={e.id}>
                  {newDay && <li {...stylex.props(s.dayItem)}>{dayLabel(e.at, now)}</li>}
                  <li {...stylex.props(s.item)}>
                    <span {...stylex.props(s.itemLine)}>
                      <span {...stylex.props(s.num, e.result === 'denied' && s.deniedTime)} title={fmt(e.at)}>{hourMin(e.at)}</span>
                      {resultEl(e)}
                      <span {...stylex.props(s.itemSep)} aria-hidden="true">·</span>
                      <span {...stylex.props(s.itemTrunc)} title={userTip(e.actorUserId)}>
                        {userName(e.actorUserId) ?? 'Sem usuário'}
                      </span>
                      {det.access && <span {...stylex.props(s.itemEnd)}><AccessBadge access={det.access} /></span>}
                    </span>
                    <span {...stylex.props(s.itemLine, s.itemMeta)} title={e.detail || undefined}>
                      {e.clientId ? clientEl(e) : null}
                      {e.clientId && line2 && <span {...stylex.props(s.itemSep)} aria-hidden="true">·</span>}
                      {line2 && <span {...stylex.props(s.itemTrunc)}>{line2}</span>}
                      {!e.clientId && !line2 && '—'}
                    </span>
                    {e.result !== 'ok' && det.text && det.text !== '—' && (
                      <span {...stylex.props(s.itemMeta)}>{det.text}</span>
                    )}
                  </li>
                </Fragment>
              );
            })}
          </ul>

          {loading && <EmptyState role="status">Carregando eventos…</EmptyState>}
          {!loading && filtered.length === 0 && (
            <EmptyState>
              {anyFilter
                ? 'Nenhum acesso com estes filtros.'
                : 'Nenhum acesso registrado ainda. Eles aparecem aqui quando um agente pede acesso pelo MCP.'}
            </EmptyState>
          )}
          {!loading && filtered.length > shown && (
            <div {...stylex.props(s.more)}>
              <Button onClick={() => setShown((n) => n + PAGE)}>Mostrar mais {Math.min(PAGE, filtered.length - shown)}</Button>
            </div>
          )}
          {events.length > 0 && (
            <div {...stylex.props(s.count)}>
              {Math.min(shown, filtered.length).toLocaleString('pt-BR')} de{' '}
              {plural(filtered.length, 'evento', 'eventos')}
              {anyFilter ? ` (filtrados de ${events.length.toLocaleString('pt-BR')})` : ''}
              {events.length >= AUDIT_FETCH ? ` · mostrando os ${AUDIT_FETCH.toLocaleString('pt-BR')} mais recentes` : ''}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
