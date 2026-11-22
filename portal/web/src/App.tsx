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
import { OAuthConsent } from './pages/OAuthConsent';
import { Button, Badge, ui } from './ui';

const MOBILE = '@media (max-width: 640px)';

const s = stylex.create({
  app: { minHeight: '100vh', display: 'flex', flexDirection: 'column' },
  header: {
    display: 'flex',
    alignItems: 'center',
    gap: space.md,
    padding: `${space.sm} ${space.lg}`,
    borderBottom: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    position: 'sticky',
    top: 0,
    zIndex: 10,
    flexWrap: 'wrap',
  },
  brand: { fontWeight: 800, fontSize: 16 },
  nav: {
    display: 'flex',
    gap: space.xs,
    flexWrap: 'wrap',
    [MOBILE]: { order: 3, width: '100%', overflowX: 'auto', flexWrap: 'nowrap' },
  },
  navBtn: {
    border: 'none',
    background: 'transparent',
    padding: `${space.xs} ${space.md}`,
    borderRadius: 8,
    cursor: 'pointer',
    fontSize: 14,
    fontWeight: 600,
    color: colors.textMuted,
  },
  navActive: { backgroundColor: colors.surfaceAlt, color: colors.text },
  spacer: { flex: 1, [MOBILE]: { display: 'none' } },
  main: {
    padding: space.lg,
    maxWidth: 1000,
    width: '100%',
    margin: '0 auto',
    boxSizing: 'border-box',
    [MOBILE]: { padding: space.md },
  },
  center: { minHeight: '100vh', display: 'grid', placeItems: 'center' },
});

type View = 'connect' | 'tokens' | 'clients' | 'users' | 'vpn' | 'security';

export function App() {
  const { user, loading, logout } = useAuth();
  const [view, setView] = useState<View>('connect');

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
  const adminViews: View[] = ['clients', 'users', 'vpn', 'security'];
  const current: View = !isAdmin && adminViews.includes(view) ? 'connect' : view;

  const nav: { id: View; label: string }[] = [
    { id: 'connect', label: 'Conectar' },
    { id: 'tokens', label: 'Meus tokens' },
    ...(isAdmin
      ? ([
          { id: 'clients', label: 'Clientes' },
          { id: 'users', label: 'Usuários' },
          { id: 'vpn', label: 'Redes VPN' },
          { id: 'security', label: 'Segurança' },
        ] as { id: View; label: string }[])
      : []),
  ];

  return (
    <div {...stylex.props(s.app)}>
      <header {...stylex.props(s.header)}>
        <span {...stylex.props(s.brand)}>Sankhya MCP</span>
        <nav {...stylex.props(s.nav)}>
          {nav.map((n) => (
            <button
              key={n.id}
              onClick={() => setView(n.id)}
              {...stylex.props(s.navBtn, current === n.id && s.navActive)}
            >
              {n.label}
            </button>
          ))}
        </nav>
        <span {...stylex.props(s.spacer)} />
        <Badge>{user.role}</Badge>
        <span {...stylex.props(ui.muted)}>{user.username}</span>
        <Button variant="ghost" onClick={logout}>
          Sair
        </Button>
      </header>
      <main {...stylex.props(s.main)}>
        {current === 'connect' && <Connect />}
        {current === 'tokens' && <Tokens />}
        {current === 'clients' && isAdmin && <Clients />}
        {current === 'users' && isAdmin && <Users meId={user.id} />}
        {current === 'vpn' && isAdmin && <VpnNetworks />}
        {current === 'security' && isAdmin && <Security />}
      </main>
    </div>
  );
}
