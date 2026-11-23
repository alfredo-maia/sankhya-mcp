import { useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from './tokens.stylex';
import { useAuth } from './auth';
import { Login } from './pages/Login';
import { Clients } from './pages/Clients';
import { Users } from './pages/Users';
import { Tokens } from './pages/Tokens';
import { Connect } from './pages/Connect';
import { Security } from './pages/Security';
import { VpnNetworks } from './pages/VpnNetworks';
import { Activator } from './pages/Activator';
import { Trainings } from './pages/Trainings';
import { OAuthConsent } from './pages/OAuthConsent';
import { Button, Badge, ConfirmDialog, ui } from './ui';
import { clearLeaveGuard, leaveGuardMessage } from './leave-guard';

// Abaixo deste ponto a sidebar vira drawer (off-canvas) e aparece o hambúrguer.
const NARROW = '@media (max-width: 820px)';

const s = stylex.create({
  app: { minHeight: '100vh', display: 'flex' },

  sidebar: {
    display: 'flex',
    flexDirection: 'column',
    gap: space.xs,
    width: 236,
    flexShrink: 0,
    boxSizing: 'border-box',
    borderRight: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    padding: space.md,
    position: 'sticky',
    top: 0,
    height: '100vh',
    overflowY: 'auto',
    [NARROW]: {
      position: 'fixed',
      top: 0,
      left: 0,
      bottom: 0,
      height: '100dvh',
      zIndex: 50,
      transform: 'translateX(-100%)',
      transition: 'transform .22s ease',
      boxShadow: colors.shadow,
    },
  },
  sidebarOpen: { [NARROW]: { transform: 'translateX(0)' } },

  brandRow: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    padding: `${space.xs} ${space.sm}`,
    marginBottom: space.sm,
  },
  brand: { fontWeight: 800, fontSize: 16 },

  navCol: { display: 'flex', flexDirection: 'column', gap: space.xs },
  navBtn: {
    border: 'none',
    background: 'transparent',
    textAlign: 'left',
    padding: `${space.sm} ${space.md}`,
    borderRadius: 8,
    cursor: 'pointer',
    fontSize: 14,
    fontWeight: 600,
    color: colors.textMuted,
    width: '100%',
  },
  navActive: { backgroundColor: colors.surfaceAlt, color: colors.text },

  content: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' },
  topbar: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    padding: `${space.sm} ${space.lg}`,
    borderBottom: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    position: 'sticky',
    top: 0,
    zIndex: 10,
    [NARROW]: { padding: `${space.sm} ${space.md}` },
  },
  hamburger: {
    display: 'none',
    alignItems: 'center',
    justifyContent: 'center',
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surfaceAlt,
    color: colors.text,
    borderRadius: 8,
    padding: '6px 10px',
    cursor: 'pointer',
    fontSize: 18,
    lineHeight: 1,
    [NARROW]: { display: 'inline-flex' },
  },
  mobileBrand: { display: 'none', fontWeight: 800, [NARROW]: { display: 'inline' } },
  spacer: { flex: 1 },

  overlay: {
    position: 'fixed',
    inset: 0,
    backgroundColor: 'rgba(0,0,0,.45)',
    zIndex: 40,
  },

  main: {
    padding: space.lg,
    maxWidth: 1040,
    width: '100%',
    margin: '0 auto',
    boxSizing: 'border-box',
    [NARROW]: { padding: space.md },
  },
  center: { minHeight: '100vh', display: 'grid', placeItems: 'center' },
});

type View =
  | 'connect'
  | 'trainings'
  | 'tokens'
  | 'clients'
  | 'users'
  | 'vpn'
  | 'activator'
  | 'security';

