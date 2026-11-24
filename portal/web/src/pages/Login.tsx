import { useState, type FormEvent } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { useAuth } from '../auth';
import { ApiError } from '../api';
import { Button, Input, Field, Card, Alert, ui } from '../ui';
import { DmMark } from '../brand';

const s = stylex.create({
  wrap: {
    minHeight: '100vh',
    display: 'grid',
    placeItems: 'center',
    padding: space.md,
  },
  box: { width: '100%', maxWidth: 380 },
  title: { fontSize: 22, fontWeight: 800, margin: 0 },
  markRow: { display: 'flex', alignItems: 'center', gap: space.sm, marginBottom: space.md },
  by: { fontSize: 13, fontWeight: 600, color: colors.textMuted },
  sub: { color: colors.textMuted, fontSize: 14, marginTop: 4 },
  help: { color: colors.textMuted, fontSize: 13, lineHeight: 1.5, margin: 0, paddingTop: space.sm, borderTop: `1px solid ${colors.border}` },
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
              <div {...stylex.props(s.markRow)}>
                <DmMark size={40} />
                <span {...stylex.props(s.by)}>DM Tech</span>
              </div>
              <h1 {...stylex.props(s.title)}>Sankhya MCP — Portal</h1>
              <p {...stylex.props(s.sub)}>
                Conecte seu agente de IA ao Sankhya sem colocar senhas do ERP no agente.
              </p>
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
            <p {...stylex.props(s.help)}>
              Ainda não tem acesso? Não há cadastro aberto: as contas são criadas por quem administra
              este portal. Peça um usuário a essa pessoa e diga quais clientes do Sankhya você precisa
              acessar.
            </p>
          </form>
        </Card>
      </div>
    </div>
  );
}
