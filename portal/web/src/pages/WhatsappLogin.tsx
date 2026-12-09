import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import * as stylex from '@stylexjs/stylex';
import { api, ApiError, type WaLoginCompany, type WaLoginDone, type WaLoginView } from '../api';
import { envLabel, isProductionEnv } from '../env';

/**
 * Página do link de login enviado no WhatsApp (spec 0002). Pública: o próprio link é a credencial
 * (uso único, 1 h). Abre no celular, com a marca da empresa; a pessoa confirma o usuário do Sankhya
 * e volta para a conversa. A senha só vai ao portal, que confere no Sankhya e descarta.
 *
 * Tema próprio (claro, fixo): quem abre é um usuário da empresa, não do portal; a cor vem do cadastro
 * da empresa e o texto sobre ela é escolhido por contraste.
 */

const INK = '#17202b';
const MUTED = '#4f5b6a';
const LINE = '#d9dee5';
const PAGE = '#f4f6f8';
const DEFAULT_BRAND = '#0d7a71';

/** Cor válida (#rgb/#rrggbb) ou a padrão. */
function brandColor(v: string | null | undefined): string {
  return v && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v) ? v : DEFAULT_BRAND;
}

function luminance(hex: string): number {
  const h = hex.length === 4 ? hex.replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3') : hex;
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Branco ou tinta escura sobre a cor da marca, o que der mais contraste. */
function onBrand(hex: string): string {
  const l = luminance(hex);
  return (1.05) / (l + 0.05) >= (l + 0.05) / 0.06 ? '#ffffff' : INK;
}

const PHONE = '@media (max-width: 480px)';

const s = stylex.create({
  page: {
    minHeight: '100dvh',
    boxSizing: 'border-box',
    backgroundColor: PAGE,
    color: INK,
    // a página tem a marca da empresa e é sempre clara, mesmo com o navegador no tema escuro
    colorScheme: 'light',
    display: 'flex',
    justifyContent: 'center',
    alignItems: { default: 'center', [PHONE]: 'flex-start' },
    padding: { default: '40px 16px', [PHONE]: 0 },
    fontSize: 16,
    lineHeight: 1.5,
    '::selection': { backgroundColor: 'var(--brand)', color: 'var(--on-brand)' },
  },
  card: {
    width: '100%',
    maxWidth: 420,
    boxSizing: 'border-box',
    backgroundColor: '#ffffff',
    borderRadius: { default: 14, [PHONE]: 0 },
    border: { default: `1px solid ${LINE}`, [PHONE]: 'none' },
    boxShadow: { default: '0 12px 32px -12px rgba(23, 32, 43, 0.18)', [PHONE]: 'none' },
    overflow: 'hidden',
    minHeight: { default: 0, [PHONE]: '100dvh' },
  },
  band: {
    backgroundColor: 'var(--brand)',
    color: 'var(--on-brand)',
    padding: '20px 24px',
    display: 'flex',
    alignItems: 'center',
    gap: 14,
  },
  logoWrap: {
    width: 52,
    height: 52,
    flexShrink: 0,
    borderRadius: 12,
    backgroundColor: '#ffffff',
    display: 'grid',
    placeItems: 'center',
    overflow: 'hidden',
  },
  logo: { maxWidth: 44, maxHeight: 44, objectFit: 'contain' },
  initial: { fontWeight: 800, fontSize: 22, color: 'var(--brand)' },
  company: { margin: 0, fontSize: 18, fontWeight: 700, lineHeight: 1.25 },
  sub: { margin: 0, fontSize: 14, opacity: 0.85 },
  body: { padding: '24px', display: 'flex', flexDirection: 'column', gap: 18 },
  title: { margin: 0, fontSize: 22, fontWeight: 700, letterSpacing: '-0.01em', lineHeight: 1.25, textWrap: 'balance' },
  lede: { margin: 0, color: MUTED, fontSize: 15 },
  form: { display: 'flex', flexDirection: 'column', gap: 16 },
  label: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14, fontWeight: 600 },
  input: {
    font: 'inherit',
    fontSize: 16, // evita o zoom do iOS ao focar
    color: INK,
    backgroundColor: '#ffffff',
    border: `1px solid #b9c2cd`,
    borderRadius: 10,
    padding: '12px 14px',
    caretColor: 'var(--brand)',
    outline: { default: 'none' },
    ':focus-visible': { borderColor: 'var(--brand)', boxShadow: '0 0 0 3px color-mix(in srgb, var(--brand) 25%, transparent)' },
    '::placeholder': { color: '#6b7684' },
  },
  choices: { display: 'flex', flexDirection: 'column', gap: 8, border: 'none', margin: 0, padding: 0 },
  legend: { fontSize: 14, fontWeight: 600, marginBottom: 6, padding: 0 },
  choice: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '12px 14px',
    border: `1px solid ${LINE}`,
    borderRadius: 10,
    cursor: 'pointer',
    fontSize: 15,
  },
  choiceOn: { borderColor: 'var(--brand)', backgroundColor: 'color-mix(in srgb, var(--brand) 7%, #ffffff)' },
  radio: { accentColor: 'var(--brand)', width: 18, height: 18, margin: 0 },
  button: {
    font: 'inherit',
    fontSize: 16,
    fontWeight: 700,
    border: 'none',
    borderRadius: 10,
    padding: '14px 18px',
    backgroundColor: 'var(--brand)',
    color: 'var(--on-brand)',
    cursor: { default: 'pointer', ':disabled': 'progress' },
    opacity: { default: 1, ':disabled': 0.7 },
    transition: 'filter 160ms cubic-bezier(0.16, 1, 0.3, 1)',
    filter: { default: 'none', ':hover': 'brightness(0.94)' },
    outline: { default: 'none' },
    ':focus-visible': { boxShadow: `0 0 0 3px #ffffff, 0 0 0 5px var(--brand)` },
  },
  error: {
    margin: 0,
    padding: '12px 14px',
    borderRadius: 10,
    backgroundColor: '#fdecea',
    border: '1px solid #f3b8b1',
    color: '#8a1c12',
    fontSize: 15,
  },
  note: { margin: 0, fontSize: 13, color: MUTED },
  where: {
    margin: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    padding: '10px 14px',
    borderRadius: 10,
    border: `1px solid ${LINE}`,
    backgroundColor: PAGE,
    fontSize: 14,
    color: MUTED,
  },
  whereHost: { color: INK, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 14, overflowWrap: 'anywhere' },
  envTest: { color: '#8a4b00', fontWeight: 700 },
  choiceText: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  choiceSub: { fontSize: 13, color: MUTED, overflowWrap: 'anywhere' },
  done: { display: 'flex', flexDirection: 'column', gap: 12 },
  check: {
    width: 44,
    height: 44,
    borderRadius: '50%',
    backgroundColor: 'color-mix(in srgb, var(--brand) 14%, #ffffff)',
    color: 'var(--brand)',
    display: 'grid',
    placeItems: 'center',
  },
  center: { colorScheme: 'light', minHeight: '100dvh', display: 'grid', placeItems: 'center', backgroundColor: PAGE, color: MUTED, padding: 16 },
});

