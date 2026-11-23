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
import { Button, Card, Scroll, ui } from '../ui';
import { envLabel } from '../env';

type Tab = 'api' | 'tests' | 'audit';

const s = stylex.create({
  head: {
    display: 'flex',
    alignItems: 'baseline',
    gap: space.md,
    flexWrap: 'wrap',
    marginBottom: space.md,
  },
  title: { fontSize: 20, fontWeight: 800 },
  retention: { fontSize: 13, color: colors.textMuted },
  spacer: { flex: 1 },
  tabs: { display: 'flex', gap: space.xs, marginBottom: space.md, flexWrap: 'wrap' },
  tab: {
    border: `1px solid ${colors.borderStrong}`,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
    background: 'transparent',
    padding: `${space.xs} ${space.md}`,
    borderRadius: 999,
    cursor: 'pointer',
    fontSize: 13,
    fontWeight: 700,
    color: colors.textMuted,
  },
  tabOn: { backgroundColor: colors.primary, color: colors.primaryText, borderColor: colors.primary },
  filters: { display: 'flex', gap: space.sm, flexWrap: 'wrap', marginBottom: space.md },
  sel: {
    padding: `6px 10px`,
    borderRadius: 8,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    color: colors.text,
    fontSize: 13,
  },
  input: {
    padding: `6px 10px`,
    borderRadius: 8,
    border: `1px solid ${colors.borderStrong}`,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
    backgroundColor: colors.surface,
    color: colors.text,
    fontSize: 13,
    minWidth: 180,
  },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
  th: {
    textAlign: 'left',
    padding: `8px 10px`,
    borderBottom: `1px solid ${colors.border}`,
    color: colors.textMuted,
    fontWeight: 700,
    whiteSpace: 'nowrap',
  },
  td: {
    padding: `7px 10px`,
    borderBottom: `1px solid ${colors.border}`,
    verticalAlign: 'top',
    whiteSpace: 'nowrap',
  },
  mono: { fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 12.5 },
  path: {
    fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
    fontSize: 12.5,
    maxWidth: 360,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  chip: {
    display: 'inline-block',
    padding: `1px 8px`,
    borderRadius: 999,
    fontSize: 12,
    fontWeight: 800,
  },
  c2: { backgroundColor: colors.successBg, color: colors.success },
  c3: { backgroundColor: colors.surfaceAlt, color: colors.textMuted },
  c4: { backgroundColor: colors.warnBg, color: colors.warn },
  c5: { backgroundColor: colors.dangerBg, color: colors.danger },
  muted: { color: colors.textMuted },
  empty: { padding: space.lg, textAlign: 'center', color: colors.textMuted },
  count: { fontSize: 12, color: colors.textMuted, marginTop: space.sm },
});

function fmt(at: string): string {
  const d = new Date(at);
  return isNaN(d.getTime()) ? at : d.toLocaleString('pt-BR');
}

function StatusChip({ status }: { status: number }) {
  const cls = Math.floor(status / 100);
  const tone = cls === 2 ? s.c2 : cls === 3 ? s.c3 : cls === 4 ? s.c4 : s.c5;
  return <span {...stylex.props(s.chip, tone)}>{status}</span>;
}

export function Security() {
  const [tab, setTab] = useState<Tab>('api');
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
        setEvents(await api.auditEvents(300));
      }
    } catch (e: any) {
      setErr(e?.message ?? 'falha ao carregar');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadMeta();
    void loadTab('api');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function switchTab(t: Tab) {
    setTab(t);
    void loadTab(t);
  }

  return (
    <div>
      <div {...stylex.props(s.head)}>
        <span {...stylex.props(s.title)}>Segurança</span>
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

      <div {...stylex.props(s.tabs)}>
        <button {...stylex.props(s.tab, tab === 'api' && s.tabOn)} onClick={() => switchTab('api')}>
          Chamadas da API
        </button>
        <button {...stylex.props(s.tab, tab === 'tests' && s.tabOn)} onClick={() => switchTab('tests')}>
          Testes de conexão
        </button>
        <button {...stylex.props(s.tab, tab === 'audit' && s.tabOn)} onClick={() => switchTab('audit')}>
          Auditoria
        </button>
      </div>

      {err && <p {...stylex.props(ui.muted)}>⚠ {err}</p>}

      {tab === 'api' && (
        <Card>
          <div {...stylex.props(s.filters)}>
            <select {...stylex.props(s.sel)} value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="">Método (todos)</option>
              {['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
            <select {...stylex.props(s.sel)} value={statusClass} onChange={(e) => setStatusClass(e.target.value)}>
              <option value="">Status (todos)</option>
              <option value="2">2xx (ok)</option>
              <option value="3">3xx (redir)</option>
              <option value="4">4xx (cliente)</option>
              <option value="5">5xx (servidor)</option>
            </select>
            <input
              {...stylex.props(s.input)}
              placeholder="Buscar rota (ex. /oauth)"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadTab('api')}
            />
            <Button onClick={() => loadTab('api')}>Filtrar</Button>
          </div>
          <Scroll>
            <table {...stylex.props(s.table)}>
              <thead>
                <tr>
                  <th {...stylex.props(s.th)}>Hora</th>
                  <th {...stylex.props(s.th)}>Método</th>
                  <th {...stylex.props(s.th)}>Rota</th>
                  <th {...stylex.props(s.th)}>Status</th>
                  <th {...stylex.props(s.th)}>Dur</th>
                  <th {...stylex.props(s.th)}>Usuário</th>
                  <th {...stylex.props(s.th)}>IP</th>
                </tr>
              </thead>
              <tbody>
                {apiRows.map((r) => (
                  <tr key={r.id}>
                    <td {...stylex.props(s.td, s.mono)}>{fmt(r.at)}</td>
                    <td {...stylex.props(s.td, s.mono)}>{r.method}</td>
                    <td {...stylex.props(s.td)} title={r.path}><div {...stylex.props(s.path)}>{r.path}</div></td>
                    <td {...stylex.props(s.td)}><StatusChip status={r.status} /></td>
                    <td {...stylex.props(s.td, s.mono)}>{r.durationMs}ms</td>
                    <td {...stylex.props(s.td)}>
                      {r.userId ? (
                        <>
                          {userName(r.userId)}
                          {r.role && <span {...stylex.props(s.muted)}> · {r.role}</span>}
                        </>
                      ) : (
                        <span {...stylex.props(s.muted)}>anônimo</span>
                      )}
                    </td>
                    <td {...stylex.props(s.td, s.mono)}>{r.ip ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
          {!loading && apiRows.length === 0 && <div {...stylex.props(s.empty)}>Sem chamadas registradas.</div>}
          <div {...stylex.props(s.count)}>{apiRows.length} linhas (máx. 300)</div>
        </Card>
      )}

      {tab === 'tests' && (
        <Card>
          <Scroll>
            <table {...stylex.props(s.table)}>
              <thead>
                <tr>
                  <th {...stylex.props(s.th)}>Hora</th>
                  <th {...stylex.props(s.th)}>Cliente</th>
                  <th {...stylex.props(s.th)}>Tipo</th>
                  <th {...stylex.props(s.th)}>Resultado</th>
                  <th {...stylex.props(s.th)}>Dur</th>
                  <th {...stylex.props(s.th)}>Ferramentas (ok/falha/skip)</th>
                </tr>
              </thead>
              <tbody>
                {tests.history.map((t: ClientTestRecord) => (
                  <tr key={t.id}>
                    <td {...stylex.props(s.td, s.mono)}>{fmt(t.at)}</td>
                    <td {...stylex.props(s.td)}>{clientName(t.clientId)}</td>
                    <td {...stylex.props(s.td, s.mono)}>{t.apiType}</td>
                    <td {...stylex.props(s.td)}>
                      <span {...stylex.props(s.chip, t.ok ? s.c2 : s.c5)}>{t.ok ? 'OK' : 'FALHA'}</span>
                    </td>
                    <td {...stylex.props(s.td, s.mono)}>{t.durationMs}ms</td>
                    <td {...stylex.props(s.td, s.mono)}>
                      {t.result?.summary
                        ? `${t.result.summary.ok}/${t.result.summary.fail}/${t.result.summary.skip}`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
          {!loading && tests.history.length === 0 && <div {...stylex.props(s.empty)}>Nenhum teste registrado.</div>}
          <div {...stylex.props(s.count)}>{tests.history.length} testes (máx. 300)</div>
        </Card>
      )}

      {tab === 'audit' && (
        <Card>
          <Scroll>
            <table {...stylex.props(s.table)}>
              <thead>
                <tr>
                  <th {...stylex.props(s.th)}>Hora</th>
                  <th {...stylex.props(s.th)}>Quem</th>
                  <th {...stylex.props(s.th)}>Ação</th>
                  <th {...stylex.props(s.th)}>Resultado</th>
                  <th {...stylex.props(s.th)}>Cliente</th>
                  <th {...stylex.props(s.th)}>Token</th>
                  <th {...stylex.props(s.th)}>Detalhe</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id}>
                    <td {...stylex.props(s.td, s.mono)}>{fmt(e.at)}</td>
                    <td {...stylex.props(s.td)}>
                      {userName(e.actorUserId) ?? <span {...stylex.props(s.muted)}>—</span>}
                    </td>
                    <td {...stylex.props(s.td, s.mono)}>{e.action}</td>
                    <td {...stylex.props(s.td)}>
                      <span {...stylex.props(s.chip, e.result === 'ok' ? s.c2 : e.result === 'denied' ? s.c4 : s.c5)}>
                        {e.result}
                      </span>
                    </td>
                    <td {...stylex.props(s.td)}>{clientName(e.clientId)}</td>
                    <td {...stylex.props(s.td, s.mono)}>
                      {e.tokenId ?? <span {...stylex.props(s.muted)}>—</span>}
                    </td>
                    <td {...stylex.props(s.td)}><span {...stylex.props(s.muted)}>{e.detail ?? '—'}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
          {!loading && events.length === 0 && <div {...stylex.props(s.empty)}>Sem eventos de auditoria.</div>}
          <div {...stylex.props(s.count)}>{events.length} eventos (máx. 300)</div>
        </Card>
      )}
    </div>
  );
}
