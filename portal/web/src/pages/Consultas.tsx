import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, fonts, space } from '../tokens.stylex';
import { api, ApiError, CARGO_LABEL, type ConsultaRow, type ConsultasFilter, type ConsultasTeam, type TeamMember } from '../api';
import { Alert, Badge, Button, Card, EmptyState, LoadError, PageHeader, Scroll, ui } from '../ui';
import { envLabel } from '../env';

const MOBILE = '@media (max-width: 640px)';
const DAY_MS = 86400_000;

const s = stylex.create({
  filters: { display: 'flex', gap: space.sm, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: space.md },
  filterField: { display: 'flex', flexDirection: 'column', gap: space.xs, minWidth: 0, width: { default: 'auto', [MOBILE]: '100%' } },
  filter: { width: { default: 'auto', [MOBILE]: '100%' }, maxWidth: { default: 240, [MOBILE]: '100%' }, paddingBlock: 6, paddingInline: 10, fontSize: 13.5 },
  date: { maxWidth: { default: 160, [MOBILE]: '100%' } },
  clear: { color: colors.text, paddingBottom: 8 },
  cell: { whiteSpace: 'nowrap', verticalAlign: 'top' },
  num: { fontVariantNumeric: 'tabular-nums' },
  muted: { color: colors.textMuted },
  who: { display: 'flex', flexDirection: 'column', gap: 1 },
  cargo: { fontSize: 12, color: colors.textMuted },
  what: { whiteSpace: 'normal', minWidth: 220, maxWidth: '46ch', lineHeight: 1.45, verticalAlign: 'top' },
  env: { display: 'block', fontSize: 12, color: colors.textMuted },
  whatMain: { fontWeight: 600 },
  whatSub: { fontSize: 13, color: colors.textMuted, overflowWrap: 'anywhere' },
  reason: { fontSize: 13, color: colors.textMuted, whiteSpace: 'normal', maxWidth: '30ch', marginTop: 3, lineHeight: 1.4 },
  details: { marginTop: 4, fontSize: 13 },
  summary: { cursor: 'pointer', color: colors.primary, width: 'fit-content' },
  pre: {
    margin: `${space.xs} 0 0`,
    padding: space.sm,
    borderRadius: 8,
    backgroundColor: colors.bg,
    border: `1px solid ${colors.border}`,
    fontFamily: fonts.mono,
    fontSize: 12,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
    maxHeight: 240,
    overflowY: 'auto',
  },
  dayRow: {
    textAlign: 'left',
    fontSize: 13,
    fontWeight: 600,
    color: colors.textMuted,
    padding: `${space.md} ${space.md} ${space.xs}`,
    borderBottom: `1px solid ${colors.border}`,
  },
  wide: { display: { default: 'block', [MOBILE]: 'none' } },
  narrow: { display: { default: 'none', [MOBILE]: 'block' }, listStyle: 'none', margin: 0, padding: 0 },
  dayItem: { fontSize: 13, fontWeight: 600, color: colors.textMuted, paddingTop: space.md, paddingBottom: space.xs, borderBottom: `1px solid ${colors.border}` },
  item: { display: 'flex', flexDirection: 'column', gap: 4, paddingBlock: space.sm, borderBottom: `1px solid ${colors.border}`, fontSize: 14 },
  itemLine: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  itemEnd: { marginLeft: 'auto' },
  more: { marginTop: space.md, display: 'flex', justifyContent: 'center' },
  count: { fontSize: 12, color: colors.textMuted, marginTop: space.sm, fontVariantNumeric: 'tabular-nums' },
});

const OUTCOME: Record<ConsultaRow['outcome'], { label: string; tone: 'ok' | 'warn' | 'err' }> = {
  ok: { label: 'Respondida', tone: 'ok' },
  erro: { label: 'Erro', tone: 'warn' },
  recusa: { label: 'Recusada', tone: 'err' },
};
const CHANNEL: Record<ConsultaRow['channel'], string> = { mcp: 'Agente', whatsapp: 'WhatsApp' };
const company = (r: ConsultaRow) => (r.clientName ? `${r.clientName} · ${envLabel(r.clientEnvironment)}` : null);

