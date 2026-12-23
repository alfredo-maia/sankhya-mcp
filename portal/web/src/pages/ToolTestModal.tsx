import * as stylex from '@stylexjs/stylex';
import { colors, fonts, space } from '../tokens.stylex';
import type {
  TestHistory,
  TestResult,
  ToolReport,
  ToolStatus,
} from '../api';
import { Button, Modal, ui, Icon } from '../ui';

const s = stylex.create({
  tiles: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
    gap: space.sm,
  },
  tile: {
    border: `1px solid ${colors.border}`,
    borderRadius: 10,
    padding: space.md,
    backgroundColor: colors.surfaceAlt,
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
  },
  tileNum: {
    fontSize: 22,
    fontWeight: 800,
    fontFamily: fonts.mono,
    fontVariantNumeric: 'tabular-nums',
  },
  tileLbl: { fontSize: 12.5, fontWeight: 600, color: colors.textMuted },
  sectionTitle: { fontSize: 13, fontWeight: 600, color: colors.textMuted, margin: 0 },
  steps: { display: 'flex', flexDirection: 'column', gap: space.xs },
  step: { display: 'flex', gap: space.sm, alignItems: 'baseline', fontSize: 13.5 },
  stepIco: { fontFamily: fonts.mono, fontWeight: 800, flexShrink: 0 },
  okc: { color: colors.success },
  failc: { color: colors.danger },
  mutedc: { color: colors.textMuted },
  group: {
    border: `1px solid ${colors.border}`,
    borderRadius: 10,
    overflow: 'hidden',
  },
  groupHead: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    padding: `${space.sm} ${space.md}`,
    backgroundColor: colors.surfaceAlt,
    borderBottom: `1px solid ${colors.border}`,
  },
  groupName: { fontWeight: 700, fontSize: 13.5, flex: 1, minWidth: 0 },
  chips: { display: 'flex', flexWrap: 'wrap', gap: 6, padding: space.md },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    fontFamily: fonts.mono,
    fontSize: 12,
    fontWeight: 600,
    padding: '4px 9px',
    borderRadius: 7,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
  },
  chipOk: { borderColor: colors.success, color: colors.text },
  chipFail: { borderColor: colors.danger, color: colors.danger },
  chipSkip: { color: colors.textMuted },
  chipDot: { width: 7, height: 7, borderRadius: 999, flexShrink: 0 },
  dotOk: { backgroundColor: colors.success },
  dotFail: { backgroundColor: colors.danger },
  dotSkip: { backgroundColor: colors.textMuted },
  hist: { display: 'flex', flexDirection: 'column', gap: 6 },
  histRow: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    fontSize: 12.5,
    padding: `6px ${space.sm}`,
    borderRadius: 8,
    border: `1px solid ${colors.border}`,
  },
  grow: { flex: 1, minWidth: 0 },
  scanning: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    fontFamily: fonts.mono,
    fontSize: 13,
    color: colors.textMuted,
  },
});

function fmt(dt?: string): string {
  if (!dt) return '—';
  try {
    return new Date(dt).toLocaleString('pt-BR');
  } catch {
    return dt;
  }
}

function statusClass(st: ToolStatus) {
  return st === 'ok' ? s.chipOk : st === 'fail' ? s.chipFail : s.chipSkip;
}
function dotClass(st: ToolStatus) {
  return st === 'ok' ? s.dotOk : st === 'fail' ? s.dotFail : s.dotSkip;
}

function groupTools(tools: ToolReport[]): [string, ToolReport[]][] {
  const map = new Map<string, ToolReport[]>();
  for (const t of tools) {
    const arr = map.get(t.group) ?? [];
    arr.push(t);
    map.set(t.group, arr);
  }
  return [...map.entries()];
}