export function App() {
  const { user, loading, logout } = useAuth();
  const [view, setView] = useState<View>('connect');
  const [menuOpen, setMenuOpen] = useState(false);
  // navegação adiada pela guarda de saída (ex.: chave não copiada)
  const [pendingLeave, setPendingLeave] = useState<{ msg: string; go: () => void } | null>(null);

  function leave(action: () => void) {
    const msg = leaveGuardMessage();
    if (msg) setPendingLeave({ msg, go: action });
    else action();
  }

  if (loading) {
    return (
      <div {...stylex.props(s.center)}>
        <span {...stylex.props(ui.muted)}>Carregando…</span>
      </div>
    );
  }
  if (!user) return <Login />;

  // Fluxo OAuth: o conector redireciona para cá com ?oauth_authorize=<request_id>.
  const authorizeReq = new URLSearchParams(window.location.search).get(
    'oauth_authorize',
  );
  if (authorizeReq) return <OAuthConsent requestId={authorizeReq} />;

  const isAdmin = user.role === 'admin';
  const adminViews: View[] = ['clients', 'users', 'vpn', 'activator', 'security'];
  const current: View = !isAdmin && adminViews.includes(view) ? 'connect' : view;

  const nav: { id: View; label: string }[] = [
    { id: 'connect', label: 'Conectar' },
    { id: 'trainings', label: 'Documentação' },
    { id: 'tokens', label: 'Meus tokens' },
    ...(isAdmin
      ? ([
          { id: 'clients', label: 'Clientes' },
          { id: 'users', label: 'Usuários' },
          { id: 'vpn', label: 'Redes VPN' },
          { id: 'activator', label: 'Ativador' },
          { id: 'security', label: 'Segurança' },
        ] as { id: View; label: string }[])
      : []),
  ];

  function go(id: View) {
    setMenuOpen(false);
    if (id === current) return;
    leave(() => setView(id));
  }

  return (
    <div {...stylex.props(s.app)}>
      {menuOpen && (
        <div {...stylex.props(s.overlay)} onClick={() => setMenuOpen(false)} />
      )}

      <aside {...stylex.props(s.sidebar, menuOpen && s.sidebarOpen)}>
        <div {...stylex.props(s.brandRow)}>
          <span {...stylex.props(s.brand)}>Sankhya MCP</span>
        </div>
        <nav {...stylex.props(s.navCol)}>
          {nav.map((n) => (
            <button
              key={n.id}
              onClick={() => go(n.id)}
              {...stylex.props(s.navBtn, current === n.id && s.navActive)}
            >
              {n.label}
            </button>
          ))}
        </nav>
      </aside>

      <div {...stylex.props(s.content)}>
        <header {...stylex.props(s.topbar)}>
          <button
            {...stylex.props(s.hamburger)}
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="Abrir menu"
          >
            ☰
          </button>
          <span {...stylex.props(s.mobileBrand)}>Sankhya MCP</span>
          <span {...stylex.props(s.spacer)} />
          <Badge>{user.role}</Badge>
          <span {...stylex.props(ui.muted)}>{user.username}</span>
          <Button variant="ghost" onClick={() => leave(logout)}>
            Sair
          </Button>
        </header>

        <main {...stylex.props(s.main)}>
          {current === 'connect' && <Connect />}
          {current === 'trainings' && <Trainings />}
          {current === 'tokens' && <Tokens />}
          {current === 'clients' && isAdmin && <Clients />}
          {current === 'users' && isAdmin && <Users meId={user.id} />}
          {current === 'vpn' && isAdmin && <VpnNetworks />}
          {current === 'activator' && isAdmin && <Activator />}
          {current === 'security' && isAdmin && <Security />}
        </main>

        <ConfirmDialog
          open={pendingLeave !== null}
          tone="danger"
          title="Sair sem copiar?"
          confirmLabel="Sair mesmo assim"
          onConfirm={() => {
            const next = pendingLeave;
            setPendingLeave(null);
            clearLeaveGuard();
            next?.go();
          }}
          onCancel={() => setPendingLeave(null)}
        >
          <span>{pendingLeave?.msg}</span>
        </ConfirmDialog>
      </div>
    </div>
  );
}
