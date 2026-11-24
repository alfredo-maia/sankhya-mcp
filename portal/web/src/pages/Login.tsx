import { useState, type FormEvent, type KeyboardEvent } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { useAuth } from '../auth';
import { ApiError } from '../api';
import { Button, Input, Field, Alert, ui } from '../ui';
import { DmMark } from '../brand';

// O painel da marca é sempre grafite (a cor de fundo da DM), nos dois temas.
const INK = '#080a0f';
const ON_INK = '#e8edf3';
const ON_INK_MUTED = '#b0bccc';
const ON_INK_LINE = '#232a35';
const NARROW = '@media (max-width: 820px)';
const PHONE = '@media (max-width: 480px)';

const s = stylex.create({
  wrap: {
    minHeight: '100vh',
    display: 'grid',
    gridTemplateColumns: 'minmax(320px, 5fr) 6fr',
    [NARROW]: { gridTemplateColumns: '1fr', gridTemplateRows: 'auto 1fr' },
  },
  brandPane: {
    backgroundColor: INK,
    color: ON_INK,
    padding: 'clamp(24px, 6vw, 72px)',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    gap: space.xl,
    [NARROW]: { padding: `${space.lg} ${space.md}`, gap: space.lg },
  },
  markRow: { display: 'flex', alignItems: 'center', gap: 12 },
  by: { fontSize: 14, fontWeight: 600, color: ON_INK_MUTED },
  title: {
    fontSize: 'clamp(32px, 4vw, 48px)',
    fontWeight: 800,
    letterSpacing: '-0.03em',
    lineHeight: 1.05,
    margin: 0,
    maxWidth: '12ch',
  },
  pitch: { margin: '12px 0 0', fontSize: 16, lineHeight: 1.5, color: ON_INK_MUTED, maxWidth: '40ch' },
  // tablet: lista compacta; celular: some, para o formulário ficar à vista
  facts: { listStyle: 'none', margin: 0, padding: 0, maxWidth: '44ch', [PHONE]: { display: 'none' } },
  fact: {
    padding: { default: '14px 0', [NARROW]: '8px 0' },
    borderTop: `1px solid ${ON_INK_LINE}`,
    fontSize: { default: 14, [NARROW]: 13 },
    lineHeight: 1.5,
    color: ON_INK_MUTED,
  },
  factLead: { color: ON_INK, fontWeight: 700 },
  formPane: {
    display: 'flex',
    alignItems: 'center',
    padding: 'clamp(24px, 6vw, 72px)',
    backgroundColor: colors.bg,
    [NARROW]: { alignItems: 'flex-start', padding: `${space.lg} ${space.md}` },
  },
  form: { width: '100%', maxWidth: 360 },
  formTitle: { fontSize: 22, fontWeight: 700, margin: 0, letterSpacing: '-0.01em' },
  labelRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  toggle: { padding: '0 2px', fontSize: 13 },
  toggleOn: { textDecorationLine: 'underline' },
  note: { margin: 0, fontSize: 13, lineHeight: 1.5, color: colors.warn },
  help: { color: colors.textMuted, fontSize: 13, lineHeight: 1.5, margin: 0, paddingTop: space.md, borderTop: `1px solid ${colors.border}` },
});

export function Login() {
  const { login } = useAuth();
  const [username, setU] = useState('');
  const [password, setP] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);

  // o aviso some sozinho quando os dois campos são preenchidos
  const userEmpty = missing && !username.trim();
  const passEmpty = missing && !password;

  function onPassKey(e: KeyboardEvent<HTMLInputElement>) {
    setCaps(e.getModifierState('CapsLock'));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    // campos vazios: avisa aqui mesmo, sem ir ao servidor
    if (!username.trim() || !password) {
      setMissing(true);
      document.getElementById(username.trim() ? 'login-password' : 'login-username')?.focus();
      return;
    }
    setMissing(false);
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
      <section {...stylex.props(s.brandPane)} aria-label="Sankhya MCP">
        <div {...stylex.props(s.markRow)}>
          <DmMark size={44} />
          <span {...stylex.props(s.by)}>DM Tech</span>
        </div>
        <div>
          <p {...stylex.props(s.title)} role="heading" aria-level={2}>Sankhya MCP</p>
          <p {...stylex.props(s.pitch)}>
            Seu agente de IA consultando e alterando o Sankhya, sem levar as senhas do ERP junto.
          </p>
        </div>
        <ul {...stylex.props(s.facts)}>
          <li {...stylex.props(s.fact)}>
            <span {...stylex.props(s.factLead)}>Senhas ficam no cofre do portal.</span> O agente só
            recebe a URL do MCP e um token.
          </li>
          <li {...stylex.props(s.fact)}>
            <span {...stylex.props(s.factLead)}>Um token, vários clientes.</span> Você escolhe o
            cliente dentro da sessão do agente.
          </li>
          <li {...stylex.props(s.fact)}>
            <span {...stylex.props(s.factLead)}>Escrita só com concessão.</span> Em produção, o
            portal pede confirmação antes de liberar.
          </li>
        </ul>
      </section>

      <main {...stylex.props(s.formPane)}>
        <form {...stylex.props(ui.stack, s.form)} onSubmit={onSubmit} noValidate>
          <h1 {...stylex.props(s.formTitle)}>Entrar no portal</h1>
          {err && <Alert kind="err">{err}</Alert>}
          {(userEmpty || passEmpty) && (
            <Alert kind="err">
              <span id="login-missing">Informe usuário e senha.</span>
            </Alert>
          )}
          <Field label="Usuário">
            <Input
              id="login-username"
              value={username}
              onChange={(e) => setU(e.target.value)}
              autoFocus
              autoComplete="username"
              required
              aria-invalid={userEmpty || undefined}
              aria-describedby={userEmpty ? 'login-missing' : undefined}
            />
          </Field>
          <div {...stylex.props(ui.field)}>
            <div {...stylex.props(s.labelRow)}>
              <label htmlFor="login-password" {...stylex.props(ui.label)}>
                Senha
              </label>
              <button
                type="button"
                {...stylex.props(ui.textAction, s.toggle, show && s.toggleOn)}
                aria-pressed={show}
                aria-controls="login-password"
                onClick={() => setShow((v) => !v)}
              >
                Mostrar
              </button>
            </div>
            <Input
              id="login-password"
              type={show ? 'text' : 'password'}
              value={password}
              onChange={(e) => setP(e.target.value)}
              onKeyDown={onPassKey}
              onKeyUp={onPassKey}
              onBlur={() => setCaps(false)}
              autoComplete="current-password"
              required
              aria-invalid={passEmpty || undefined}
              aria-describedby={
                [passEmpty && 'login-missing', caps && 'login-caps'].filter(Boolean).join(' ') ||
                undefined
              }
            />
            {caps && (
              <p id="login-caps" {...stylex.props(s.note)} role="status">
                Caps Lock está ativado.
              </p>
            )}
          </div>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Entrando…' : 'Entrar'}
          </Button>
          <p {...stylex.props(s.help)}>
            Ainda não tem acesso? Não há cadastro aberto: as contas são criadas por quem administra
            este portal. Peça um usuário a essa pessoa e diga quais clientes do Sankhya você precisa
            acessar.
          </p>
        </form>
      </main>
    </div>
  );
}
