import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from './tokens.stylex';
import { useAuth } from './auth';
import { api, type SankhyaStatus } from './api';
import { Login } from './pages/Login';
import { Clients } from './pages/Clients';
import { Integracoes } from './pages/Integracoes';
import { Users } from './pages/Users';
import { Tokens } from './pages/Tokens';
import { Connect } from './pages/Connect';
import { Security } from './pages/Security';
import { ConfirmAccess } from './pages/ConfirmAccess';
import { VpnNetworks } from './pages/VpnNetworks';
import { Activator } from './pages/Activator';
import { Trainings } from './pages/Trainings';
import { OAuthConsent } from './pages/OAuthConsent';
import { WhatsappLogin } from './pages/WhatsappLogin';
import { ConfirmSankhya, SANKHYA_LATER_KEY } from './pages/ConfirmSankhya';
import { Consultas } from './pages/Consultas';
import { ConfirmDialog, Icon, roleLabel, ui, useDialog } from './ui';
import { clearLeaveGuard, leaveGuardMessage } from './leave-guard';
import { administra } from './perfil';
import { DmMark } from './brand';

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
    backgroundColor: { default: colors.bg, [NARROW]: colors.surface },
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
      // fechada, sai também da ordem de foco (não só da tela)
      visibility: 'hidden',
      transition: 'transform .22s ease, visibility .22s',
      boxShadow: colors.shadow,
    },
  },
  // ao abrir, visible vale já no 1º quadro (sem transição de visibility), senão
  // o foco inicial na gaveta falha
  sidebarOpen: {
    [NARROW]: { transform: 'translateX(0)', visibility: 'visible', transition: 'transform .22s ease' },
  },

  brandRow: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    padding: `${space.xs} ${space.sm}`,
    marginBottom: space.sm,
  },
  brand: { display: 'flex', flexDirection: 'column', lineHeight: 1.2, minWidth: 0 },
  // fechar a gaveta por dentro dela (só no celular)
  drawerClose: {
    display: 'none',
    marginLeft: 'auto',
    // encosta na borda da gaveta (come o recuo da linha da marca)
    marginRight: -8,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    width: 36,
    height: 36,
    border: 'none',
    borderRadius: 8,
    backgroundColor: { default: 'transparent', ':hover': colors.surfaceAlt },
    color: colors.text,
    cursor: 'pointer',
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: -2,
    [NARROW]: { display: 'inline-flex' },
  },
  brandName: { fontWeight: 800, fontSize: 16, letterSpacing: '-0.01em', whiteSpace: 'nowrap' },
  brandBy: { fontSize: 12, color: colors.textMuted },

  navCol: { display: 'flex', flexDirection: 'column', gap: space.lg },
  navGroup: { display: 'flex', flexDirection: 'column', gap: 2, margin: 0, padding: 0, listStyle: 'none' },
  navGroupLabel: {
    fontSize: 12,
    fontWeight: 700,
    color: colors.textMuted,
    padding: `0 ${space.md}`,
    marginBottom: space.xs,
  },
  navBtn: {
    display: 'block',
    boxSizing: 'border-box',
    textDecoration: 'none',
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
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: -2,
    backgroundColor: { default: 'transparent', ':hover': colors.surfaceAlt },
  },
  // ativo: fundo neutro + texto cheio; a cor da marca fica para ações
  navActive: {
    backgroundColor: { default: colors.surfaceAlt, ':hover': colors.surfaceAlt },
    color: colors.text,
    fontWeight: 700,
  },

  // pé da barra lateral: quem está logado e Sair
  userFoot: {
    marginTop: 'auto',
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    paddingTop: space.md,
    borderTop: `1px solid ${colors.border}`,
  },
  avatar: {
    width: 32,
    height: 32,
    flexShrink: 0,
    borderRadius: 8,
    display: 'grid',
    placeItems: 'center',
    backgroundColor: colors.surfaceAlt,
    border: `1px solid ${colors.border}`,
    fontWeight: 700,
    fontSize: 14,
    textTransform: 'uppercase',
  },
  userMeta: { display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1, lineHeight: 1.3 },
  userRole: { fontSize: 12, color: colors.textMuted },

  content: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' },
  // a barra de cima só existe no celular (menu + marca)
  topbar: {
    display: { default: 'none', [NARROW]: 'flex' },
    alignItems: 'center',
    gap: space.sm,
    padding: `${space.sm} ${space.lg}`,
    borderBottom: `1px solid ${colors.border}`,
    backgroundColor: colors.bg,
    position: 'sticky',
    top: 0,
    zIndex: 10,
    [NARROW]: { padding: `${space.sm} ${space.md}` },
  },
  hamburger: {
    display: 'none',
    alignItems: 'center',
    justifyContent: 'center',
    border: `1px solid ${colors.borderStrong}`,
    backgroundColor: colors.surfaceAlt,
    color: colors.text,
    borderRadius: 8,
    width: 40,
    height: 40,
    cursor: 'pointer',
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
    [NARROW]: { display: 'inline-flex' },
  },
  hamburgerIcon: { width: 18, height: 18 },
  mobileBrand: {
    display: 'none',
    fontWeight: 800,
    [NARROW]: { display: 'inline-flex', alignItems: 'center', gap: space.sm },
  },
  // nome inteiro, quebrando nos pontos (ou onde precisar) em vez de reticências
  userName: {
    fontSize: 13,
    fontWeight: 600,
    overflowWrap: 'anywhere',
  },
  logout: { flexShrink: 0, alignSelf: 'center' },

  overlay: {
    position: 'fixed',
    inset: 0,
    backgroundColor: colors.overlay,
    zIndex: 40,
  },

  // "Pular para o conteúdo": primeiro Tab da página; fora da tela até ter foco
  skip: {
    position: 'fixed',
    top: space.sm,
    left: space.sm,
    zIndex: 60,
    padding: `${space.sm} ${space.md}`,
    borderRadius: 8,
    fontSize: 14,
    fontWeight: 600,
    textDecoration: 'none',
    backgroundColor: colors.primary,
    color: colors.primaryText,
    boxShadow: colors.shadow,
    transform: { default: 'translateY(calc(-100% - 16px))', ':focus': 'none' },
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
  },
  main: {
    padding: space.lg,
    // recebe foco (tabIndex -1) só como alvo do salto; sem anel em volta da página
    outline: 'none',
    width: '100%',
    boxSizing: 'border-box',
    // coluna centrada no espaço de conteúdo: a sobra fica igual dos dois lados,
    // em vez de um bloco vazio só à direita.
    marginInline: 'auto',
    [NARROW]: { padding: space.md },
  },
  // Largura por tipo de tela, centrada no espaço de conteúdo:
  // tabelas ganham espaço, formulários e texto mantêm uma medida legível.
  // Intermediária: formulários com 2 colunas ou mídia (os textos internos já
  // têm medida própria de ~68ch, então a leitura segue protegida).
  mainData: { maxWidth: 1280 },
  mainWide: { maxWidth: 1080 },
  mainProse: { maxWidth: 880 },
  center: { minHeight: '100vh', display: 'grid', placeItems: 'center' },
});

