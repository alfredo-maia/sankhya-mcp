import { useState, type FormEvent, type KeyboardEvent } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { useAuth } from '../auth';
import { ApiError } from '../api';
import { Button, Input, Field, Alert, ui } from '../ui';
import { DmMark } from '../brand';

// O cartão de credenciais é sempre grafite (a cor de fundo da DM), nos dois
// temas; no escuro sobe para `authCard` (#161b22) para não sumir na página.
// O consentimento OAuth usa o mesmo cartão. Dentro dele os tokens assumem os valores do tema escuro, para que
// campos, alerta, botão e anel de foco tenham contraste sobre o grafite mesmo
// com a página clara. Valores = coluna escura de tokens.stylex.ts.
export const inkTheme = stylex.createTheme(colors, {
  bg: '#080a0f',
  surface: '#0f131a',
  surfaceAlt: '#161b22',
  border: '#232a35',
  borderStrong: '#6a778b',
  text: '#e8edf3',
  textMuted: '#b0bccc',
  primary: '#4fd1c5',
  primaryText: '#04201d',
  primaryBg: '#0e2624',
  focus: '#4fd1c5',
  disabledBg: '#1b212a',
  disabledText: '#6b7686',
  danger: '#ff6b5e',
  dangerBg: '#33171a',
  warn: '#ff9d00',
  warnBg: '#2e2410',
  placeholder: '#7f8b9c',
  success: '#45d888',
  successBg: '#13291d',
  prod: '#c9372c',
  prodBg: '#3a1916',
  prodInk: '#ff6b5e',
  // o ladrilho do logotipo tem o mesmo grafite do cartão claro
  markRing: '#3d4757',
});
const PHONE = '@media (max-width: 480px)';

const s = stylex.create({
  page: {
    minHeight: '100vh',
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.lg,
    padding: { default: `${space.xl} ${space.md}`, [PHONE]: `${space.md} ${space.md} ${space.lg}` },
    backgroundColor: colors.bg,
    [PHONE]: { justifyContent: 'flex-start' },
  },
  card: {
    width: '100%',
    maxWidth: 400,
    boxSizing: 'border-box',
    backgroundColor: colors.authCard,
    color: colors.text,
    border: `1px solid ${colors.authCardBorder}`,
    borderRadius: 12,
    padding: { default: '28px 32px 32px', [PHONE]: '0 20px 24px' },
  },
  // marca + nome: uma linha compacta no topo do cartão (56px no celular)
  brand: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    minHeight: { default: 0, [PHONE]: 56 },
    marginBottom: { default: space.lg, [PHONE]: space.md },
    paddingBottom: { default: space.md, [PHONE]: 0 },
    borderBottom: `1px solid ${colors.border}`,
    [PHONE]: { marginInline: -20, paddingInline: 20 },
  },
  product: { fontSize: 16, fontWeight: 700, lineHeight: 1.2, margin: 0 },
  by: { fontSize: 13, fontWeight: 600, color: colors.textMuted, lineHeight: 1.2, margin: 0 },
  formTitle: { fontSize: 22, fontWeight: 700, margin: 0, letterSpacing: '-0.01em' },
  labelRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  toggle: { padding: '0 2px', fontSize: 13 },
  toggleOn: { textDecorationLine: 'underline' },
  note: { margin: 0, fontSize: 13, lineHeight: 1.5, color: colors.warn },
  help: { color: colors.textMuted, fontSize: 13, lineHeight: 1.5, margin: 0, paddingTop: space.md, borderTop: `1px solid ${colors.border}` },
  // os três fatos do produto: nota de rodapé discreta, fora do cartão
  facts: {
    listStyle: 'none',
    margin: 0,
    padding: 0,
    width: '100%',
    maxWidth: 400,
    boxSizing: 'border-box',
    // mesma margem do conteúdo do cartão (padding + 1px de borda)
    paddingInline: { default: 33, [PHONE]: 21 },
    display: 'flex',
    flexDirection: 'column',
    gap: space.xs,
    fontSize: 13,
    lineHeight: 1.5,
    color: colors.textMuted,
  },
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
    <main {...stylex.props(s.page)}>
      <div {...stylex.props(inkTheme, s.card)} data-surface="ink">
        <div {...stylex.props(s.brand)}>
          <DmMark size={32} />
          <div>
            <p {...stylex.props(s.product)}>Sankhya MCP</p>
            <p {...stylex.props(s.by)}>DM Tech</p>
          </div>
        </div>
        <form {...stylex.props(ui.stack)} onSubmit={onSubmit} noValidate>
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
      </div>
      <ul {...stylex.props(s.facts)} aria-label="Sobre o Sankhya MCP">
        <li>Senhas ficam no cofre do portal; o agente só recebe a URL do MCP e um token.</li>
        <li>Um token serve a vários clientes, escolhidos dentro da sessão do agente.</li>
        <li>Escrita só com concessão; em produção, o portal pede confirmação antes de liberar.</li>
      </ul>
    </main>
  );
}
