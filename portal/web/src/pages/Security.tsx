import { useEffect, useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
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
  EnvBadge,
  AccessBadge,
  relTime,
  roleLabel,
  ui,
} from '../ui';
import { envLabel, isProductionEnv } from '../env';
import { ApiError } from '../api';

type Tab = 'api' | 'tests' | 'audit';

const s = stylex.create({
  head: {
    display: 'flex',
    alignItems: 'baseline',
    gap: space.md,
    flexWrap: 'wrap',
    marginBottom: space.md,
  },
  retention: { fontSize: 13, color: colors.textMuted },
  spacer: { flex: 1 },
  tabsRow: { marginBottom: space.sm },
  scope: { margin: `0 0 ${space.md}`, fontSize: 13, color: colors.textMuted, maxWidth: 760, lineHeight: 1.5 },
  filters: { display: 'flex', gap: space.sm, flexWrap: 'wrap', marginBottom: space.md },
  // filtros usam o mesmo campo do resto do portal (ui.input), só sem largura total
  filter: { width: 'auto', minWidth: 160, maxWidth: '100%' },
  check: { display: 'inline-flex', alignItems: 'center', gap: space.xs, fontSize: 14 },
  sumBtn: {
    appearance: 'none',
    display: 'inline-flex',
    alignItems: 'center',
    gap: space.sm,
    padding: `${space.sm} ${space.md}`,
    borderRadius: 8,
    border: `1px solid ${colors.warn}`,
    backgroundColor: colors.warnBg,
    color: colors.warn,
    fontSize: 14,
    fontWeight: 600,
    cursor: 'pointer',
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
  },
  sumOk: { fontSize: 14, color: colors.textMuted },
  summary: { display: 'flex', gap: space.sm, alignItems: 'center', flexWrap: 'wrap', marginBottom: space.md },
  tokenCell: { display: 'flex', flexDirection: 'column', gap: 2, whiteSpace: 'normal', minWidth: 160 },
  clientCell: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' },
  more: { marginTop: space.sm },
  cell: { whiteSpace: 'nowrap', verticalAlign: 'top' },
  mono: { fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 12.5 },
  path: {
    fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
    fontSize: 12.5,
    maxWidth: 360,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  muted: { color: colors.textMuted },
  empty: { padding: space.lg, textAlign: 'center', color: colors.textMuted },
  count: { fontSize: 12, color: colors.textMuted, marginTop: space.sm },
});

// Ações registradas pelo portal (internal.service): só acessos, não escritas no ERP.
const ACTION_LABEL: Record<string, string> = {
  resolve: 'Acesso do agente a um cliente',
  'my-clients': 'Agente consultou os clientes liberados',
  'activator-nodes': 'Ativador registrou os nós do ERP',
};
const RESULT_LABEL: Record<string, string> = { ok: 'liberado', denied: 'negado', error: 'erro' };

const AUDIT_FETCH = 2000; // o filtro roda no navegador sobre os eventos mais recentes
const PAGE = 100;
const DAY_MS = 86400_000;

/**
 * Detalhe técnico do evento em linguagem de quem lê: o nível concedido no
 * acesso, quantos clientes a consulta devolveu, por onde o agente entrou.
 * Negados já vêm em português (o motivo) e passam direto.
 */
function eventDetail(e: AuditEvent): { access?: 'read' | 'write'; text: string } {
  const d = e.detail ?? '';
  if (e.result !== 'ok') return { text: d || '—' };
  if (e.action === 'resolve') {
    const access = /access=write/.test(d) ? 'write' : /access=read/.test(d) ? 'read' : undefined;
    const parts: string[] = [];
    if (/teto=leitura/.test(d)) parts.push('token só de leitura');
    if (/via=oauth/.test(d)) parts.push('via OAuth');
    const vpn = d.match(/vpn=(\S+)/)?.[1];
    if (vpn) parts.push(`VPN ${vpn}`);
    return { access, text: parts.join(' · ') };
  }
  if (e.action === 'my-clients') {
    const n = Number(d.match(/itens=(\d+)/)?.[1] ?? NaN);
    return { text: Number.isFinite(n) ? `${n} ${n === 1 ? 'cliente liberado' : 'clientes liberados'}` : d };
  }
  if (e.action === 'activator-nodes') {
    const n = d.match(/nós=(\d+)/)?.[1];
    return { text: n ? `${n} ${n === '1' ? 'nó' : 'nós'}` : d };
  }
  return { text: d || '—' };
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

export function Security() {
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

  // filtros da aba de acessos (no navegador)
  const [fResult, setFResult] = useState('');
  const [fUser, setFUser] = useState('');
  const [fClient, setFClient] = useState('');
  const [fProd, setFProd] = useState(false);
  const [shown, setShown] = useState(PAGE);

  const [users, setUsers] = useState<UserPublic[]>([]);
  const clientName = useMemo(() => {
    const m = new Map(clients.map((c) => [c.id, `${c.name} · ${envLabel(c.environment)}`]));
    return (id: string | null) => (id ? m.get(id) ?? 'cliente excluído' : '—');
  }, [clients]);
  // quem fez: nome do usuário (o log guarda o id; o papel sozinho não identifica)
  const userName = useMemo(() => {
    const m = new Map(users.map((u) => [u.id, u.username]));
    return (id: string | null) => (id ? m.get(id) ?? 'usuário excluído' : null);
  }, [users]);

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
        api.listUsers().catch(() => [] as UserPublic[]),
      ]);
      setRetention(r);
      setClients(cs);
      setUsers(us);
    } catch {
      /* não bloqueia as abas */
    }
  }

  async function loadTab(which: Tab = tab) {
    setLoading(true);
    setErr(null);
    try {
      if (which === 'api') {
        setApiRows(
          await api.apiLog({
            limit: 300,
            method: method || undefined,
            statusClass: statusClass ? Number(statusClass) : undefined,
            q: q || undefined,
          }),
        );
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

  function switchTab(t: Tab) {
    setTab(t);
    void loadTab(t);
  }

  return (
    <div>
      <div {...stylex.props(s.head)}>
        <h1 {...stylex.props(ui.h1)}>Segurança</h1>
        {retention && (
          <span {...stylex.props(s.retention)}>
            Retenção {retention.days} dias · {retention.counts.apiLog} chamadas ·{' '}
            {retention.counts.audit} eventos · {retention.counts.tests} testes
          </span>
        )}
        <span {...stylex.props(s.spacer)} />
        <Button variant="ghost" onClick={() => { void loadMeta(); void loadTab(); }}>
          Atualizar
        </Button>
      </div>

      <div {...stylex.props(s.tabsRow)}>
        <Tabs<Tab>
          label="Registros de segurança"
          value={tab}
          onChange={switchTab}
          items={[
            { id: 'audit', label: 'Acessos dos agentes' },
            { id: 'tests', label: 'Testes de conexão' },
            { id: 'api', label: 'Chamadas da API' },
          ]}
        />
      </div>
      <p {...stylex.props(s.scope)}>
        Aqui ficam os acessos ao portal e ao MCP: quem, quando e a qual cliente. As gravações
        feitas no ERP não passam por esta tela; confirme no próprio ERP ou na resposta do agente
        (gravadoNoBanco, dryRun).
      </p>

      {err && <Alert kind="err">{err}</Alert>}

      {tab === 'api' && (
        <Card>
          <div {...stylex.props(s.filters)}>
            <select {...stylex.props(ui.input, s.filter)} aria-label="Método HTTP" value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="">Método (todos)</option>
              {['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
            <select {...stylex.props(ui.input, s.filter)} aria-label="Faixa de status" value={statusClass} onChange={(e) => setStatusClass(e.target.value)}>
              <option value="">Status (todos)</option>
              <option value="2">2xx (ok)</option>
              <option value="3">3xx (redir)</option>
              <option value="4">4xx (cliente)</option>
              <option value="5">5xx (servidor)</option>
            </select>
            <input
              {...stylex.props(ui.input, s.filter)}
              placeholder="Buscar rota (ex. /oauth)"
              aria-label="Buscar rota"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadTab('api')}
            />
            <Button onClick={() => loadTab('api')}>Filtrar</Button>
          </div>
          <Scroll>
            <table {...stylex.props(ui.table)}>
              <thead>
                <tr>
                  <th {...stylex.props(ui.th)}>Hora</th>
                  <th {...stylex.props(ui.th)}>Método</th>
                  <th {...stylex.props(ui.th)}>Rota</th>
                  <th {...stylex.props(ui.th)}>Status</th>
                  <th {...stylex.props(ui.th)}>Duração</th>
                  <th {...stylex.props(ui.th)}>Usuário</th>
                  <th {...stylex.props(ui.th)}>IP</th>
                </tr>
              </thead>
              <tbody>
                {apiRows.map((r) => (
                  <tr key={r.id}>
                    <td {...stylex.props(ui.td, s.cell, s.mono)}>{fmt(r.at)}</td>
                    <td {...stylex.props(ui.td, s.cell, s.mono)}>{r.method}</td>
                    <td {...stylex.props(ui.td, s.cell)} title={r.path}><div {...stylex.props(s.path)}>{r.path}</div></td>
                    <td {...stylex.props(ui.td, s.cell)}><StatusChip status={r.status} /></td>
                    <td {...stylex.props(ui.td, s.cell, s.mono)}>{r.durationMs}ms</td>
                    <td {...stylex.props(ui.td, s.cell)}>
                      {r.userId ? (
                        <>
                          {userName(r.userId)}
                          {r.role && <span {...stylex.props(s.muted)}> · {roleLabel(r.role)}</span>}
                        </>
                      ) : (
                        <span {...stylex.props(s.muted)}>anônimo</span>
                      )}
                    </td>
                    <td {...stylex.props(ui.td, s.cell, s.mono)}>{r.ip ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
          {loading && <div {...stylex.props(s.empty)} role="status">Carregando chamadas…</div>}
          {!loading && apiRows.length === 0 && <div {...stylex.props(s.empty)}>Sem chamadas registradas.</div>}
          <div {...stylex.props(s.count)}>{apiRows.length} linhas (máx. 300)</div>
        </Card>
      )}

      {tab === 'tests' && (
        <Card>
          <Scroll>
            <table {...stylex.props(ui.table)}>
              <thead>
                <tr>
                  <th {...stylex.props(ui.th)}>Hora</th>
                  <th {...stylex.props(ui.th)}>Cliente</th>
                  <th {...stylex.props(ui.th)}>Tipo</th>
                  <th {...stylex.props(ui.th)}>Resultado</th>
                  <th {...stylex.props(ui.th)}>Duração</th>
                  <th {...stylex.props(ui.th)}>Ferramentas (ok/falha/skip)</th>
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
                        clientName(t.clientId)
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
          {loading && <div {...stylex.props(s.empty)} role="status">Carregando testes…</div>}
          {!loading && tests.history.length === 0 && <div {...stylex.props(s.empty)}>Nenhum teste registrado.</div>}
          <div {...stylex.props(s.count)}>{tests.history.length} testes (máx. 300)</div>
        </Card>
      )}

      {tab === 'audit' && (
        <Card>
          <div {...stylex.props(s.summary)}>
            {denied24 > 0 ? (
              <button
                type="button"
                {...stylex.props(s.sumBtn)}
                onClick={() => {
                  setFResult('denied');
                  setShown(PAGE);
                }}
              >
                {denied24} {denied24 === 1 ? 'acesso negado' : 'acessos negados'} nas últimas 24 h · ver
              </button>
            ) : (
              <span {...stylex.props(s.sumOk)}>Nenhum acesso negado nas últimas 24 h.</span>
            )}
          </div>
          <div {...stylex.props(s.filters)}>
            <select
              {...stylex.props(ui.input, s.filter)}
              aria-label="Resultado"
              value={fResult}
              onChange={(e) => {
                setFResult(e.target.value);
                setShown(PAGE);
              }}
            >
              <option value="">Resultado (todos)</option>
              <option value="ok">Liberado</option>
              <option value="denied">Negado</option>
              <option value="error">Erro</option>
            </select>
            <select
              {...stylex.props(ui.input, s.filter)}
              aria-label="Pessoa"
              value={fUser}
              onChange={(e) => {
                setFUser(e.target.value);
                setShown(PAGE);
              }}
            >
              <option value="">Pessoa (todas)</option>
              {actors.map((id) => (
                <option key={id} value={id}>
                  {userName(id)}
                </option>
              ))}
            </select>
            <select
              {...stylex.props(ui.input, s.filter)}
              aria-label="Cliente"
              value={fClient}
              onChange={(e) => {
                setFClient(e.target.value);
                setShown(PAGE);
              }}
            >
              <option value="">Cliente (todos)</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {envLabel(c.environment)}
                </option>
              ))}
            </select>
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
              <Button variant="ghost" onClick={clearFilters}>
                Limpar filtros
              </Button>
            )}
          </div>
          <Scroll>
            <table {...stylex.props(ui.table)}>
              <thead>
                <tr>
                  <th {...stylex.props(ui.th)}>Quando</th>
                  <th {...stylex.props(ui.th)}>Quem</th>
                  <th {...stylex.props(ui.th)}>Ação</th>
                  <th {...stylex.props(ui.th)}>Resultado</th>
                  <th {...stylex.props(ui.th)}>Cliente</th>
                  <th {...stylex.props(ui.th)}>Token</th>
                  <th {...stylex.props(ui.th)}>Detalhe</th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, shown).map((e) => {
                  const c = e.clientId ? clientById.get(e.clientId) : undefined;
                  const det = eventDetail(e);
                  return (
                    <tr key={e.id}>
                      <td {...stylex.props(ui.td, s.cell)} title={fmt(e.at)}>
                        {relTime(e.at, now)}
                      </td>
                      <td {...stylex.props(ui.td, s.cell)}>
                        {userName(e.actorUserId) ?? <span {...stylex.props(s.muted)}>—</span>}
                      </td>
                      <td {...stylex.props(ui.td, s.cell)} title={e.action}>
                        {ACTION_LABEL[e.action] ?? e.action}
                      </td>
                      <td {...stylex.props(ui.td, s.cell)}>
                        <Badge tone={e.result === 'ok' ? 'ok' : e.result === 'denied' ? 'warn' : 'err'}>
                          {RESULT_LABEL[e.result] ?? e.result}
                        </Badge>
                      </td>
                      <td {...stylex.props(ui.td, s.cell)}>
                        {e.clientId ? (
                          c ? (
                            <span {...stylex.props(s.clientCell)}>
                              {c.name} <EnvBadge environment={c.environment} />
                            </span>
                          ) : (
                            <span {...stylex.props(s.muted)}>cliente excluído</span>
                          )
                        ) : (
                          <span {...stylex.props(s.muted)}>—</span>
                        )}
                      </td>
                      <td {...stylex.props(ui.td)}>
                        {e.token ? (
                          <span {...stylex.props(s.tokenCell)} title={e.tokenId ?? undefined}>
                            <span>{e.token.name}</span>
                            <span {...stylex.props(s.muted)}>
                              {e.token.kind === 'oauth' ? 'conector OAuth' : 'token de agente'}
                              {e.token.readOnly ? ' · só leitura' : ''}
                            </span>
                          </span>
                        ) : e.tokenId ? (
                          <span {...stylex.props(s.muted)} title={e.tokenId}>
                            token removido
                          </span>
                        ) : (
                          <span {...stylex.props(s.muted)}>—</span>
                        )}
                      </td>
                      <td {...stylex.props(ui.td, s.cell)}>
                        <span {...stylex.props(s.clientCell)}>
                          {det.access && <AccessBadge access={det.access} />}
                          {det.text && <span {...stylex.props(s.muted)}>{det.text}</span>}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Scroll>
          {loading && <div {...stylex.props(s.empty)} role="status">Carregando eventos…</div>}
          {!loading && filtered.length === 0 && (
            <div {...stylex.props(s.empty)}>
              {anyFilter ? 'Nenhum evento com estes filtros.' : 'Sem eventos de auditoria.'}
            </div>
          )}
          {!loading && filtered.length > shown && (
            <div {...stylex.props(s.more)}>
              <Button onClick={() => setShown((n) => n + PAGE)}>Mostrar mais {Math.min(PAGE, filtered.length - shown)}</Button>
            </div>
          )}
          <div {...stylex.props(s.count)}>
            {Math.min(shown, filtered.length)} de {filtered.length}
            {anyFilter ? ` (filtrados de ${events.length})` : ''} eventos
            {events.length >= AUDIT_FETCH ? ` · mostrando os ${AUDIT_FETCH} mais recentes` : ''}
          </div>
        </Card>
      )}
    </div>
  );
}
