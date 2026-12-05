import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, type AccessChallenge } from '../api';
import { Button, Alert, ConfirmDialog, ui } from '../ui';
import { useAuth } from '../auth';
import { DmMark } from '../brand';
import { inkTheme } from './Login';

const PHONE = '@media (max-width: 480px)';

const s = stylex.create({
  center: {
    minHeight: '100vh',
    display: 'grid',
    placeItems: 'center',
    padding: { default: space.lg, [PHONE]: space.md },
    boxSizing: 'border-box',
    backgroundColor: colors.bg,
  },
  box: { width: '100%', maxWidth: 520 },
  card: {
    boxSizing: 'border-box',
    backgroundColor: colors.authCard,
    color: colors.text,
    border: `1px solid ${colors.authCardBorder}`,
    borderRadius: 12,
    padding: { default: '28px 32px 32px', [PHONE]: '20px 20px 24px' },
    colorScheme: 'dark',
  },
  title: { fontSize: 22, fontWeight: 700, margin: 0, letterSpacing: '-0.01em', lineHeight: 1.3 },
  brandRow: { display: 'flex', alignItems: 'center', gap: space.sm, fontSize: 14, fontWeight: 700 },
  brandBy: { fontWeight: 500, color: colors.textMuted },
  who: { fontSize: 13, color: colors.textMuted },
  facts: {
    display: 'grid',
    gridTemplateColumns: { default: 'max-content 1fr', [PHONE]: '1fr' },
    columnGap: space.md,
    rowGap: { default: space.sm, [PHONE]: 2 },
    margin: 0,
    fontSize: 14,
  },
  dt: { color: colors.textMuted, marginTop: { default: 0, [PHONE]: space.sm } },
  dd: { margin: 0, overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' },
  mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13 },
  actions: {
    display: 'flex',
    flexDirection: { default: 'row-reverse', [PHONE]: 'column' },
    alignItems: { default: 'center', [PHONE]: 'stretch' },
    gap: space.sm,
    justifyContent: 'space-between',
    flexWrap: 'wrap',
  },
  switchBtn: {
    appearance: 'none',
    border: 'none',
    padding: 0,
    background: 'none',
    color: colors.primary,
    textDecoration: 'underline',
    cursor: 'pointer',
    fontSize: 13,
    borderRadius: 4,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
  },
});

const when = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

/** Volta ao portal sem o parâmetro do link (não reabre esta tela no F5). */
function goHome() {
  window.location.href = `${window.location.pathname}#/tokens`;
}

/**
 * "Confirmar acesso": o agente usou um token de uma rede nova e devolveu este link.
 * Só o dono do token vê o pedido; aprovar libera a rede por 30 dias, bloquear revoga
 * o token na hora.
 */
