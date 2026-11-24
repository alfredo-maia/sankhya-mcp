import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, type AgentTokenPublic, type MyClient } from '../api';
import {
  Card,
  Alert,
  Status,
  Scroll,
  ConfirmDialog,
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
const s = stylex.create({
  grid: { display: 'grid', gap: space.lg, gridTemplateColumns: 'minmax(0, 1fr)' },
  head: { display: 'flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  headTitle: { flex: '1 1 auto' },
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
  const [showOld, setShowOld] = useState(false);
  const [revoking, setRevoking] = useState<{ id: string; name: string } | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);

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
    try {
      const [t, c] = await Promise.all([api.listTokens(), api.myClients()]);
      setTokens(t);
      setClients(c);
      setLoaded(true);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível carregar seus tokens.');
    }
  }
  useEffect(() => {
    load();
  }, []);

  async function revoke() {
    if (!revoking) return;
    setRevokeBusy(true);
    try {
      await api.revokeToken(revoking.id);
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

  return (
    <div {...stylex.props(s.grid)}>
      <div {...stylex.props(s.head)}>
        <h1 {...stylex.props(ui.h1, s.headTitle)}>Meus tokens de agente</h1>
        <a href="#/conectar" {...stylex.props(ui.linkBtn)}>
          Gerar token em Conectar
        </a>
      </div>
      <p {...stylex.props(ui.muted)}>
        Cada token dá a um agente o acesso aos seus clientes. Revogue o que não usa mais: o agente
        configurado com ele perde o acesso na hora.
      </p>
      {err && <Alert kind="err">{err}</Alert>}
      {live.some(soon) && (
        <Alert kind="warn">
          {live.filter(soon).length === 1 ? 'Um token vence' : `${live.filter(soon).length} tokens vencem`}{' '}
          nos próximos 7 dias. Gere outro em Conectar e troque no agente antes que ele pare.
        </Alert>
      )}

      <Card>
        <div {...stylex.props(ui.stack)}>
          {old.length > 0 && (
            <label {...stylex.props(s.toggle)}>
              <input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} />
              Mostrar revogados e expirados ({old.length})
            </label>
          )}
          <Scroll>
            <table {...stylex.props(ui.table)}>
              <thead>
                <tr>
                  <th {...stylex.props(ui.th)}>Nome</th>
                  <th {...stylex.props(ui.th)}>Alcança</th>
                  <th {...stylex.props(ui.th)}>Validade</th>
                  <th {...stylex.props(ui.th)}>Último uso</th>
                  <th {...stylex.props(ui.th)}>Estado</th>
                  <th {...stylex.props(ui.th)}>
                    <span {...stylex.props(ui.srOnly)}>Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => {
                  const st = statusOf(t);
                  return (
                    <tr key={t.id}>
                      <td {...stylex.props(ui.td, s.nameCell)}>{t.name}</td>
                      <td {...stylex.props(ui.td)}>{scopeCell(t.clientIds, t.maxAccess === 'read')}</td>
                      <td {...stylex.props(ui.td)}>
                        <span {...stylex.props(s.reach)}>
                          <span {...stylex.props(s.date)}>
                            {t.expiresAt
                              ? new Date(t.expiresAt).toLocaleDateString('pt-BR')
                              : 'sem validade'}
                          </span>
                          {st === 'ativo' && soon(t) && <span {...stylex.props(s.soon)}>vence em breve</span>}
                        </span>
                      </td>
                      <td {...stylex.props(ui.td)}>
                        {t.lastUsedAt ? (
                          <span title={new Date(t.lastUsedAt).toLocaleString('pt-BR')}>
                            {relTime(t.lastUsedAt)}
                          </span>
                        ) : (
                          'nunca usado'
                        )}
                      </td>
                      <td {...stylex.props(ui.td)}>
                        {/* expirado = venceu sozinho (atenção); revogado = desligado por alguém */}
                        <Status tone={st === 'ativo' ? 'ok' : st === 'expirado' ? 'warn' : 'off'}>
                          {st === 'ativo' ? 'Ativo' : st === 'expirado' ? 'Expirado' : 'Revogado'}
                        </Status>
                      </td>
                      <td {...stylex.props(ui.td, s.actionCell)}>
                        {st === 'ativo' && (
                          <button
                            type="button"
                            {...stylex.props(ui.textAction, ui.textActionDanger)}
                            onClick={() => setRevoking({ id: t.id, name: t.name })}
                            aria-label={`Revogar o token ${t.name}`}
                          >
                            Revogar
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {rows.length === 0 && (
                  <tr>
                    <td {...stylex.props(ui.td)} colSpan={6}>
                      <span {...stylex.props(ui.muted)}>
                        {!loaded
                          ? 'Carregando seus tokens…'
                          : old.length > 0
                            ? 'Nenhum token ativo. Gere um em Conectar.'
                            : 'Nenhum token ainda. Gere o primeiro em Conectar.'}
                      </span>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </Scroll>
        </div>
      </Card>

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
