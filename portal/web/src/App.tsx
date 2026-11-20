import { useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from './tokens.stylex';
import { useAuth } from './auth';
import { Login } from './pages/Login';
import { Clients } from './pages/Clients';
import { Users } from './pages/Users';
import { Tokens } from './pages/Tokens';
import { Button, Badge, ui } from './ui';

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
  nav: { display: 'flex', gap: space.xs, flexWrap: 'wrap' },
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
  spacer: { flex: 1 },
  main: { padding: space.lg, maxWidth: 1000, width: '100%', margin: '0 auto', boxSizing: 'border-box' },
  center: { minHeight: '100vh', display: 'grid', placeItems: 'center' },
});

type View = 'clients' | 'users' | 'tokens';

export function App() {
  const { user, loading, logout } = useAuth();
  const [view, setView] = useState<View>('tokens');

  if (loading) {
    return (
      <div {...stylex.props(s.center)}>
        <span {...stylex.props(ui.muted)}>Carregando…</span>
      </div>
    );
  }
  if (!user) return <Login />;

  const isAdmin = user.role === 'admin';
  const current: View = !isAdmin ? 'tokens' : view;

  const nav: { id: View; label: string }[] = isAdmin
    ? [
        { id: 'clients', label: 'Clientes' },
        { id: 'users', label: 'Usuários' },
        { id: 'tokens', label: 'Meus tokens' },
      ]
    : [{ id: 'tokens', label: 'Meus tokens' }];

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
        {current === 'clients' && isAdmin && <Clients />}
        {current === 'users' && isAdmin && <Users meId={user.id} />}
        {current === 'tokens' && <Tokens />}
      </main>
    </div>
  );
}