export function ConfirmAccess({ challengeId }: { challengeId: string }) {
  const [info, setInfo] = useState<AccessChallenge | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<'approved' | 'blocked' | null>(null);
  const [approvedUntil, setApprovedUntil] = useState<string | null>(null);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const { user, logout } = useAuth();

  useEffect(() => {
    api
      .accessChallenge(challengeId)
      .then(setInfo)
      .catch((e) => setErr(e instanceof ApiError ? e.message : 'Link de confirmação inválido.'));
  }, [challengeId]);

  async function approve() {
    setErr(null);
    setBusy(true);
    try {
      const r = await api.approveAccess(challengeId);
      setApprovedUntil(r.approvedUntil);
      setDone('approved');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível liberar o acesso.');
    } finally {
      setBusy(false);
    }
  }

  async function block() {
    setConfirmBlock(false);
    setErr(null);
    setBusy(true);
    try {
      await api.blockAccess(challengeId);
      setDone('blocked');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível bloquear.');
    } finally {
      setBusy(false);
    }
  }

  const pending = info?.status === 'pending' && !done;

  return (
    <div {...stylex.props(s.center)}>
      <main {...stylex.props(s.box)}>
        <div {...stylex.props(inkTheme, s.card)} data-surface="ink">
          <div {...stylex.props(ui.stack)}>
            <div {...stylex.props(s.brandRow)}>
              <DmMark size={28} />
              <span>
                Sankhya MCP <span {...stylex.props(s.brandBy)}>· DM Tech</span>
              </span>
            </div>
            <h1 {...stylex.props(s.title)}>
              {done === 'approved'
                ? 'Acesso liberado'
                : done === 'blocked'
                  ? 'Token bloqueado'
                  : 'Confirmar acesso de uma rede nova'}
            </h1>
            {user && (
              <span {...stylex.props(s.who)}>
                Entrou como <strong>{user.username}</strong>.{' '}
                <button type="button" onClick={logout} {...stylex.props(s.switchBtn)}>
                  Não é você? Sair
                </button>
              </span>
            )}

            {err && <Alert kind="err">{err}</Alert>}
            {err && !info && (
              <div>
                <Button onClick={goHome}>Ir para Meus tokens</Button>
              </div>
            )}

            {info && !done && (
              <>
                <span {...stylex.props(ui.muted)}>
                  Um agente usou o seu token <strong>{info.tokenName}</strong> de uma rede que ele
                  ainda não tinha usado. Libere só se foi você ou alguém da sua equipe.
                </span>
                <dl {...stylex.props(s.facts)}>
                  <dt {...stylex.props(s.dt)}>Token</dt>
                  <dd {...stylex.props(s.dd)}>{info.tokenName}</dd>
                  <dt {...stylex.props(s.dt)}>IP</dt>
                  <dd {...stylex.props(s.dd, s.mono)}>{info.ip}</dd>
                  <dt {...stylex.props(s.dt)}>Rede</dt>
                  <dd {...stylex.props(s.dd, s.mono)}>{info.network}</dd>
                  <dt {...stylex.props(s.dt)}>Programa</dt>
                  <dd {...stylex.props(s.dd, s.mono)}>{info.userAgent || 'não informado'}</dd>
                  <dt {...stylex.props(s.dt)}>Quando</dt>
                  <dd {...stylex.props(s.dd)}>{when(info.createdAt)}</dd>
                </dl>

                {info.status === 'expired' && (
                  <Alert kind="warn">
                    Este link expirou. Use o agente de novo para receber outro link.
                  </Alert>
                )}
                {(info.status === 'approved' || info.status === 'blocked') && (
                  <Alert kind="warn">
                    Este pedido já foi {info.status === 'approved' ? 'liberado' : 'bloqueado'}.
                  </Alert>
                )}

                {pending && (
                  <div {...stylex.props(s.actions)}>
                    <Button variant="primary" onClick={approve} disabled={busy}>
                      {busy ? 'Liberando…' : 'Fui eu: liberar esta rede'}
                    </Button>
                    <Button variant="danger" onClick={() => setConfirmBlock(true)} disabled={busy}>
                      Não fui eu: bloquear o token
                    </Button>
                  </div>
                )}
                {!pending && (
                  <div>
                    <Button onClick={goHome}>Ir para Meus tokens</Button>
                  </div>
                )}
              </>
            )}

            {done === 'approved' && (
              <>
                <span>
                  A rede <strong>{info?.network}</strong> está liberada para o token{' '}
                  <strong>{info?.tokenName}</strong>
                  {approvedUntil ? ` até ${new Date(approvedUntil).toLocaleDateString('pt-BR')}` : ''}.
                  Volte ao agente e repita o pedido.
                </span>
                <div>
                  <Button onClick={goHome}>Ir para Meus tokens</Button>
                </div>
              </>
            )}
            {done === 'blocked' && (
              <>
                <Alert kind="warn">
                  O token <strong>{info?.tokenName}</strong> foi revogado e parou de funcionar em
                  todos os lugares. Se ele era usado por você em outro computador, crie um novo em
                  Conectar.
                </Alert>
                <div>
                  <Button onClick={goHome}>Ir para Meus tokens</Button>
                </div>
              </>
            )}

            {!info && !err && <span {...stylex.props(ui.muted)}>Carregando…</span>}
          </div>
        </div>
      </main>

      <ConfirmDialog
        open={confirmBlock}
        tone="danger"
        title="Bloquear o token?"
        confirmLabel="Bloquear e revogar"
        busy={busy}
        onConfirm={block}
        onCancel={() => setConfirmBlock(false)}
      >
        <span>
          O token <strong>{info?.tokenName}</strong> deixa de funcionar na hora, em todos os
          computadores que o usam. Não dá para desfazer; depois é preciso criar outro.
        </span>
      </ConfirmDialog>
    </div>
  );
}
