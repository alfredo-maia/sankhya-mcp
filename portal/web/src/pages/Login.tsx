import { useState, type FormEvent } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { useAuth } from '../auth';
import { ApiError } from '../api';
import { Button, Input, Field, Card, Alert, ui } from '../ui';

const s = stylex.create({
  wrap: {
    minHeight: '100vh',
    display: 'grid',
    placeItems: 'center',
    padding: space.md,
  },
  box: { width: '100%', maxWidth: 380 },
  title: { fontSize: 22, fontWeight: 800, margin: 0 },
  sub: { color: colors.textMuted, fontSize: 14, marginTop: 4 },
});

export function Login() {
  const { login } = useAuth();
  const [username, setU] = useState('');
  const [password, setP] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await login(username.trim(), password);
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : 'Falha ao entrar');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div {...stylex.props(s.wrap)}>
      <div {...stylex.props(s.box)}>
        <Card>
          <form {...stylex.props(ui.stack)} onSubmit={onSubmit}>
            <div>
              <h1 {...stylex.props(s.title)}>Sankhya MCP — Portal</h1>
              <p {...stylex.props(s.sub)}>Entre com seu usuário e senha.</p>
            </div>
            {err && <Alert kind="err">{err}</Alert>}
            <Field label="Usuário">
              <Input
                value={username}
                onChange={(e) => setU(e.target.value)}
                autoFocus
                autoComplete="username"
              />
            </Field>
            <Field label="Senha">
              <Input
                type="password"
                value={password}
                onChange={(e) => setP(e.target.value)}
                autoComplete="current-password"
              />
            </Field>
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? 'Entrando…' : 'Entrar'}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