const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const short = (v: unknown, n = 160) => {
  const t = typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v);
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/** O que foi pedido, em linguagem de quem lê: tela/entidade e o filtro usado. */
function describe(r: ConsultaRow): { main: string; sub: string | null } {
  const a = asObj(r.args);
  switch (r.tool) {
    case 'mge_crud_find': {
      const crit = asObj(a.criterioFields);
      const parts = [
        ...Object.entries(crit).map(([k, v]) => `${k} = ${short(v, 40)}`),
        a.filtroPersonalizado ? short(a.filtroPersonalizado, 120) : null,
      ].filter(Boolean);
      return { main: `Consulta em ${a.entityName ?? 'cadastro'}`, sub: parts.length ? parts.join(' · ') : null };
    }
    case 'mge_crud_load_records':
      return { main: `Consulta em ${a.rootEntity ?? 'registros'}`, sub: a.criteriaExpression ? short(a.criteriaExpression, 140) : null };
    case 'mge_dbexplorer_query':
      return { main: 'Consulta SQL', sub: a.sql ? short(a.sql, 160) : null };
    case 'sankhya_selecionar_cliente':
      return { main: 'Escolheu a empresa', sub: a.cliente ? short(a.cliente, 60) : null };
    case 'sankhya_listar_clientes':
      return { main: 'Listou as empresas', sub: null };
    default:
      return { main: r.tool, sub: null };
  }
}

