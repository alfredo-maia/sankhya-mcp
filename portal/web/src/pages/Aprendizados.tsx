import { useCallback, useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, type CadernoItem } from '../api';
import { Alert, ConfirmDialog, LoadError, Section, Skeleton, ui } from '../ui';

const MOBILE = '@media (max-width: 640px)';

const s = stylex.create({
  list: { listStyle: 'none', margin: 0, padding: 0 },
  cols: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 1fr) 72px minmax(0, 1fr) 72px',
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
  linha: { display: 'block', color: colors.textMuted, overflowWrap: 'anywhere' },
  muted: { color: colors.textMuted },
  act: { justifySelf: 'end', color: colors.danger, [MOBILE]: { gridRow: 1, gridColumn: 2 } },
});

const quando = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }) : 'nunca';

/**
 * Aba "Relatórios salvos" da página da empresa: os procedimentos de consulta que as pessoas e os
 * agentes salvaram (pelo WhatsApp ou pelo MCP). Só leitura + apagar; o conteúdo não aparece aqui.
 */
const partes = (r: CadernoItem) =>
  [r.filtrar.length && `Filtra por ${r.filtrar.join(', ')}`, r.agrupar.length && `Agrupa por ${r.agrupar.join(', ')}`, r.somar.length && `Soma ${r.somar.join(', ')}`].filter(
    (x): x is string => !!x,
  );

export function Aprendizados({ clientId }: { clientId: string }) {
  const [itens, setItens] = useState<CadernoItem[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [apagar, setApagar] = useState<CadernoItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadErr(null);
    try {
      setItens(await api.listCaderno(clientId));
    } catch (e) {
      setLoadErr(e instanceof ApiError ? e.message : 'Não foi possível carregar os aprendizados.');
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
      await api.deleteCaderno(clientId, apagar.id);
      setNotice('Aprendizado apagado.');
      setApagar(null);
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível apagar o aprendizado.');
      setApagar(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Aprendizados"
      desc="Quando uma consulta do assistente falha e outra dá certo, ele guarda os campos que funcionaram e começa por eles da próxima vez, com qualquer pessoa da empresa. Só nomes de campos: nenhum valor, nome de cliente ou preferência."
    >
      {err && <Alert kind="err">{err}</Alert>}
      {notice && <Alert kind="ok">{notice}</Alert>}
      {loadErr && <LoadError message={loadErr} onRetry={load} />}
      {!itens && !loadErr && (
        <div aria-busy="true" aria-label="Carregando aprendizados" role="region">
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
          Nenhum aprendizado ainda. Funciona nas empresas com a memória do WhatsApp ligada.
        </span>
      )}
      {itens && itens.length > 0 && (
        <div>
          <div {...stylex.props(s.cols, s.head)} aria-hidden="true">
            <span>Consulta que funciona</span>
            <span>O que falhou antes</span>
            <span>Reusos</span>
            <span>Último uso</span>
            <span />
          </div>
          <ul {...stylex.props(s.list)} aria-label="Aprendizados">
            {itens.map((r) => (
              <li key={r.id} {...stylex.props(s.cols, s.item)}>
                <span {...stylex.props(s.cell)}>
                  <span {...stylex.props(s.name)}>{r.entidade}</span>
                  {partes(r).map((p) => (
                    <span key={p} {...stylex.props(s.linha)}>
                      {p}
                    </span>
                  ))}
                </span>
                <span {...stylex.props(s.cell)}>{r.motivo === 'subconsulta' ? 'Subconsulta recusada' : 'Outro campo ou filtro'}</span>
                <span {...stylex.props(s.cell)}>
                  {r.usos} <span {...stylex.props(s.muted)}>{r.usos === 1 ? 'reuso' : 'reusos'}</span>
                </span>
                <span {...stylex.props(s.cell, !r.ultimoUso && s.muted)}>{quando(r.ultimoUso)}</span>
                <button
                  type="button"
                  onClick={() => {
                    setNotice(null);
                    setApagar(r);
                  }}
                  aria-label={`Apagar o aprendizado de ${r.entidade}`}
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
        title="Apagar o aprendizado?"
        confirmLabel="Apagar"
        busy={busy}
        onConfirm={confirmar}
        onCancel={() => setApagar(null)}
      >
        <span>
          O assistente deixa de começar por esta consulta de {apagar?.entidade}. Se ela funcionar de novo depois de uma falha, ele volta a aprender.
        </span>
      </ConfirmDialog>
    </Section>
  );
}
