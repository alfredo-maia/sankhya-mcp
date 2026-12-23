import { useState, type FormEvent, type KeyboardEvent } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, fonts, space } from '../tokens.stylex';
import { useAuth } from '../auth';
import { api, ApiError, type LoginResult, type LoginStep, type MfaSetup } from '../api';
import { Button, Input, Field, Alert, CopyButton, ui } from '../ui';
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
  // 2FA
  lede: { margin: 0, fontSize: 14, lineHeight: 1.55, color: colors.textMuted },
  steps: { margin: 0, paddingLeft: 20, fontSize: 14, lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: 4 },
  qrRow: { display: 'flex', justifyContent: 'center' },
  // o QR precisa de fundo branco para os leitores, nos dois temas
  qr: { display: 'block', width: 184, height: 184, padding: 8, backgroundColor: '#fff', borderRadius: 8 },
  secret: {
    fontFamily: fonts.mono,
    fontSize: 13,
    letterSpacing: '0.04em',
    wordBreak: 'break-all',
    margin: 0,
    padding: `${space.sm} ${space.md}`,
    borderRadius: 8,
    backgroundColor: colors.surfaceAlt,
    border: `1px solid ${colors.border}`,
  },
  codes: {
    listStyle: 'none',
    margin: 0,
    padding: `${space.sm} ${space.md}`,
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    gap: `6px ${space.md}`,
    fontFamily: fonts.mono,
    fontSize: 14,
    letterSpacing: '0.03em',
    borderRadius: 8,
    backgroundColor: colors.surfaceAlt,
    border: `1px solid ${colors.border}`,
  },
  check: { display: 'flex', gap: space.sm, alignItems: 'flex-start', fontSize: 14, lineHeight: 1.5 },
  back: { alignSelf: 'center', fontSize: 13 },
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
  const { complete, expired } = useAuth();
  const [username, setU] = useState('');
  const [password, setP] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  // 2ª etapa (2FA)
  const [step, setStep] = useState<LoginStep | null>(null);
  const [setup, setSetup] = useState<MfaSetup | null>(null);
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [recovery, setRecovery] = useState<{ codes: string[]; res: LoginResult } | null>(null);
  const [saved, setSaved] = useState(false);

  // o aviso some sozinho quando os dois campos são preenchidos
  const userEmpty = missing && !username.trim();
  const passEmpty = missing && !password;

  function onPassKey(e: KeyboardEvent<HTMLInputElement>) {
    setCaps(e.getModifierState('CapsLock'));
  }

  function restart(message: string | null = null) {
    setStep(null);
    setSetup(null);
    setCode('');
    setUseRecovery(false);
    setRecovery(null);
    setSaved(false);
    setP('');
    setErr(message);
  }

  /** Erro da 2ª etapa: se o token curto expirou, volta para usuário e senha. */
  function stepError(e2: unknown) {
    const msg = e2 instanceof ApiError ? e2.message : 'Falha ao verificar o código';
    if (e2 instanceof ApiError && e2.status === 401 && /expirou|inválido/i.test(msg)) restart(msg);
    else setErr(msg);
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
      const st = await api.login(username.trim(), password);
      if (st.mfa === 'setup') setSetup(await api.mfaSetup(st.mfaToken));
      setStep(st);
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : 'Falha ao entrar');
    } finally {
      setBusy(false);
    }
  }

  async function onCode(e: FormEvent) {
    e.preventDefault();
    if (!step) return;
    setErr(null);
    const typed = code.trim();
    if (!typed) {
      setErr(useRecovery ? 'Digite um código de recuperação.' : 'Digite o código de 6 dígitos do aplicativo.');
      return;
    }
    setBusy(true);
    try {
      if (step.mfa === 'setup') {
        const r = await api.mfaEnable(step.mfaToken, typed);
        setRecovery({ codes: r.recoveryCodes, res: r });
      } else {
        complete(await api.mfaVerify(step.mfaToken, useRecovery ? { recoveryCode: typed } : { code: typed }));
      }
    } catch (e2) {
      stepError(e2);
    } finally {
      setBusy(false);
    }
  }

  const header = (
    <div {...stylex.props(s.brand)}>
      <DmMark size={32} />
      <div>
        <p {...stylex.props(s.product)}>Sankhya MCP</p>
        <p {...stylex.props(s.by)}>DM Tech</p>
      </div>
    </div>
  );

  const codeField = (
    <Field label={useRecovery ? 'Código de recuperação' : 'Código do aplicativo'}>
      <Input
        id="login-code"
        value={code}
        onChange={(e) => setCode(useRecovery ? e.target.value : e.target.value.replace(/[^\d\s]/g, '').slice(0, 7))}
        inputMode={useRecovery ? 'text' : 'numeric'}
        autoComplete="one-time-code"
        autoFocus
        mono
        placeholder={useRecovery ? 'XXXXX-XXXXX' : '000000'}
        spellCheck={false}
      />
    </Field>
  );

  let content: JSX.Element;
  if (recovery) {
    const text = recovery.codes.join('\n');
    content = (
      <div {...stylex.props(ui.stack)}>
        <h1 {...stylex.props(s.formTitle)}>Guarde os códigos de recuperação</h1>
        <p {...stylex.props(s.lede)}>
          Se perder o celular, cada código abaixo permite entrar <strong>uma vez</strong> no lugar do
          aplicativo. Eles não aparecem de novo: guarde num gerenciador de senhas ou num lugar seguro.
        </p>
        <ul {...stylex.props(s.codes)} aria-label="Códigos de recuperação">
          {recovery.codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <CopyButton value={text} label="Copiar códigos" />
        <label {...stylex.props(s.check)}>
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
          <span>Guardei os códigos em um lugar seguro.</span>
        </label>
        <Button type="button" variant="primary" disabled={!saved} onClick={() => complete(recovery.res)}>
          Entrar no portal
        </Button>
      </div>
    );
  } else if (step?.mfa === 'setup' && setup) {
    content = (
      <form {...stylex.props(ui.stack)} onSubmit={onCode} noValidate>
        <h1 {...stylex.props(s.formTitle)}>Proteja sua conta</h1>
        {err && <Alert kind="err">{err}</Alert>}
        <p {...stylex.props(s.lede)}>
          O portal exige verificação em duas etapas. Configure uma vez, com um aplicativo autenticador
          no celular (Google Authenticator, Microsoft Authenticator, Authy ou 1Password).
        </p>
        <ol {...stylex.props(s.steps)}>
          <li>No aplicativo, adicione uma conta e leia o QR Code.</li>
          <li>Digite abaixo o código de 6 dígitos que aparecer.</li>
        </ol>
        <div {...stylex.props(s.qrRow)}>
          <img src={setup.qrDataUrl} alt="QR Code para o aplicativo autenticador" {...stylex.props(s.qr)} />
        </div>
        <Field label="Sem câmera? Digite esta chave no aplicativo">
          <p {...stylex.props(s.secret)}>{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</p>
        </Field>
        {codeField}
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? 'Confirmando…' : 'Confirmar e continuar'}
        </Button>
        <button type="button" {...stylex.props(ui.textAction, s.back)} onClick={() => restart()}>
          Voltar
        </button>
      </form>
    );
  } else if (step?.mfa === 'verify') {
    content = (
      <form {...stylex.props(ui.stack)} onSubmit={onCode} noValidate>
        <h1 {...stylex.props(s.formTitle)}>Verificação em duas etapas</h1>
        {err && <Alert kind="err">{err}</Alert>}
        <p {...stylex.props(s.lede)}>
          {useRecovery
            ? 'Digite um dos códigos de recuperação que você guardou. Cada um vale uma vez.'
            : 'Abra o aplicativo autenticador e digite o código de 6 dígitos do Sankhya MCP.'}
        </p>
        {codeField}
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? 'Verificando…' : 'Entrar'}
        </Button>
        <button
          type="button"
          {...stylex.props(ui.textAction, s.back)}
          onClick={() => {
            setUseRecovery((v) => !v);
            setCode('');
            setErr(null);
          }}
        >
          {useRecovery ? 'Usar o código do aplicativo' : 'Perdi o celular: usar código de recuperação'}
        </button>
        <button type="button" {...stylex.props(ui.textAction, s.back)} onClick={() => restart()}>
          Voltar
        </button>
      </form>
    );
  } else {
    content = (
      <form {...stylex.props(ui.stack)} onSubmit={onSubmit} noValidate>
        <h1 {...stylex.props(s.formTitle)}>Entrar no portal</h1>
        {expired && !err && <Alert kind="warn">Sua sessão expirou. Entre de novo para continuar.</Alert>}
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
    );
  }

  return (
    <main {...stylex.props(s.page)}>
      <div {...stylex.props(inkTheme, s.card)} data-surface="ink">
        {header}
        {content}
      </div>
      <ul {...stylex.props(s.facts)} aria-label="Sobre o Sankhya MCP">
        <li>Senhas ficam no cofre do portal; o agente só recebe a URL do MCP e um token.</li>
        <li>Um token serve a vários clientes, escolhidos dentro da sessão do agente.</li>
        <li>Escrita só com concessão; em produção, o portal pede confirmação antes de liberar.</li>
      </ul>
    </main>
  );
}