/** "Homologação · 10.0.0.5:8180": diz em qual Sankhya a pessoa vai entrar. */
const ondeEntra = (c: WaLoginCompany) => [envLabel(c.environment), c.sankhya].filter(Boolean).join(' · ');

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

export function WhatsappLogin({ linkId }: { linkId: string }) {
  const [view, setView] = useState<WaLoginView | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [clientId, setClientId] = useState('');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<WaLoginDone | null>(null);

  useEffect(() => {
    // o id do link sai da barra de endereço (não fica no histórico nem em print de tela)
    window.history.replaceState(null, '', window.location.pathname);
    api
      .waLoginView(linkId)
      .then((v) => {
        setView(v);
        if (v.empresas.length === 1) setClientId(v.empresas[0].id);
      })
      .catch((e) => setGone(e instanceof ApiError ? e.message : 'Não foi possível abrir o link. Tente de novo.'));
  }, [linkId]);

  const company = view?.empresas.find((c) => c.id === clientId) ?? (view?.empresas.length === 1 ? view.empresas[0] : null);
  const brand = brandColor(company?.primaryColor);
  const vars = { '--brand': brand, '--on-brand': onBrand(brand) } as CSSProperties;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!clientId) return setErr('Escolha a empresa.');
    if (!login.trim() || !password) return setErr('Informe o login e a senha do Sankhya.');
    setBusy(true);
    try {
      setDone(await api.waLogin(linkId, { clientId, login: login.trim(), password }));
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : 'Não foi possível falar com o portal. Tente de novo.';
      if (e instanceof ApiError && e.status === 404) setGone(msg);
      else setErr(msg);
    } finally {
      setPassword(''); // a senha nunca fica na tela depois da tentativa
      setBusy(false);
    }
  }

  if (gone) {
    return (
      <main {...stylex.props(s.center)} style={{ ['--brand' as string]: DEFAULT_BRAND } as CSSProperties} data-scheme="light">
        <div {...stylex.props(s.card)}>
          <div {...stylex.props(s.body)}>
            <h1 {...stylex.props(s.title)}>Link expirado</h1>
            <p {...stylex.props(s.lede)}>{gone}</p>
          </div>
        </div>
      </main>
    );
  }
  if (!view) return <main {...stylex.props(s.center)}>Carregando…</main>;

  const portal = view.modo === 'portal';
  // várias empresas e nenhuma escolhida ainda: o cabeçalho mostra todas (sem a marca de uma só)
  const nome = company?.nome ?? view.empresas.map((c) => c.nome).join(' · ');
  return (
    <main {...stylex.props(s.page)} style={vars} data-scheme="light">
      <div {...stylex.props(s.card)}>
        <header {...stylex.props(s.band)}>
          <span {...stylex.props(s.logoWrap)} aria-hidden="true">
            {company?.logoDataUrl ? (
              <img src={company.logoDataUrl} alt="" {...stylex.props(s.logo)} />
            ) : (
              <span {...stylex.props(s.initial)}>{nome.slice(0, 1).toUpperCase()}</span>
            )}
          </span>
          <span>
            <p {...stylex.props(s.company)}>{nome}</p>
            <p {...stylex.props(s.sub)}>{portal ? 'Sankhya MCP · confirmação do usuário' : 'Assistente no WhatsApp'}</p>
          </span>
        </header>

        <div {...stylex.props(s.body)}>
          {done ? (
            <div {...stylex.props(s.done)} role="status">
              <span {...stylex.props(s.check)} aria-hidden="true">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </span>
              {portal ? (
                <>
                  <h1 {...stylex.props(s.title)}>Pronto, usuário confirmado</h1>
                  <p {...stylex.props(s.lede)}>
                    Você entrou como <strong>{done.nomeUsu}</strong> na {done.empresa}. As consultas pelo MCP nesta empresa
                    passam a seguir as permissões desse usuário no Sankhya.
                  </p>
                  <a href="/" {...stylex.props(s.button)}>
                    Voltar ao portal
                  </a>
                </>
              ) : (
                <>
                  <h1 {...stylex.props(s.title)}>Pronto, pode voltar ao WhatsApp</h1>
                  <p {...stylex.props(s.lede)}>
                    Você entrou como <strong>{done.nomeUsu}</strong> na {done.empresa}. Mande sua pergunta na conversa.
                    {done.expiresAt ? ` Este acesso vale até ${fmtDate(done.expiresAt)}; depois o assistente manda um link novo.` : ''}
                  </p>
                </>
              )}
            </div>
          ) : (
            <>
              <h1 {...stylex.props(s.title)}>Entre com seu usuário do Sankhya</h1>
              <p {...stylex.props(s.lede)}>
                {view.pessoa ? `${view.pessoa}, ` : ''}{portal ? 'o MCP' : 'o assistente'} vai mostrar só o que o seu usuário do Sankhya pode ver.
                {view.telefone ? ` Link enviado para ${view.telefone}.` : ''}
              </p>
              {company && (
                <p {...stylex.props(s.where)}>
                  <span>
                    Sankhya da {company.nome} ·{' '}
                    <span {...stylex.props(!isProductionEnv(company.environment) && s.envTest)}>{envLabel(company.environment)}</span>
                  </span>
                  {company.sankhya && <span {...stylex.props(s.whereHost)}>{company.sankhya}</span>}
                </p>
              )}
              <form {...stylex.props(s.form)} onSubmit={submit} noValidate>
                {view.empresas.length > 1 && (
                  <fieldset {...stylex.props(s.choices)}>
                    <legend {...stylex.props(s.legend)}>Empresa</legend>
                    {view.empresas.map((c) => (
                      <label key={c.id} {...stylex.props(s.choice, clientId === c.id && s.choiceOn)}>
                        <input
                          type="radio"
                          name="empresa"
                          value={c.id}
                          checked={clientId === c.id}
                          onChange={() => setClientId(c.id)}
                          {...stylex.props(s.radio)}
                        />
                        <span {...stylex.props(s.choiceText)}>
                          {c.nome}
                          <span {...stylex.props(s.choiceSub)}>{ondeEntra(c)}</span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                )}
                <label {...stylex.props(s.label)}>
                  Login do Sankhya
                  <input
                    {...stylex.props(s.input)}
                    name="login"
                    autoComplete="username"
                    autoCapitalize="characters"
                    spellCheck={false}
                    maxLength={40}
                    value={login}
                    onChange={(e) => setLogin(e.target.value)}
                  />
                </label>
                <label {...stylex.props(s.label)}>
                  Senha do Sankhya
                  <input
                    {...stylex.props(s.input)}
                    type="password"
                    name="password"
                    autoComplete="current-password"
                    maxLength={200}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </label>
                {err && (
                  <p {...stylex.props(s.error)} role="alert">
                    {err}
                  </p>
                )}
                <button type="submit" disabled={busy} {...stylex.props(s.button)}>
                  {busy ? 'Conferindo no Sankhya…' : 'Entrar'}
                </button>
              </form>
              <p {...stylex.props(s.note)}>A senha é conferida no Sankhya e não fica guardada. O link vale uma vez.</p>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