type View =
  | 'connect'
  | 'trainings'
  | 'tokens'
  | 'consultas'
  | 'clients'
  | 'integracoes'
  | 'users'
  | 'vpn'
  | 'activator'
  | 'security';

// Telas de tabela ficam mais largas; as de formulário e texto, mais estreitas.
const DATA_VIEWS: View[] = ['consultas', 'clients', 'integracoes', 'security', 'users', 'tokens', 'vpn'];
// Formulários com 2 colunas ou mídia: faixa intermediária entre dados e prosa.
const WIDE_VIEWS: View[] = ['connect', 'trainings'];

// Rotas por hash: F5 mantém a tela, Voltar funciona e dá para mandar o link.
// Hash (e não path) para não depender de fallback no nginx nem colidir com
// ?oauth_authorize do fluxo OAuth.
const ROUTES: Record<View, string> = {
  connect: 'conectar',
  trainings: 'documentacao',
  tokens: 'tokens',
  consultas: 'consultas',
  clients: 'clientes',
  integracoes: 'integracoes',
  users: 'usuarios',
  vpn: 'vpn',
  activator: 'ativador',
  security: 'seguranca',
};

function viewFromHash(): View {
  const slug = window.location.hash.replace(/^#\/?/, '').split('/')[0];
  const hit = (Object.keys(ROUTES) as View[]).find((v) => ROUTES[v] === slug);
  return hit ?? 'connect';
}

// Leva o foco ao título da tela (ou ao <main>), sem rolar nem mostrar anel:
// o leitor de tela anuncia a página nova e o próximo Tab começa no conteúdo.
function focusContent() {
  const main = document.getElementById('conteudo');
  if (!main) return;
  const h1 = main.querySelector<HTMLElement>('h1');
  const target = h1 ?? main;
  if (h1 && !h1.hasAttribute('tabindex')) {
    h1.setAttribute('tabindex', '-1');
    h1.style.outline = 'none';
  }
  target.focus({ preventScroll: true });
}


export function App() {
  const { user, loading, logout } = useAuth();
  // link de login enviado no WhatsApp (?entrar=<id>): página pública, lida uma vez (a página limpa a URL)
  const [waLink] = useState(() => new URLSearchParams(window.location.search).get('entrar'));
  // usuário do Sankhya confirmado por empresa (MCP normal); "Agora não" vale até fechar o navegador
  const [sankhya, setSankhya] = useState<SankhyaStatus | null>(null);
  const [sankhyaLater, setSankhyaLater] = useState(() => {
    try {
      return sessionStorage.getItem(SANKHYA_LATER_KEY) === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!user || waLink) return;
    let vivo = true;
    api
      .sankhyaStatus()
      .then((r) => vivo && setSankhya(r))
      .catch(() => vivo && setSankhya(null)); // falha não trava o portal; o MCP segue recusando sem vínculo
    return () => {
      vivo = false;
    };
  }, [user, waLink]);
  const [view, setView] = useState<View>(viewFromHash);
  const [menuOpen, setMenuOpen] = useState(false);
  const viewRef = useRef(view);
  viewRef.current = view;
  // navegação adiada pela guarda de saída (ex.: chave não copiada)
  const [pendingLeave, setPendingLeave] = useState<{ msg: string; go: () => void } | null>(null);

  function leave(action: () => void) {
    const msg = leaveGuardMessage();
    if (msg) setPendingLeave({ msg, go: action });
    else action();
  }

  // Voltar/Avançar do navegador e links com hash. Com algo a perder na tela
  // (guarda de saída), devolve a URL e pergunta antes de trocar.
  useEffect(() => {
    const onHash = () => {
      const next = viewFromHash();
      const prev = viewRef.current;
      if (next === prev) return;
      const msg = leaveGuardMessage();
      if (msg) {
        history.replaceState(null, '', `#/${ROUTES[prev]}`);
        setPendingLeave({ msg, go: () => (window.location.hash = `/${ROUTES[next]}`) });
        return;
      }
      setView(next);
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // gaveta do celular: foco vai para o link da tela atual, Tab fica preso no
  // menu, Esc fecha e o foco volta para o botão do menu (mesma lógica dos diálogos)
  const asideRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // conteúdo atrás da gaveta fica inerte (layout effect: sai antes do foco voltar
  // ao botão do menu, que mora nesse conteúdo)
  useLayoutEffect(() => {
    contentRef.current?.toggleAttribute('inert', menuOpen);
  }, [menuOpen]);
  // troca de tela (hash): foco no título da nova tela, não no topo do menu.
  // Pula a 1ª renderização (abrir o portal não rouba o foco).
  const firstView = useRef(true);
  useEffect(() => {
    if (firstView.current) {
      firstView.current = false;
      return;
    }
    // depois que a tela nova pintou (o h1 já existe)
    const id = requestAnimationFrame(focusContent);
    return () => cancelAnimationFrame(id);
  }, [view]);
  useDialog(menuOpen, asideRef, () => setMenuOpen(false), undefined, 'nav a[aria-current="page"]');
  // ao alargar a janela com a gaveta aberta, fecha (no desktop o conteúdo nunca fica inerte)
  useEffect(() => {
    if (!menuOpen) return;
    const mq = window.matchMedia('(max-width: 820px)');
    const onChange = () => {
      if (!mq.matches) setMenuOpen(false);
    };
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [menuOpen]);

  // antes do login do portal: quem abre é um usuário da empresa, sem conta no portal
  if (waLink) return <WhatsappLogin linkId={waLink} />;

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

  // Rede nova (F5): o agente devolveu o link ?confirmar_acesso=<id>; vale depois do login.
  const accessReq = new URLSearchParams(window.location.search).get('confirmar_acesso');
  if (accessReq) return <ConfirmAccess challengeId={accessReq} />;

  // depois do login: confirmar o usuário do Sankhya das empresas pendentes (MCP segue as permissões dele)
  if (sankhya && sankhya.pendentes.length > 0 && !sankhyaLater) {
    return (
      <ConfirmSankhya
        status={sankhya}
        onLater={() => {
          try {
            sessionStorage.setItem(SANKHYA_LATER_KEY, '1');
          } catch {
            /* sem storage: vale só nesta tela */
          }
          setSankhyaLater(true);
        }}
      />
    );
  }

  const admin = administra(user.role);
  const adminViews: View[] = ['clients', 'integracoes', 'users', 'vpn', 'activator', 'security'];
  const current: View = !admin && adminViews.includes(view) ? 'connect' : view;

  // "Meu acesso" (todo usuário) separado de "Administração" (administrador e gerente).
  const groups: { label: string; items: { id: View; label: string }[] }[] = [
    {
      label: 'Meu acesso',
      items: [
        { id: 'connect', label: 'Conectar' },
        { id: 'tokens', label: 'Meus tokens' },
        { id: 'consultas', label: 'Consultas' },
        { id: 'trainings', label: 'Documentação' },
      ],
    },
    ...(admin
      ? [
          {
            label: 'Administração',
            items: [
              { id: 'clients' as View, label: 'Clientes' },
              { id: 'integracoes' as View, label: 'Integrações' },
              { id: 'users' as View, label: 'Usuários' },
              { id: 'vpn' as View, label: 'Redes VPN' },
              { id: 'activator' as View, label: 'Ativador' },
              { id: 'security' as View, label: 'Segurança' },
            ],
          },
        ]
      : []),
  ];

  function go(id: View) {
    setMenuOpen(false);
    if (id === current) return;
    // muda o hash; o listener troca a tela (e aplica a guarda de saída)
    leave(() => {
      clearLeaveGuard();
      window.location.hash = `/${ROUTES[id]}`;
    });
  }

  return (
    <div {...stylex.props(s.app)}>
      <a
        href="#conteudo"
        onClick={(e) => {
          // o hash é a rota: não deixa "#conteudo" trocar de tela
          e.preventDefault();
          focusContent();
        }}
        {...stylex.props(s.skip)}
      >
        Pular para o conteúdo
      </a>
      {menuOpen && (
        <div {...stylex.props(s.overlay)} onClick={() => setMenuOpen(false)} />
      )}

      <aside ref={asideRef} {...stylex.props(s.sidebar, menuOpen && s.sidebarOpen)}>
        <div {...stylex.props(s.brandRow)}>
          <DmMark size={32} />
          <span {...stylex.props(s.brand)}>
            <span {...stylex.props(s.brandName)}>Sankhya MCP</span>
            <span {...stylex.props(s.brandBy)}>DM Tech</span>
          </span>
          <button
            type="button"
            {...stylex.props(s.drawerClose)}
            onClick={() => setMenuOpen(false)}
            aria-label="Fechar menu"
          >
            <Icon name="x" size={18} />
          </button>
        </div>
        <nav {...stylex.props(s.navCol)} aria-label="Navegação principal">
          {groups.map((g) => (
            <div key={g.label}>
              <div {...stylex.props(s.navGroupLabel)} id={`nav-${g.label}`}>
                {g.label}
              </div>
              <ul {...stylex.props(s.navGroup)} aria-labelledby={`nav-${g.label}`}>
                {g.items.map((n) => (
                  <li key={n.id}>
                    <a
                      href={`#/${ROUTES[n.id]}`}
                      onClick={(e) => {
                        e.preventDefault();
                        go(n.id);
                      }}
                      aria-current={current === n.id ? 'page' : undefined}
                      {...stylex.props(s.navBtn, current === n.id && s.navActive)}
                    >
                      {n.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div {...stylex.props(s.userFoot)}>
          <span {...stylex.props(s.avatar)} aria-hidden="true">
            {(user.name || user.username).trim().charAt(0)}
          </span>
          <span {...stylex.props(s.userMeta)}>
            <span {...stylex.props(s.userName)} title={user.username}>
              {user.username.split('.').map((part, i) =>
                i === 0 ? part : [<wbr key={i} />, `.${part}`],
              )}
            </span>
            <span {...stylex.props(s.userRole)}>{roleLabel(user.role)}</span>
          </span>
          <button
            type="button"
            {...stylex.props(ui.textAction, s.logout)}
            onClick={() => leave(logout)}
          >
            Sair
          </button>
        </div>
      </aside>

      <div
        {...stylex.props(s.content)}
        ref={contentRef}
        aria-hidden={menuOpen ? true : undefined}
      >
        <header {...stylex.props(s.topbar)}>
          <button
            {...stylex.props(s.hamburger)}
            onClick={() => setMenuOpen((v) => !v)}
            aria-label={menuOpen ? 'Fechar menu' : 'Abrir menu'}
            aria-expanded={menuOpen}
          >
            <svg viewBox="0 0 18 18" aria-hidden="true" {...stylex.props(s.hamburgerIcon)}>
              <path
                d="M2.5 4.5h13M2.5 9h13M2.5 13.5h13"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </button>
          <span {...stylex.props(s.mobileBrand)}>
            <DmMark size={24} />
            Sankhya MCP
          </span>
        </header>

        <main
          id="conteudo"
          tabIndex={-1}
          {...stylex.props(
            s.main,
            DATA_VIEWS.includes(current)
              ? s.mainData
              : WIDE_VIEWS.includes(current)
                ? s.mainWide
                : s.mainProse,
          )}
        >
          {current === 'connect' && <Connect isAdmin={admin} />}
          {current === 'trainings' && <Trainings isAdmin={admin} />}
          {current === 'tokens' && <Tokens />}
          {current === 'consultas' && <Consultas />}
          {current === 'clients' && admin && <Clients eu={user} />}
          {current === 'integracoes' && admin && <Integracoes master={user.role === 'admin'} />}
          {current === 'users' && admin && <Users eu={user} />}
          {current === 'vpn' && admin && <VpnNetworks admin={user.role === 'admin'} />}
          {current === 'activator' && admin && <Activator />}
          {current === 'security' && admin && <Security chamadasApi={user.role === 'admin'} />}
        </main>

        <ConfirmDialog
          open={pendingLeave !== null}
          tone="danger"
          title="Sair desta tela?"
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