export function ToolTestModal({
  open,
  onClose,
  clientName,
  testing,
  live,
  history,
  onRetest,
}: {
  open: boolean;
  onClose: () => void;
  clientName: string;
  testing: boolean;
  live: TestResult | null;
  history: TestHistory | null;
  onRetest: () => void;
}) {
  const snap = history?.snapshot ?? null;
  const tools: ToolReport[] = live?.tools ?? snap?.tools ?? [];
  const steps = live?.steps ?? history?.history?.[0]?.result.steps ?? [];
  const summary = live?.summary ?? snap?.summary ?? null;
  const ok = live?.ok ?? snap?.ok ?? null;
  const when = live?.finishedAt ?? snap?.updatedAt;
  const duration = live?.durationMs ?? history?.history?.[0]?.durationMs;
  const apiType = live?.apiType ?? snap?.apiType ?? '';
  // leituras fora do teste (ex.: as que não existem no modo API Gateway): não são escrita nem falha
  const lidasFora = tools.filter((t) => t.access === 'read' && t.status === 'skip');
  const motivos = [...new Set(lidasFora.map((t) => t.detail))];
  const hasData = tools.length > 0 || steps.length > 0;

  return (
    <Modal open={open} onClose={onClose} title={`Teste de conexão · ${clientName}`}>
      {testing && (
        <div {...stylex.props(s.scanning)}>
          Validando credenciais e sondando
          ferramentas (somente leitura)…
        </div>
      )}

      {!testing && !hasData && (
        <div {...stylex.props(s.mutedc)}>
          Nenhum teste executado ainda. Clique em “Testar agora” para validar a
          conexão e as ferramentas.
        </div>
      )}

      {summary && (
        <div {...stylex.props(s.tiles)}>
          <div {...stylex.props(s.tile)}>
            <span {...stylex.props(s.tileNum, ok ? s.okc : s.failc)}>
              {ok ? 'ok' : 'falhou'}
            </span>
            <span {...stylex.props(s.tileLbl)}>Conexão · {apiType}</span>
          </div>
          <div {...stylex.props(s.tile)}>
            <span {...stylex.props(s.tileNum, s.okc)}>{summary.ok}</span>
            <span {...stylex.props(s.tileLbl)}>Ferramentas disponíveis</span>
          </div>
          <div {...stylex.props(s.tile)}>
            <span {...stylex.props(s.tileNum, summary.fail ? s.failc : undefined)}>
              {summary.fail}
            </span>
            <span {...stylex.props(s.tileLbl)}>Indisponíveis</span>
          </div>
          <div {...stylex.props(s.tile)}>
            <span {...stylex.props(s.tileNum, s.mutedc)}>{summary.skip - lidasFora.length}</span>
            <span {...stylex.props(s.tileLbl)}>Escrita (não exercida)</span>
          </div>
          {lidasFora.length > 0 && (
            <div {...stylex.props(s.tile)}>
              <span {...stylex.props(s.tileNum, s.mutedc)}>{lidasFora.length}</span>
              <span {...stylex.props(s.tileLbl)}>Leitura fora deste teste</span>
            </div>
          )}
          <div {...stylex.props(s.tile)}>
            <span {...stylex.props(s.tileNum)}>
              {duration != null ? `${(duration / 1000).toFixed(1)}s` : '—'}
            </span>
            <span {...stylex.props(s.tileLbl)}>{fmt(when)}</span>
          </div>
        </div>
      )}

      {steps.length > 0 && (
        <div {...stylex.props(ui.stack)}>
          <h4 {...stylex.props(s.sectionTitle)}>Sondas de conexão (somente leitura)</h4>
          <div {...stylex.props(s.steps)}>
            {steps.map((st, i) => (
              <div key={i} {...stylex.props(s.step)}>
                <span {...stylex.props(s.stepIco, st.ok ? s.okc : s.failc)}>
                  <Icon name={st.ok ? 'check' : 'x'} />
                  <span {...stylex.props(ui.srOnly)}>{st.ok ? 'ok' : 'falhou'}</span>
                </span>
                <span>
                  <strong>{st.name}</strong> — <span {...stylex.props(s.mutedc)}>{st.detail}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tools.length > 0 && (
        <div {...stylex.props(ui.stack)}>
          <h4 {...stylex.props(s.sectionTitle)}>
            Ferramentas do MCP ({summary?.read ?? 0} leitura · {summary?.write ?? 0} escrita)
          </h4>
          {motivos.map((m) => (
            <div key={m} {...stylex.props(ui.muted)}>
              {lidasFora.filter((t) => t.detail === m).map((t) => t.name).join(', ')}: {m}.
            </div>
          ))}
          {groupTools(tools).map(([name, items]) => {
            const okN = items.filter((t) => t.status === 'ok').length;
            return (
              <div key={name} {...stylex.props(s.group)}>
                <div {...stylex.props(s.groupHead)}>
                  <span {...stylex.props(s.groupName)}>{name}</span>
                  <span {...stylex.props(ui.muted)}>
                    {okN}/{items.length} disponíveis
                  </span>
                </div>
                <div {...stylex.props(s.chips)}>
                  {items.map((t) => (
                    <span
                      key={t.name}
                      {...stylex.props(s.chip, statusClass(t.status))}
                      title={`${t.access === 'write' ? 'escrita' : 'leitura'} · ${t.detail}`}
                    >
                      <span {...stylex.props(s.chipDot, dotClass(t.status))} />
                      {t.name}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {history && history.history.length > 0 && (
        <div {...stylex.props(ui.stack)}>
          <h4 {...stylex.props(s.sectionTitle)}>Histórico ({history.history.length})</h4>
          <div {...stylex.props(s.hist)}>
            {history.history.slice(0, 10).map((h) => (
              <div key={h.id} {...stylex.props(s.histRow)}>
                <span {...stylex.props(s.stepIco, h.ok ? s.okc : s.failc)}>
                  <Icon name={h.ok ? 'check' : 'x'} />
                  <span {...stylex.props(ui.srOnly)}>{h.ok ? 'ok' : 'falhou'}</span>
                </span>
                <span {...stylex.props(s.grow)}>{fmt(h.at)}</span>
                <span {...stylex.props(ui.muted)}>
                  {h.result.summary.ok}/{h.result.summary.total} ferramentas ·{' '}
                  {(h.durationMs / 1000).toFixed(1)}s
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div {...stylex.props(ui.rowWrap)}>
        <Button variant="primary" onClick={onRetest} disabled={testing}>
          {testing ? 'Testando…' : hasData ? 'Testar novamente' : 'Testar agora'}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Fechar
        </Button>
      </div>
    </Modal>
  );
}
