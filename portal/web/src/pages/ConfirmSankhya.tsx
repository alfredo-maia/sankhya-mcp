import { useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, type SankhyaStatus } from '../api';
import { Alert, Button, ui } from '../ui';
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
  brandRow: { display: 'flex', alignItems: 'center', gap: space.sm, fontSize: 14, fontWeight: 700 },
  brandBy: { fontWeight: 500, color: colors.textMuted },
  title: { fontSize: 22, fontWeight: 700, margin: 0, letterSpacing: '-0.01em', lineHeight: 1.3 },
  list: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: space.sm },
  row: {
    display: 'flex',
    alignItems: { default: 'center', [PHONE]: 'stretch' },
    flexDirection: { default: 'row', [PHONE]: 'column' },
    justifyContent: 'space-between',
    gap: space.sm,
    padding: `${space.sm} 0`,
    borderTop: `1px solid ${colors.authCardBorder}`,
  },
  name: { fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' },
  done: { fontSize: 13, color: colors.textMuted },
  later: {
    appearance: 'none',
    border: 'none',
    padding: 0,
    background: 'none',
    color: colors.textMuted,
    textDecoration: 'underline',
    cursor: 'pointer',
    fontSize: 13,
    alignSelf: 'flex-start',
    borderRadius: 4,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
  },
});

/** Chave de sessão: "Agora não" vale até fechar o navegador (a tela volta no próximo login). */
export const SANKHYA_LATER_KEY = 'snkia.sankhya.depois';

/**
 * Depois do login no portal: a pessoa confirma o usuário do Sankhya de cada empresa, na mesma
 * página com a marca da empresa usada pelo WhatsApp. As consultas pelo MCP seguem as permissões
 * desse usuário; sem a confirmação, o MCP recusa as leituras daquela empresa.
 */
export function ConfirmSankhya({ status, onLater }: { status: SankhyaStatus; onLater: () => void }) {
  const { user, logout } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function confirm(clientId: string) {
    setErr(null);
    setBusy(clientId);
    try {
      const { entrar } = await api.sankhyaLink([clientId]);
      window.location.assign(`${window.location.pathname}?entrar=${encodeURIComponent(entrar)}`);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível abrir a confirmação. Tente de novo.');
      setBusy(null);
    }
  }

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
            <h1 {...stylex.props(s.title)}>Confirme seu usuário do Sankhya</h1>
            <span {...stylex.props(ui.muted)}>
              {user ? `${user.name?.split(/\s+/)[0] || user.username}, a` : 'A'}s consultas pelo MCP seguem as permissões
              do seu usuário no Sankhya de cada empresa. Entre uma vez com o login e a senha do Sankhya; a senha é
              conferida lá e não fica guardada.
            </span>
            {err && <Alert kind="err">{err}</Alert>}
            <ul {...stylex.props(s.list)}>
              {status.pendentes.map((c) => (
                <li key={c.id} {...stylex.props(s.row)}>
                  <span {...stylex.props(s.name)}>{c.nome}</span>
                  <Button variant="primary" onClick={() => confirm(c.id)} disabled={busy !== null}>
                    {busy === c.id ? 'Abrindo…' : 'Confirmar'}
                  </Button>
                </li>
              ))}
              {status.confirmadas.map((c) => (
                <li key={c.id} {...stylex.props(s.row)}>
                  <span {...stylex.props(s.name)}>{c.nome}</span>
                  <span {...stylex.props(s.done)}>Confirmado como {c.nomeUsu}</span>
                </li>
              ))}
            </ul>
            <button type="button" onClick={onLater} {...stylex.props(s.later)}>
              Agora não (o MCP recusa as consultas das empresas pendentes)
            </button>
            {user && (
              <button type="button" onClick={logout} {...stylex.props(s.later)}>
                Não é você? Sair
              </button>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