function dayKey(at: string): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}
function dayLabel(at: string, now: number): string {
  const d = new Date(at);
  if (dayKey(at) === dayKey(new Date(now).toISOString())) return 'Hoje';
  if (dayKey(at) === dayKey(new Date(now - DAY_MS).toISOString())) return 'Ontem';
  return d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) });
}
const hourMin = (at: string) => new Date(at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const fmt = (at: string) => new Date(at).toLocaleString('pt-BR');

/** Equipe em ordem de hierarquia (quem pede primeiro, depois cada um sob o seu superior). */
function orderTeam(members: TeamMember[]): { m: TeamMember; depth: number }[] {
  const byBoss = new Map<string | null, TeamMember[]>();
  const ids = new Set(members.map((m) => m.id));
  for (const m of members) {
    const boss = m.reportsTo && ids.has(m.reportsTo) && !m.self ? m.reportsTo : null;
    if (!byBoss.has(boss)) byBoss.set(boss, []);
    byBoss.get(boss)!.push(m);
  }
  const out: { m: TeamMember; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (boss: string | null, depth: number) => {
    for (const m of (byBoss.get(boss) ?? []).sort((a, b) => Number(b.self) - Number(a.self) || a.name.localeCompare(b.name))) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      out.push({ m, depth });
      walk(m.id, depth + 1);
    }
  };
  walk(null, 0);
  for (const m of members) if (!seen.has(m.id)) out.push({ m, depth: 0 });
  return out;
}

function Args({ args }: { args: unknown }) {
  if (args == null || (typeof args === 'object' && Object.keys(args as object).length === 0)) return null;
  return (
    <details {...stylex.props(s.details)}>
      <summary {...stylex.props(s.summary)}>Ver o pedido completo</summary>
      <pre {...stylex.props(s.pre)}>{JSON.stringify(args, null, 2)}</pre>
    </details>
  );
}

/**
 * Aba Consultas: o que cada pessoa consultou pelos agentes e pelo WhatsApp.
 * Quem vê o quê é decidido pelo portal (você + quem responde a você, nas empresas em
 * comum); esta tela só mostra o que o portal devolve.
 */
export function Consultas() {
  const [team, setTeam] = useState<ConsultasTeam | null>(null);
  const [teamErr, setTeamErr] = useState<string | null>(null);
  const [f, setF] = useState<ConsultasFilter>({});
  const [rows, setRows] = useState<ConsultaRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const now = Date.now();

  const loadTeam = useCallback(async () => {
    setTeamErr(null);
    try {
      setTeam(await api.consultasEquipe());
    } catch (e) {
      setTeamErr(e instanceof ApiError ? e.message : 'Não foi possível carregar sua equipe.');
    }
  }, []);

  const load = useCallback(async (filter: ConsultasFilter, before?: string) => {
    setLoading(true);
    setErr(null);
    try {
      const r = await api.consultas(filter, before);
      setRows((prev) => (before ? [...prev, ...r.rows] : r.rows));
      setNext(r.nextBefore);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível carregar as consultas.');
      if (!before) setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadTeam(); }, [loadTeam]);
  useEffect(() => { void load(f); }, [f, load]);

  const ordered = useMemo(() => (team ? orderTeam(team.members) : []), [team]);
  const cargoOf = useMemo(() => new Map((team?.members ?? []).map((m) => [m.id, m.cargo])), [team]);
  const onlyMe = team !== null && team.members.length <= 1 && !team.admin;
  const anyFilter = Object.values(f).some(Boolean);
  const set = (patch: Partial<ConsultasFilter>) => setF((prev) => ({ ...prev, ...patch }));

  if (teamErr) return <LoadError message={teamErr} onRetry={loadTeam} />;

  const lede = team?.admin
    ? 'O que cada pessoa consultou pelos agentes e pelo WhatsApp, em todas as empresas.'
    : onlyMe
      ? 'O que você consultou pelos agentes e pelo WhatsApp. Se alguém responder a você no cadastro, as consultas dessa pessoa também aparecem aqui.'
      : 'O que você e quem responde a você consultaram pelos agentes e pelo WhatsApp, nas empresas a que você tem acesso.';

  return (
    <div>
      <PageHeader
        title="Consultas"
        lede={lede}
        actions={
          <Button variant="ghost" disabled={loading} aria-busy={loading} onClick={() => void load(f)}>
            Atualizar
          </Button>
        }
      />

      <Card>
        <div {...stylex.props(s.filters)} role="group" aria-label="Filtros">
          {!onlyMe && (
            <label {...stylex.props(s.filterField)}>
              <span {...stylex.props(ui.label)}>Pessoa</span>
              <select {...stylex.props(ui.input, s.filter)} value={f.usuario ?? ''} onChange={(e) => set({ usuario: e.target.value || undefined })}>
                <option value="">{team?.admin ? 'Todas' : 'Toda a equipe'}</option>
                {ordered.map(({ m, depth }) => (
                  <option key={m.id} value={m.id}>
                    {`${'  '.repeat(depth)}${m.self ? `${m.name} (você)` : m.name}${m.cargo ? ` · ${CARGO_LABEL[m.cargo]}` : ''}${m.active ? '' : ' · inativo'}`}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(team?.empresas.length ?? 0) > 1 && (
            <label {...stylex.props(s.filterField)}>
              <span {...stylex.props(ui.label)}>Empresa</span>
              <select {...stylex.props(ui.input, s.filter)} value={f.empresa ?? ''} onChange={(e) => set({ empresa: e.target.value || undefined })}>
                <option value="">Todas</option>
                {team!.empresas.map((c) => (
                  <option key={c.id} value={c.id}>{`${c.name} · ${envLabel(c.environment)}`}</option>
                ))}
              </select>
            </label>
          )}
          <label {...stylex.props(s.filterField)}>
            <span {...stylex.props(ui.label)}>Canal</span>
            <select {...stylex.props(ui.input, s.filter)} value={f.canal ?? ''} onChange={(e) => set({ canal: (e.target.value || undefined) as ConsultasFilter['canal'] })}>
              <option value="">Todos</option>
              <option value="mcp">Agentes</option>
              <option value="whatsapp">WhatsApp</option>
            </select>
          </label>
          <label {...stylex.props(s.filterField)}>
            <span {...stylex.props(ui.label)}>De</span>
            <input type="date" {...stylex.props(ui.input, s.filter, s.date)} value={f.de ?? ''} max={f.ate || undefined} onChange={(e) => set({ de: e.target.value || undefined })} />
          </label>
          <label {...stylex.props(s.filterField)}>
            <span {...stylex.props(ui.label)}>Até</span>
            <input type="date" {...stylex.props(ui.input, s.filter, s.date)} value={f.ate ?? ''} min={f.de || undefined} onChange={(e) => set({ ate: e.target.value || undefined })} />
          </label>
          {anyFilter && (
            <button type="button" {...stylex.props(ui.textAction, s.clear)} onClick={() => setF({})}>
              Limpar filtros
            </button>
          )}
        </div>

        {err && <Alert kind="err">{err}</Alert>}

        {rows.length > 0 && (
          <>
            <div {...stylex.props(s.wide)}>
              <Scroll xstyle={ui.tableBleed}>
                <table {...stylex.props(ui.table)}>
                  <thead>
                    <tr>
                      <th {...stylex.props(ui.th)}>Hora</th>
                      {!onlyMe && <th {...stylex.props(ui.th)}>Pessoa</th>}
                      <th {...stylex.props(ui.th)}>O que foi consultado</th>
                      <th {...stylex.props(ui.th)}>Empresa</th>
                      <th {...stylex.props(ui.th)}>Canal</th>
                      <th {...stylex.props(ui.th)}>Resultado</th>
                      <th {...stylex.props(ui.th)}>Linhas</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => {
                      const d = describe(r);
                      const cargo = cargoOf.get(r.userId);
                      return (
                        <Fragment key={r.id}>
                          {(i === 0 || dayKey(rows[i - 1].at) !== dayKey(r.at)) && (
                            <tr>
                              <th colSpan={onlyMe ? 6 : 7} scope="colgroup" {...stylex.props(s.dayRow)}>{dayLabel(r.at, now)}</th>
                            </tr>
                          )}
                          <tr>
                            <td {...stylex.props(ui.td, s.cell, s.num)} title={fmt(r.at)}>{hourMin(r.at)}</td>
                            {!onlyMe && (
                              <td {...stylex.props(ui.td, s.cell)}>
                                <span {...stylex.props(s.who)}>
                                  {r.userName}
                                  {cargo && <span {...stylex.props(s.cargo)}>{CARGO_LABEL[cargo]}</span>}
                                </span>
                              </td>
                            )}
                            <td {...stylex.props(ui.td, s.what)}>
                              <div {...stylex.props(s.whatMain)}>{d.main}</div>
                              {d.sub && <div {...stylex.props(s.whatSub)}>{d.sub}</div>}
                              <Args args={r.args} />
                            </td>
                            <td {...stylex.props(ui.td, s.cell)}>
                              {r.clientName ? (
                                <>
                                  {r.clientName}
                                  <span {...stylex.props(s.env)}>{envLabel(r.clientEnvironment)}</span>
                                  {r.integracaoCodUsu != null && <span {...stylex.props(s.env)}>Integração: usuário {r.integracaoCodUsu}</span>}
                                </>
                              ) : (
                                <span {...stylex.props(s.muted)}>—</span>
                              )}
                            </td>
                            <td {...stylex.props(ui.td, s.cell)}>{CHANNEL[r.channel]}</td>
                            <td {...stylex.props(ui.td, s.cell)}>
                              <Badge tone={OUTCOME[r.outcome].tone}>{OUTCOME[r.outcome].label}</Badge>
                              {r.outcome !== 'ok' && r.detail && <div {...stylex.props(s.reason)}>{r.detail}</div>}
                            </td>
                            <td {...stylex.props(ui.td, s.cell, s.num)}>{r.rows ?? <span {...stylex.props(s.muted)}>—</span>}</td>
                          </tr>
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </Scroll>
            </div>

            <ul {...stylex.props(s.narrow)} aria-label="Consultas">
              {rows.map((r, i) => {
                const d = describe(r);
                return (
                  <Fragment key={r.id}>
                    {(i === 0 || dayKey(rows[i - 1].at) !== dayKey(r.at)) && <li {...stylex.props(s.dayItem)}>{dayLabel(r.at, now)}</li>}
                    <li {...stylex.props(s.item)}>
                      <div {...stylex.props(s.itemLine)}>
                        <span {...stylex.props(s.num)}>{hourMin(r.at)}</span>
                        {!onlyMe && <span>· {r.userName}</span>}
                        <span {...stylex.props(s.itemEnd)}>
                          <Badge tone={OUTCOME[r.outcome].tone}>{OUTCOME[r.outcome].label}</Badge>
                        </span>
                      </div>
                      <div {...stylex.props(s.whatMain)}>{d.main}</div>
                      {d.sub && <div {...stylex.props(s.whatSub)}>{d.sub}</div>}
                      <div {...stylex.props(s.whatSub)}>
                        {[company(r), CHANNEL[r.channel], r.integracaoCodUsu != null ? `Integração: usuário ${r.integracaoCodUsu}` : null, r.rows != null ? `${r.rows} linha${r.rows === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ')}
                      </div>
                      {r.outcome !== 'ok' && r.detail && <div {...stylex.props(s.reason)}>{r.detail}</div>}
                      <Args args={r.args} />
                    </li>
                  </Fragment>
                );
              })}
            </ul>
          </>
        )}

        {loading && rows.length === 0 && <EmptyState role="status">Carregando consultas…</EmptyState>}
        {!loading && !err && rows.length === 0 && (
          <EmptyState>
            {anyFilter
              ? 'Nenhuma consulta com estes filtros. Use Limpar filtros acima para ver todas.'
              : 'Nenhuma consulta registrada ainda. Elas aparecem aqui quando um agente ou o WhatsApp consultar o ERP.'}
          </EmptyState>
        )}
        {next && (
          <div {...stylex.props(s.more)}>
            <Button variant="ghost" disabled={loading} aria-busy={loading} onClick={() => void load(f, next)}>
              {loading ? 'Carregando…' : 'Carregar mais antigas'}
            </Button>
          </div>
        )}
        {rows.length > 0 && <div {...stylex.props(s.count)}>{rows.length.toLocaleString('pt-BR')} consulta{rows.length === 1 ? '' : 's'} na lista</div>}
      </Card>
    </div>
  );
}
