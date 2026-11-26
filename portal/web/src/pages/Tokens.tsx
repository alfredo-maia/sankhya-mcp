import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, type AgentTokenPublic, type MyClient } from '../api';
import {
  Button,
  Card,
  Alert,
  Status,
  Scroll,
  ConfirmDialog,
  PageHeader,
  LoadError,
  Skeleton,
  EnvBadge,
  AccessBadge,
  relTime,
  ui,
} from '../ui';
import { isProductionEnv } from '../env';

/**
 * Meus tokens: só gestão (ver, conferir uso e validade, revogar).
 * Criar token acontece em Conectar, que escolhe agente, alcance e validade
 * e já entrega a configuração certa para o agente.
 */
const MOBILE = '@media (max-width: 640px)';

const s = stylex.create({
  grid: { display: 'grid', gap: space.lg, gridTemplateColumns: 'minmax(0, 1fr)' },
  // tabela no desktop; lista empilhada no celular (a tabela escondia Estado e Revogar)
  wide: { display: { default: 'block', [MOBILE]: 'none' } },
  narrow: { display: { default: 'none', [MOBILE]: 'block' }, listStyle: 'none', margin: 0, padding: 0 },
  item: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    paddingBlock: space.md,
    borderBottom: `1px solid ${colors.border}`,
  },
  itemFirst: { paddingTop: 0 },
  itemLast: { borderBottom: 'none', paddingBottom: 0 },
  itemMeta: { fontSize: 13, color: colors.textMuted, fontVariantNumeric: 'tabular-nums' },
  itemFoot: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  toggle: { display: 'inline-flex', alignItems: 'center', gap: space.sm, fontSize: 14 },
  nameCell: { fontWeight: 600 },
  reach: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 14 },
  // cliente + selos numa linha; quebra inteira, não no meio do selo
  reachItem: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 6, rowGap: 2 },
  soon: { fontSize: 12.5, fontWeight: 600, color: colors.warn },
  date: { whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
  actionCell: { textAlign: 'right', whiteSpace: 'nowrap' },
});

type Status = 'ativo' | 'expirado' | 'revogado';

// vence em até 7 dias: avisar antes de o agente parar de funcionar
function soon(t: AgentTokenPublic): boolean {
  if (!t.expiresAt) return false;
  const left = Date.parse(t.expiresAt) - Date.now();
  return left > 0 && left <= 7 * 86400_000;
}

function statusOf(t: AgentTokenPublic): Status {
  if (!t.active) return 'revogado';
  if (t.expiresAt && Date.parse(t.expiresAt) <= Date.now()) return 'expirado';
  return 'ativo';
}

