import { useCallback, useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, type ReceitaAdmin } from '../api';
import { Alert, Badge, ConfirmDialog, LoadError, Section, Skeleton, ui } from '../ui';

const MOBILE = '@media (max-width: 640px)';

const s = stylex.create({
  list: { listStyle: 'none', margin: 0, padding: 0 },
  cols: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 2fr) 110px minmax(0, 1fr) 64px minmax(0, 1fr) 72px',
    columnGap: space.md,
    alignItems: 'center',
    padding: `${space.sm} 0`,
    borderBottom: `1px solid ${colors.border}`,
    [MOBILE]: { gridTemplateColumns: 'minmax(0, 1fr) auto', rowGap: space.xs },
  },
  head: { fontSize: 12.5, fontWeight: 600, color: colors.textMuted, paddingTop: 0, [MOBILE]: { display: 'none' } },
  item: { ':last-child': { borderBottom: 'none' } },
  name: { fontWeight: 600, overflowWrap: 'anywhere' },
  cell: { minWidth: 0, fontSize: 13.5, color: colors.text, [MOBILE]: { gridColumn: '1 / -1' } },
  muted: { color: colors.textMuted },
  act: { justifySelf: 'end', color: colors.danger, [MOBILE]: { gridRow: 1, gridColumn: 2 } },
});

const quando = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }) : 'nunca';

/**
 * Aba "Relatórios salvos" da página da empresa: os procedimentos de consulta que as pessoas e os
 * agentes salvaram (pelo WhatsApp ou pelo MCP). Só leitura + apagar; o conteúdo não aparece aqui.
 */
export function ReceitasSalvas({ clientId }: { clientId: string }) {
  const [itens, setItens] = useState<ReceitaAdmin[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [apagar, setApagar] = useState<ReceitaAdmin | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadErr(null);
    try {
      setItens(await api.listReceitas(clientId));
    } catch (e) {
      setLoadErr(e instanceof ApiError ? e.message : 'Não foi possível carregar os relatórios salvos.');
    }
  }, [clientId]);

  useEffect(() => {
    setItens(null);
    void load();
  }, [load]);

  async function confirmar() {
    if (!apagar) return;
    setBusy(true);
    setErr(null);
    try {
      await api.deleteReceita(clientId, apagar.id);
      setNotice(`Relatório “${apagar.nome}” apagado.`);
      setApagar(null);
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível apagar o relatório.');
      setApagar(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Relatórios salvos"
      desc="Consultas que as pessoas repetem, salvas pelo assistente do WhatsApp ou pelos agentes do MCP, com os filtros e as armadilhas já aprendidos. Os pessoais só o dono usa; os da empresa, todos. Só o administrador do portal salva para a empresa."
    >
      {err && <Alert kind="err">{err}</Alert>}
      {notice && <Alert kind="ok">{notice}</Alert>}
      {loadErr && <LoadError message={loadErr} onRetry={load} />}
      {!itens && !loadErr && (
        <div aria-busy="true" aria-label="Carregando relatórios salvos" role="region">
          {[0, 1].map((i) => (
            <div key={i} {...stylex.props(s.cols)} aria-hidden="true">
              <Skeleton width="60%" height={14} />
              <Skeleton width={60} />
              <Skeleton width="50%" />
              <Skeleton width={24} />
              <Skeleton width="60%" />
              <span />
            </div>
          ))}
        </div>
      )}
      {itens && itens.length === 0 && (
        <span {...stylex.props(ui.muted)}>
          Nenhum relatório salvo ainda. Quando alguém terminar um relatório que repete, o assistente oferece salvar.
        </span>
      )}
      {itens && itens.length > 0 && (
        <div>
          <div {...stylex.props(s.cols, s.head)} aria-hidden="true">
            <span>Nome</span>
            <span>Escopo</span>
            <span>Dono</span>
            <span>Usos</span>
            <span>Último uso</span>
            <span />
          </div>
          <ul {...stylex.props(s.list)} aria-label="Relatórios salvos">
            {itens.map((r) => (
              <li key={r.id} {...stylex.props(s.cols, s.item)}>
                <span {...stylex.props(s.name)}>{r.nome}</span>
                <span {...stylex.props(s.cell)}>
                  {r.escopo === 'empresa' ? <Badge tone="ok">Empresa</Badge> : <Badge tone="off">Pessoal</Badge>}
                </span>
                <span {...stylex.props(s.cell)}>{r.dono}</span>
                <span {...stylex.props(s.cell)}>
                  {r.usos} <span {...stylex.props(s.muted)}>{r.usos === 1 ? 'uso' : 'usos'}</span>
                </span>
                <span {...stylex.props(s.cell, !r.ultimoUso && s.muted)}>{quando(r.ultimoUso)}</span>
                <button
                  type="button"
                  onClick={() => {
                    setNotice(null);
                    setApagar(r);
                  }}
                  aria-label={`Apagar o relatório ${r.nome}`}
                  {...stylex.props(ui.textAction, s.act)}
                >
                  Apagar
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ConfirmDialog
        open={!!apagar}
        tone="danger"
        title="Apagar o relatório salvo?"
        confirmLabel="Apagar"
        busy={busy}
        onConfirm={confirmar}
        onCancel={() => setApagar(null)}
      >
        <span>
          “{apagar?.nome}” sai para {apagar?.escopo === 'empresa' ? 'todos da empresa' : `${apagar?.dono}`}. Os dados no ERP não mudam.
        </span>
      </ConfirmDialog>
    </Section>
  );
}
