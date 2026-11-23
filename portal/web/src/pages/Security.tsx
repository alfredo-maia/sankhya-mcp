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
import { Button, Card, Scroll, Alert, Badge, Tabs, roleLabel, ui } from '../ui';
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
  retention: { fontSize: 13, color: colors.textMuted },
  spacer: { flex: 1 },
  tabsRow: { marginBottom: space.sm },
  scope: { margin: `0 0 ${space.md}`, fontSize: 13, color: colors.textMuted, maxWidth: 760, lineHeight: 1.5 },
  filters: { display: 'flex', gap: space.sm, flexWrap: 'wrap', marginBottom: space.md },
  sel: {
    padding: `6px 10px`,
    borderRadius: 8,
    border: `1px solid ${colors.borderStrong}`,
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
      setErr(e?.message ?? 'Não foi possível carregar os registros.');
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
        <h2 {...stylex.props(ui.h2)}>Segurança</h2>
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
            <select {...stylex.props(s.sel)} aria-label="Método HTTP" value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="">Método (todos)</option>
              {['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
            <select {...stylex.props(s.sel)} aria-label="Faixa de status" value={statusClass} onChange={(e) => setStatusClass(e.target.value)}>
              <option value="">Status (todos)</option>
              <option value="2">2xx (ok)</option>
              <option value="3">3xx (redir)</option>
              <option value="4">4xx (cliente)</option>
              <option value="5">5xx (servidor)</option>
            </select>
            <input
              {...stylex.props(s.input)}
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
                    <td {...stylex.props(ui.td, s.cell)}>{clientName(t.clientId)}</td>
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
          {!loading && tests.history.length === 0 && <div {...stylex.props(s.empty)}>Nenhum teste registrado.</div>}
          <div {...stylex.props(s.count)}>{tests.history.length} testes (máx. 300)</div>
        </Card>
      )}

      {tab === 'audit' && (
        <Card>
          <Scroll>
            <table {...stylex.props(ui.table)}>
              <thead>
                <tr>
                  <th {...stylex.props(ui.th)}>Hora</th>
                  <th {...stylex.props(ui.th)}>Quem</th>
                  <th {...stylex.props(ui.th)}>Ação</th>
                  <th {...stylex.props(ui.th)}>Resultado</th>
                  <th {...stylex.props(ui.th)}>Cliente</th>
                  <th {...stylex.props(ui.th)}>Token (id)</th>
                  <th {...stylex.props(ui.th)}>Detalhe</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id}>
                    <td {...stylex.props(ui.td, s.cell, s.mono)}>{fmt(e.at)}</td>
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
                    <td {...stylex.props(ui.td, s.cell)}>{clientName(e.clientId)}</td>
                    <td {...stylex.props(ui.td, s.cell, s.mono)}>
                      {e.tokenId ?? <span {...stylex.props(s.muted)}>—</span>}
                    </td>
                    <td {...stylex.props(ui.td, s.cell)}><span {...stylex.props(s.muted)}>{e.detail ?? '—'}</span></td>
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