export function Tokens() {
  const [tokens, setTokens] = useState<AgentTokenPublic[]>([]);
  const [clients, setClients] = useState<MyClient[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [showOld, setShowOld] = useState(false);
  const [revoking, setRevoking] = useState<{ id: string; name: string } | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [revoked, setRevoked] = useState<string | null>(null);

  // Alcance com o que importa: ambiente e se o token grava em cada cliente.
  // ro = token só de leitura: o selo de escrita da concessão não vale para ele
  function scopeCell(ids: string[] | null, ro: boolean) {
    if (!ids) {
      const live = clients.filter((c) => c.active !== false);
      const w = live.filter((c) => c.access === 'write');
      const wp = w.filter((c) => isProductionEnv(c.environment));
      return (
        <span {...stylex.props(s.reach)}>
          <span>Todos os meus clientes</span>
          <span {...stylex.props(ui.muted)}>
            inclui os concedidos depois
            {ro
              ? ' · só leitura em todos'
              : w.length > 0
              ? ` · escrita em ${w.length}${wp.length > 0 ? `, ${wp.length} de produção` : ''}`
              : ' · só leitura hoje'}
          </span>
        </span>
      );
    }
    return (
      <span {...stylex.props(s.reach)}>
        {ids.map((id) => {
          const c = clients.find((x) => x.id === id);
          return c ? (
            <span key={id} {...stylex.props(s.reachItem)}>
              {c.name} <EnvBadge environment={c.environment} />
              <AccessBadge access={ro ? 'read' : c.access} />
            </span>
          ) : (
            <span key={id} {...stylex.props(ui.muted)}>
              cliente sem acesso
            </span>
          );
        })}
      </span>
    );
  }

  async function load() {
    setLoadErr(null);
    try {
      const [t, c] = await Promise.all([api.listTokens(), api.myClients()]);
      setTokens(t);
      setClients(c);
      setLoaded(true);
    } catch (e) {
      // sem conexão e sem permissão têm frase própria; o resto não aparece cru
      const msg = e instanceof ApiError && (e.status === 0 || e.status === 403) ? e.message : 'Não foi possível carregar seus tokens.';
      // primeira carga falhou: erro com "Tentar de novo" no lugar da lista
      if (loaded) setErr(msg);
      else setLoadErr(msg);
    }
  }
  useEffect(() => {
    load();
  }, []);

  async function revoke() {
    if (!revoking) return;
    setRevokeBusy(true);
    setRevoked(null);
    try {
      await api.revokeToken(revoking.id);
      setRevoked(revoking.name);
      setRevoking(null);
      await load();
    } catch (e) {
      setRevoking(null);
      setErr(e instanceof ApiError ? e.message : 'Não foi possível revogar o token.');
    } finally {
      setRevokeBusy(false);
    }
  }

  const live = tokens.filter((t) => statusOf(t) === 'ativo');
  const old = tokens.filter((t) => statusOf(t) !== 'ativo');
  const rows = showOld ? tokens : live;

  const toConnect = (
    <a href="#/conectar" {...stylex.props(ui.link)}>
      Conectar
    </a>
  );
  const emptyText = old.length > 0 ? (
    <>Nenhum token ativo. Gere um em {toConnect}.</>
  ) : (
    <>Nenhum token ainda. Gere o primeiro em {toConnect}.</>
  );

  function expiryText(t: AgentTokenPublic): string {
    return t.expiresAt ? new Date(t.expiresAt).toLocaleDateString('pt-BR') : 'sem validade';
  }
  function lastUsed(t: AgentTokenPublic) {
    return t.lastUsedAt ? (
      <span title={new Date(t.lastUsedAt).toLocaleString('pt-BR')}>{relTime(t.lastUsedAt)}</span>
    ) : (
      'nunca usado'
    );
  }
  // expirado = venceu sozinho (atenção); revogado = desligado por alguém
  function statusEl(t: AgentTokenPublic) {
    const st = statusOf(t);
    return (
      <Status tone={st === 'ativo' ? 'ok' : st === 'expirado' ? 'warn' : 'off'}>
        {st === 'ativo' ? 'Ativo' : st === 'expirado' ? 'Expirado' : 'Revogado'}
      </Status>
    );
  }
  function revokeBtn(t: AgentTokenPublic) {
    if (statusOf(t) !== 'ativo') return null;
    return (
      <button
        type="button"
        {...stylex.props(ui.textAction, ui.textActionDanger)}
        onClick={() => setRevoking({ id: t.id, name: t.name })}
        aria-label={`Revogar o token ${t.name}`}
      >
        Revogar
      </button>
    );
  }

  return (
    <div {...stylex.props(s.grid)}>
      <PageHeader
        title="Meus tokens de agente"
        lede="Cada token dá a um agente o acesso aos seus clientes. Revogue o que não usa mais: o agente configurado com ele perde o acesso na hora."
        actions={
          // gerar acontece em Conectar; com tokens ativos vira ação secundária
          <Button
            variant={live.length > 0 ? 'default' : 'primary'}
            onClick={() => (window.location.hash = '/conectar')}
          >
            Gerar token
          </Button>
        }
      />
      {err && <Alert kind="err">{err}</Alert>}
      {revoked && (
        <Alert kind="ok">Token “{revoked}” revogado. O agente perdeu o acesso.</Alert>
      )}
      {live.some(soon) && (
        <Alert kind="warn">
          {live.filter(soon).length === 1 ? 'Um token vence' : `${live.filter(soon).length} tokens vencem`}{' '}
          nos próximos 7 dias. Gere outro em Conectar e troque no agente antes que ele pare.
        </Alert>
      )}

      {loadErr && <LoadError message={loadErr} onRetry={load} />}

      {!loadErr && (
      <Card>
        <div {...stylex.props(ui.stack)}>
          {old.length > 0 && (
            <label {...stylex.props(s.toggle)}>
              <input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} />
              Mostrar revogados e expirados ({old.length})
            </label>
          )}
          <div {...stylex.props(s.wide, ui.tableBleed)}>
            <Scroll>
              <table {...stylex.props(ui.table)}>
                <thead>
                  <tr>
                    <th {...stylex.props(ui.th)}>Nome</th>
                    <th {...stylex.props(ui.th)}>Alcance</th>
                    <th {...stylex.props(ui.th)}>Validade</th>
                    <th {...stylex.props(ui.th)}>Último uso</th>
                    <th {...stylex.props(ui.th)}>Estado</th>
                    <th {...stylex.props(ui.th)}>
                      <span {...stylex.props(ui.srOnly)}>Ações</span>
                    </th>
                  </tr>
                </thead>
                <tbody aria-busy={!loaded || undefined}>
                  {!loaded &&
                    [0, 1, 2].map((i) => (
                      <tr key={`skel-${i}`} aria-hidden="true">
                        <td {...stylex.props(ui.td)}><Skeleton width="70%" height={14} /></td>
                        <td {...stylex.props(ui.td)}><Skeleton width="80%" /></td>
                        <td {...stylex.props(ui.td)}><Skeleton width={72} /></td>
                        <td {...stylex.props(ui.td)}><Skeleton width={64} /></td>
                        <td {...stylex.props(ui.td)}><Skeleton width={48} /></td>
                        <td {...stylex.props(ui.td)}><Skeleton width={52} /></td>
                      </tr>
                    ))}
                  {rows.map((t) => (
                    <tr key={t.id}>
                      <td {...stylex.props(ui.td, s.nameCell)}>{t.name}</td>
                      <td {...stylex.props(ui.td)}>{scopeCell(t.clientIds, t.maxAccess === 'read')}</td>
                      <td {...stylex.props(ui.td)}>
                        <span {...stylex.props(s.reach)}>
                          <span {...stylex.props(s.date)}>{expiryText(t)}</span>
                          {statusOf(t) === 'ativo' && soon(t) && (
                            <span {...stylex.props(s.soon)}>vence em breve</span>
                          )}
                        </span>
                      </td>
                      <td {...stylex.props(ui.td)}>{lastUsed(t)}</td>
                      <td {...stylex.props(ui.td)}>{statusEl(t)}</td>
                      <td {...stylex.props(ui.td, s.actionCell)}>{revokeBtn(t)}</td>
                    </tr>
                  ))}
                  {loaded && rows.length === 0 && (
                    <tr>
                      <td {...stylex.props(ui.td)} colSpan={6}>
                        <span {...stylex.props(ui.muted)}>{emptyText}</span>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </Scroll>
          </div>
          <ul {...stylex.props(s.narrow)} aria-label="Tokens" aria-busy={!loaded || undefined}>
            {!loaded &&
              [0, 1, 2].map((i) => (
                <li key={`skel-${i}`} {...stylex.props(s.item, i === 0 && s.itemFirst, i === 2 && s.itemLast)} aria-hidden="true">
                  <Skeleton width="55%" height={14} />
                  <Skeleton width="75%" />
                  <Skeleton width="60%" />
                </li>
              ))}
            {rows.map((t, i) => (
              <li key={t.id} {...stylex.props(s.item, i === 0 && s.itemFirst, i === rows.length - 1 && s.itemLast)}>
                <span {...stylex.props(s.nameCell)}>{t.name}</span>
                {scopeCell(t.clientIds, t.maxAccess === 'read')}
                <span {...stylex.props(s.itemMeta)}>
                  {t.expiresAt ? `Vence em ${expiryText(t)}` : 'Sem validade'}
                  {statusOf(t) === 'ativo' && soon(t) && (
                    <span {...stylex.props(s.soon)}> · vence em breve</span>
                  )}
                  {' · '}
                  {t.lastUsedAt ? <>Último uso {lastUsed(t)}</> : 'Nunca usado'}
                </span>
                <span {...stylex.props(s.itemFoot)}>
                  {statusEl(t)}
                  {revokeBtn(t)}
                </span>
              </li>
            ))}
            {loaded && rows.length === 0 && (
              <li {...stylex.props(ui.muted)}>{emptyText}</li>
            )}
          </ul>
        </div>
      </Card>
      )}

      <ConfirmDialog
        open={revoking !== null}
        tone="danger"
        title={revoking ? `Revogar o token “${revoking.name}”?` : 'Revogar token?'}
        confirmLabel="Revogar token"
        busy={revokeBusy}
        onConfirm={revoke}
        onCancel={() => setRevoking(null)}
      >
        <span>Os agentes configurados com este token perdem o acesso. Não dá para desfazer.</span>
      </ConfirmDialog>
    </div>
  );
}
