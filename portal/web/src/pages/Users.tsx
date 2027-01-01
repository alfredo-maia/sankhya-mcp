import { useEffect, useState } from 'react';
import { UserProfileDrawer } from './UserProfileDrawer';
import { DadosDaPessoa } from './DadosDaPessoa';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import {
  api,
  ApiError,
  CARGO_LABEL,
  type ClientPublic,
  type GrantRecord,
  type Role,
  type UserPublic,
} from '../api';
import {
  Button,
  Input,
  Field,
  Card,
  Alert,
  Badge,
  Status,
  Scroll,
  ConfirmDialog,
  Drawer,
  EnvBadge,
  AccessBadge,
  MenuButton,
  CopyButton,
  PageHeader,
  Segmented,
  LoadError,
  Skeleton,
  roleLabel,
  ROLE_LABEL,
  ui,
} from '../ui';
import { administra, perfisQueCria, podeConceder, precisaDeConcessao } from '../perfil';
import { envLabel, isProductionEnv } from '../env';

const MOBILE = '@media (max-width: 640px)';

const s = stylex.create({
  userMeta: { display: 'block', fontSize: 12, color: colors.textMuted, marginTop: 2 },
  checkRow: { display: 'flex', alignItems: 'flex-start', gap: space.sm, fontSize: 13, color: colors.textMuted, lineHeight: 1.45 },
  grid: { display: 'grid', gap: space.lg, gridTemplateColumns: 'minmax(0, 1fr)' },
  fieldErr: { fontSize: 13, color: colors.danger, fontWeight: 600 },
  footErr: { flexBasis: '100%', fontSize: 13, fontWeight: 600, color: colors.danger },
  roleHelp: { fontSize: 13, color: colors.textMuted, lineHeight: 1.45 },
  // campo de papel e de senha: rótulo, controle e uma linha de apoio
  formGroup: { display: 'flex', flexDirection: 'column', gap: space.xs },
  formLabel: { fontSize: 13, fontWeight: 600, color: colors.textMuted },
  pwRow: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: space.md, rowGap: space.xs },
  pwHint: { flex: '1 1 auto', fontSize: 13, color: colors.textMuted },
  pwActions: { display: 'flex', alignItems: 'center', gap: space.sm },
  // a escolha segmentada ocupa só a largura das opções
  segWrap: { alignSelf: 'flex-start', maxWidth: '100%' },
  // lista compacta de concessões: cliente + ambiente + nível, quebrando em linhas
  access: {
    listStyle: 'none',
    margin: 0,
    padding: 0,
    display: 'flex',
    flexWrap: 'wrap',
    columnGap: space.md,
    rowGap: space.xs,
    alignItems: 'center',
    maxWidth: 520,
  },
  accessItem: { display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, fontSize: 13, minWidth: 0 },
  accessTags: { display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' },
  accessMore: { fontSize: 13, color: colors.textMuted, fontVariantNumeric: 'tabular-nums' },
  actions: { display: 'flex', gap: space.md, alignItems: 'center', justifyContent: 'flex-end', whiteSpace: 'nowrap' },
  // ação em texto na cor da marca (é ação, não rótulo)
  textAction: { color: colors.primary },
  onlyMe: { margin: 0, padding: `12px ${space.md}`, borderTop: `1px solid ${colors.border}`, fontSize: 14, color: colors.textMuted },
  // celular: cada linha vira um bloco empilhado, com as ações sempre à vista
  thead: {
    position: { default: 'static', [MOBILE]: 'absolute' },
    width: { default: 'auto', [MOBILE]: 1 },
    height: { default: 'auto', [MOBILE]: 1 },
    overflow: { default: 'visible', [MOBILE]: 'hidden' },
    clip: { default: 'auto', [MOBILE]: 'rect(0,0,0,0)' },
  },
  tbody: { display: { default: 'table-row-group', [MOBILE]: 'block' } },
  tr: {
    display: { default: 'table-row', [MOBILE]: 'grid' },
    gridTemplateColumns: 'auto minmax(0, 1fr) auto',
    gridTemplateAreas: '"user user actions" "role status status" "access access access"',
    alignItems: 'center',
    columnGap: space.sm,
    rowGap: space.xs,
    // celular: como a lista de Clientes, linha de borda a borda e divisória cheia
    paddingTop: { default: 0, [MOBILE]: 12 },
    paddingBottom: { default: 0, [MOBILE]: 12 },
    paddingInline: { default: 0, [MOBILE]: space.md },
    borderBottom: { default: 'none', [MOBILE]: `1px solid ${colors.border}` },
  },
  td: {
    display: { default: 'table-cell', [MOBILE]: 'block' },
    padding: { default: space.sm, [MOBILE]: 0 },
    borderBottom: { default: `1px solid ${colors.border}`, [MOBILE]: 'none' },
  },
  // 1ª e última coluna com o recuo da tabela encostada no cartão (ui.tableCard)
  tdUser: { gridArea: 'user', minWidth: 0, overflowWrap: 'normal', wordBreak: 'normal', fontWeight: { default: 400, [MOBILE]: 600 }, paddingLeft: { default: null, '@media (min-width: 641px)': space.md } },
  tdActions: { gridArea: 'actions', paddingRight: { default: null, '@media (min-width: 641px)': space.md } },
  tdRole: { gridArea: 'role' },
  tdStatus: { gridArea: 'status' },
  tdAccess: { gridArea: 'access' },
  // gaveta de acessos: uma linha por cliente, nível escolhido na própria linha
  pickList: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column' },
  pickItem: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.sm,
    padding: `${space.sm} 0`,
    borderBottom: `1px solid ${colors.border}`,
  },
  pickHead: { flex: '1 1 160px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 },
  pickNameRow: { display: 'flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap', fontSize: 14 },
  pickName: { overflowWrap: 'anywhere' },
  pickWas: { fontSize: 12.5, color: colors.textMuted },
});

type Level = 'none' | 'read' | 'write';
const LEVEL_LABEL: Record<Level, string> = { none: 'Sem acesso', read: 'Leitura', write: 'Escrita' };
const ACCESS_SHOWN = 3;

// nome de usuário só quebra depois de ponto, @ ou _ (nunca no meio de um trecho)
function breakableName(name: string) {
  return name.split(/(?<=[.@_])/).map((part, i) => (
    <span key={i}>
      {i > 0 && <wbr />}
      {part}
    </span>
  ));
}

// Fato da API: "admin" gerencia tudo e tem escrita em todos os clientes; "gerente"
// administra todos os clientes que não são especiais. Operador e leitor têm as mesmas permissões no portal;
// o que cada um pode no ERP vem das concessões (leitura ou escrita).
const ROLE_HELP: Record<Role, string> = {
  leitor:
    'Conecta agentes aos clientes concedidos. O que pode fazer em cada ERP depende da concessão (leitura ou escrita).',
  operador:
    'Hoje tem as mesmas permissões de Leitor no portal. O que pode fazer em cada ERP depende da concessão.',
  gerente:
    'Gerencia clientes, usuários, acessos e VPNs, e tem escrita em todos os clientes, inclusive produção, sem precisar de concessão.',
  admin:
    'Faz tudo o que o Administrador faz e é o único que vê os Clientes Especiais, aprova VPNs e administra outros Masters.',
};

/** O que falta ao Administrador só é dito ao Master: para os outros, esses assuntos não existem. */
const roleHelp = (r: Role, eu: UserPublic) => ROLE_HELP[r] + (r === 'gerente' && eu.role === 'admin' ? ' Não vê Cliente Especial nem Master.' : '');

// Sem caracteres que se confundem ao ler ou ditar (0/O/o, 1/l/I).
const PW_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789-_!@#$%*+=?';

function generatePassword(length = 16) {
  const out: string[] = [];
  const buf = new Uint8Array(64);
  // rejeição para não favorecer nenhum caractere
  const limit = 256 - (256 % PW_ALPHABET.length);
  while (out.length < length) {
    crypto.getRandomValues(buf);
    for (const b of buf) {
      if (b < limit) out.push(PW_ALPHABET[b % PW_ALPHABET.length]);
      if (out.length === length) break;
    }
  }
  return out.join('');
}

/** Senha nova: rótulo, dica fixa, "Mostrar" e "Gerar senha" (com cópia). */
function NewPasswordField({
  id,
  label,
  value,
  onChange,
  onGenerate,
  show,
  onShowChange,
  invalid,
  onEnter,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  onGenerate: (v: string) => void;
  show: boolean;
  onShowChange: (v: boolean) => void;
  invalid?: boolean;
  onEnter?: () => void;
}) {
  const [generated, setGenerated] = useState<string | null>(null);
  return (
    <div {...stylex.props(s.formGroup)}>
      <label htmlFor={id} {...stylex.props(s.formLabel)}>
        {label}
      </label>
      <Input
        id={id}
        type={show ? 'text' : 'password'}
        autoComplete="new-password"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onEnter ? (e) => e.key === 'Enter' && onEnter() : undefined}
        aria-describedby={`${id}-hint`}
        aria-invalid={invalid || undefined}
      />
      <div {...stylex.props(s.pwRow)}>
        <span id={`${id}-hint`} {...stylex.props(s.pwHint)}>
          Mínimo de 8 caracteres.
        </span>
        <span {...stylex.props(s.pwActions)}>
          <button
            type="button"
            aria-pressed={show}
            onClick={() => onShowChange(!show)}
            {...stylex.props(ui.textAction)}
          >
            Mostrar
          </button>
          <button
            type="button"
            onClick={() => {
              const v = generatePassword();
              setGenerated(v);
              onGenerate(v);
              onShowChange(true);
            }}
            {...stylex.props(ui.textAction)}
          >
            Gerar senha
          </button>
        </span>
      </div>
      {generated !== null && generated === value && (
        <div {...stylex.props(s.pwRow)}>
          <span {...stylex.props(s.pwHint)}>Copie a senha para entregar à pessoa.</span>
          <CopyButton value={value} label="Copiar senha" />
        </div>
      )}
    </div>
  );
}

export function Users({ eu }: { eu: UserPublic }) {
  const meId = eu.id;
  const [users, setUsers] = useState<UserPublic[]>([]);
  const [clients, setClients] = useState<ClientPublic[]>([]);
  const [grantsByUser, setGrantsByUser] = useState<Record<string, GrantRecord[]>>({});
  const [createOpen, setCreateOpen] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [username, setU] = useState('');
  const [password, setP] = useState('');
  const [role, setRole] = useState<Role>('leitor');
  const [showPw, setShowPw] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // primeira carga: esqueleto enquanto espera, erro com "Tentar de novo" se falhar
  const [loaded, setLoaded] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pwUser, setPwUser] = useState<UserPublic | null>(null);
  const [pw1, setPw1] = useState('');
  const [pw2, setPw2] = useState('');
  const [pwTried, setPwTried] = useState(false);
  const [showPw1, setShowPw1] = useState(false);
  const [delUser, setDelUser] = useState<UserPublic | null>(null);
  const [toggleUser, setToggleUser] = useState<UserPublic | null>(null);
  const [mfaUser, setMfaUser] = useState<UserPublic | null>(null);
  const [profileUser, setProfileUser] = useState<UserPublic | null>(null);
  const [dadosDe, setDadosDe] = useState<UserPublic | null>(null);
  const [newPhone, setNewPhone] = useState('');
  const [newWa, setNewWa] = useState(false);
  const [confirmAdmin, setConfirmAdmin] = useState(false);
  // troca de perfil: escolhe na gaveta; entrar ou sair de um perfil que administra pede confirmação
  const [roleUser, setRoleUser] = useState<UserPublic | null>(null);
  const [newRole, setNewRole] = useState<Role>('leitor');
  const [roleErr, setRoleErr] = useState<string | null>(null);
  const [confirmRole, setConfirmRole] = useState(false);
  const [dlgBusy, setDlgBusy] = useState(false);
  // acessos de um usuário: nível por cliente, alterações salvas de uma vez
  const [grantFor, setGrantFor] = useState<UserPublic | null>(null);
  const [staged, setStaged] = useState<Record<string, Level>>({});
  const [grantErr, setGrantErr] = useState<string | null>(null);
  const [confirmSave, setConfirmSave] = useState<'prod' | 'remove' | null>(null);

  const pwError =
    pw1.length < 8
      ? 'A senha precisa de pelo menos 8 caracteres.'
      : pw1 !== pw2
        ? 'As duas senhas não conferem.'
        : null;

  const clientName = (id: string) => {
    const c = clients.find((x) => x.id === id);
    return c ? `${c.name} (${envLabel(c.environment)})` : 'cliente excluído';
  };

  async function load() {
    setLoadErr(null);
    try {
      const [us, cs] = await Promise.all([api.listUsers(), api.listClients()]);
      setUsers(us);
      setClients(cs);
      const lists = await Promise.all(
        us.map((u) => api.listGrantsByUser(u.id).catch(() => [] as GrantRecord[])),
      );
      setGrantsByUser(Object.fromEntries(us.map((u, i) => [u.id, lists[i]])));
      setLoaded(true);
    } catch (e) {
      // sem conexão e sem permissão têm frase própria; o resto não aparece cru
      const msg = e instanceof ApiError && (e.status === 0 || e.status === 403) ? e.message : 'Não foi possível carregar os usuários.';
      if (loaded) setErr(msg);
      else setLoadErr(msg);
    }
  }
  useEffect(() => {
    load();
  }, []);

  function openCreate() {
    setNotice(null);
    setCreateErr(null);
    setU('');
    setP('');
    setRole('leitor');
    setShowPw(false);
    setNewPhone('');
    setNewWa(false);
    setCreateOpen(true);
  }

  function requestCreate() {
    if (role === 'admin') setConfirmAdmin(true);
    else create();
  }

  async function create() {
    setConfirmAdmin(false);
    setCreateErr(null);
    setErr(null);
    setNotice(null);
    setBusy(true);
    try {
      const created = await api.createUser({
        username: username.trim(),
        password,
        role,
        phone: newPhone.trim() || null,
        whatsappAllowed: newWa,
      });
      setCreateOpen(false);
      setU('');
      setP('');
      setRole('leitor');
      await load();
      if (created && created.role !== 'admin') {
        // cadastrar → conceder: o próximo passo natural já abre
        openGrant(created); // limpa o aviso; por isso vem antes do setNotice
        setNotice(`Usuário ${created.username} criado. Escolha agora os clientes que essa pessoa pode acessar.`);
      } else {
        setNotice(`Usuário ${username.trim()} criado como ${roleLabel(role)}.`);
      }
    } catch (e) {
      setCreateErr(e instanceof ApiError ? e.message : 'Não foi possível criar o usuário.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmToggle() {
    if (!toggleUser) return;
    const u = toggleUser;
    setDlgBusy(true);
    try {
      await api.setUserActive(u.id, !u.active);
      setNotice(u.active ? `${u.username} foi desativado.` : `${u.username} foi reativado.`);
      setToggleUser(null);
      await load();
    } catch (e) {
      setToggleUser(null);
      setErr(e instanceof ApiError ? e.message : 'Não foi possível alterar o estado.');
    } finally {
      setDlgBusy(false);
    }
  }

  function openRole(u: UserPublic) {
    setNotice(null);
    setRoleErr(null);
    setNewRole(u.role);
    setRoleUser(u);
  }

  function requestRole() {
    if (!roleUser) return;
    if (administra(roleUser.role) || administra(newRole)) setConfirmRole(true);
    else void saveRole();
  }

  async function saveRole() {
    if (!roleUser) return;
    setConfirmRole(false);
    setRoleErr(null);
    setDlgBusy(true);
    try {
      const u = await api.setUserRole(roleUser.id, newRole, roleUser.role);
      setNotice(`${u.username} agora é ${roleLabel(u.role)}. Já está valendo.`);
      setRoleUser(null);
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // o perfil já era outro: a escolha e a confirmação foram feitas sobre o antigo
        setRoleUser(null);
        setErr(e.message);
        await load();
      } else setRoleErr(e instanceof ApiError ? e.message : 'Não foi possível trocar o perfil.');
    } finally {
      setDlgBusy(false);
    }
  }

  function openPassword(u: UserPublic) {
    setNotice(null);
    setPwUser(u);
    setPw1('');
    setPw2('');
    setPwTried(false);
    setShowPw1(false);
  }

  async function savePassword() {
    if (!pwUser) return;
    setPwTried(true);
    if (pwError) return;
    setDlgBusy(true);
    try {
      await api.setUserPassword(pwUser.id, pw1);
      setNotice(`Senha de ${pwUser.username} atualizada.`);
      setPwUser(null);
    } catch (e) {
      setPwUser(null);
      setErr(e instanceof ApiError ? e.message : 'Não foi possível trocar a senha.');
    } finally {
      setDlgBusy(false);
    }
  }

  async function confirmMfaReset() {
    if (!mfaUser) return;
    setDlgBusy(true);
    try {
      await api.resetUserMfa(mfaUser.id);
      setNotice(`Verificação em duas etapas de ${mfaUser.username} redefinida. No próximo login, a pessoa configura o aplicativo de novo.`);
      setMfaUser(null);
      await load();
    } catch (e) {
      setMfaUser(null);
      setErr(e instanceof ApiError ? e.message : 'Não foi possível redefinir a verificação em duas etapas.');
    } finally {
      setDlgBusy(false);
    }
  }

  async function confirmRemove() {
    if (!delUser) return;
    setDlgBusy(true);
    try {
      await api.deleteUser(delUser.id);
      setNotice(`Usuário ${delUser.username} excluído.`);
      setDelUser(null);
      await load();
    } catch (e) {
      setDelUser(null);
      setErr(e instanceof ApiError ? e.message : 'Não foi possível excluir o usuário.');
    } finally {
      setDlgBusy(false);
    }
  }

  function openGrant(u: UserPublic) {
    setNotice(null);
    setGrantErr(null);
    setGrantFor(u);
    setStaged({});
  }

  const activeClients = clients.filter((c) => c.active && podeConceder(c));
  const currentGrants = grantFor ? grantsByUser[grantFor.id] ?? [] : [];
  const currentOf = (clientId: string) => currentGrants.find((g) => g.clientId === clientId);
  const currentLevel = (clientId: string): Level => currentOf(clientId)?.access ?? 'none';
  const levelOf = (clientId: string): Level => staged[clientId] ?? currentLevel(clientId);

  // só o que difere do que está gravado vira chamada à API
  const changes = activeClients
    .filter((c) => levelOf(c.id) !== currentLevel(c.id))
    .map((c) => ({ client: c, from: currentLevel(c.id), to: levelOf(c.id), grant: currentOf(c.id) }));
  const prodWrites = changes.filter((x) => x.to === 'write' && isProductionEnv(x.client.environment));
  const removals = changes.filter((x) => x.to === 'none');
  // tirar escrita de quem já grava é um rebaixamento
  const downgrades = changes.filter((x) => x.from === 'write' && x.to === 'read');

  function requestSave() {
    if (changes.length === 0) return;
    if (prodWrites.length > 0) setConfirmSave('prod');
    else if (removals.length > 0) setConfirmSave('remove');
    else saveGrants();
  }

  async function saveGrants() {
    if (!grantFor) return;
    setConfirmSave(null);
    setGrantErr(null);
    setDlgBusy(true);
    const done: string[] = [];
    try {
      for (const x of changes) {
        if (x.to === 'none') {
          if (x.grant) await api.deleteGrant(x.grant.id);
        } else {
          // a API faz upsert: conceder de novo só ajusta o nível de acesso
          await api.createGrant(grantFor.id, x.client.id, x.to);
        }
        done.push(x.client.id);
      }
      const granted = changes.length - removals.length;
      const parts = [
        granted > 0 ? `${granted} ${granted === 1 ? 'cliente concedido ou alterado' : 'clientes concedidos ou alterados'}` : null,
        removals.length > 0 ? `${removals.length} ${removals.length === 1 ? 'acesso removido' : 'acessos removidos'}` : null,
      ].filter(Boolean);
      setNotice(`Acessos de ${grantFor.username} salvos: ${parts.join(', ')}.`);
      setGrantFor(null);
      setStaged({});
      await load();
    } catch (e) {
      const why = e instanceof ApiError ? e.message : 'falha de conexão';
      // diz o que já foi aplicado; o resto continua pendente na gaveta
      setGrantErr(
        done.length > 0
          ? `Parou no meio: ${why} Já aplicado: ${done.map(clientName).join(', ')}. Os demais continuam pendentes; tente de novo.`
          : why,
      );
      await load();
    } finally {
      setDlgBusy(false);
    }
  }

  return (
    <div {...stylex.props(s.grid)}>
      <PageHeader
        title="Usuários"
        lede={
          'Quem entra no portal e em quais clientes cada pessoa tem leitura ou escrita.'
        }
        actions={
          <Button variant="primary" onClick={openCreate}>
            Novo usuário
          </Button>
        }
      />
      {err && <Alert kind="err">{err}</Alert>}
      {notice && <Alert kind="ok">{notice}</Alert>}
      {loadErr && <LoadError message={loadErr} onRetry={load} />}

      {!loadErr && loaded && users.length === 0 && (
        <Card>
          <span {...stylex.props(ui.muted)}>Você ainda não cadastrou ninguém.</span>
        </Card>
      )}
      {!loadErr && !(loaded && users.length === 0) && (
      <Card xstyle={ui.tableCard}>
        <Scroll xstyle={ui.tableEnd}>
          <table {...stylex.props(ui.table)}>
            <thead {...stylex.props(s.thead)}>
              <tr>
                <th {...stylex.props(ui.th)}>Usuário</th>
                <th {...stylex.props(ui.th)}>Papel</th>
                <th {...stylex.props(ui.th)}>Acessos</th>
                <th {...stylex.props(ui.th)}>Estado</th>
                <th {...stylex.props(ui.th)}>
                  <span {...stylex.props(ui.srOnly)}>Ações</span>
                </th>
              </tr>
            </thead>
            <tbody {...stylex.props(s.tbody)} aria-busy={!loaded || undefined}>
              {!loaded &&
                [0, 1, 2].map((i) => (
                  <tr key={`skel-${i}`} {...stylex.props(s.tr)} aria-hidden="true">
                    <td {...stylex.props(ui.td, s.td, s.tdUser)}>
                      <Skeleton width="60%" height={14} />
                    </td>
                    <td {...stylex.props(ui.td, s.td, s.tdRole)}>
                      <Skeleton width={64} />
                    </td>
                    <td {...stylex.props(ui.td, s.td, s.tdAccess)}>
                      <Skeleton width="70%" />
                    </td>
                    <td {...stylex.props(ui.td, s.td, s.tdStatus)}>
                      <Skeleton width={48} />
                    </td>
                    <td {...stylex.props(ui.td, s.td, s.tdActions)}>
                      <Skeleton width={56} />
                    </td>
                  </tr>
                ))}
              {users.map((u) => {
                // escrita em produção primeiro: é o que mais pesa se ficar escondido no "+N"
                const weight = (g: GrantRecord) => {
                  const c = clients.find((x) => x.id === g.clientId);
                  const prod = c ? isProductionEnv(c.environment) : false;
                  return (g.access === 'write' ? 2 : 0) + (prod ? 1 : 0);
                };
                const gs = [...(grantsByUser[u.id] ?? [])].sort((a, b) => weight(b) - weight(a));
                const shown = gs.slice(0, ACCESS_SHOWN);
                const hidden = gs.slice(ACCESS_SHOWN);
                return (
                  <tr key={u.id} {...stylex.props(s.tr)}>
                    <td {...stylex.props(ui.td, s.td, s.tdUser)}>
                      {breakableName(u.username)}
                      {u.id === meId && <span {...stylex.props(ui.muted)}> (você)</span>}
                      {(u.cargo || u.whatsappAllowed) && (
                        <span {...stylex.props(s.userMeta)}>
                          {[u.cargo ? CARGO_LABEL[u.cargo] : null, u.whatsappAllowed ? 'WhatsApp' : null].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </td>
                    <td {...stylex.props(ui.td, s.td, s.tdRole)}>
                      <Badge>{roleLabel(u.role)}</Badge>
                    </td>
                    <td {...stylex.props(ui.td, s.td, s.tdAccess)}>
                      {!precisaDeConcessao(u.role) ? (
                        <span {...stylex.props(ui.muted)}>
                          {u.role === 'gerente' && eu.role === 'admin' ? 'Todos os clientes, menos os especiais, com escrita' : 'Todos os clientes, com escrita'}
                        </span>
                      ) : gs.length === 0 ? (
                        <span {...stylex.props(ui.muted)}>Nenhum cliente</span>
                      ) : (
                        <ul {...stylex.props(s.access)}>
                          {shown.map((g) => {
                            const c = clients.find((x) => x.id === g.clientId);
                            return (
                              <li key={g.id} {...stylex.props(s.accessItem)}>
                                {c ? c.name : 'cliente excluído'}
                                {c?.especial && ' (especial, sem acesso)'}
                                <span {...stylex.props(s.accessTags)}>
                                  {c && <EnvBadge environment={c.environment} />}
                                  <AccessBadge access={g.access} />
                                </span>
                              </li>
                            );
                          })}
                          {hidden.length > 0 && (
                            <li
                              {...stylex.props(s.accessMore)}
                              title={hidden.map((g) => clientName(g.clientId)).join(', ')}
                            >
                              +{hidden.length}
                              <span {...stylex.props(ui.srOnly)}>
                                {hidden.length === 1 ? ' outro cliente' : ' outros clientes'}
                              </span>
                            </li>
                          )}
                        </ul>
                      )}
                    </td>
                    <td {...stylex.props(ui.td, s.td, s.tdStatus)}>
                      {u.active ? <Status tone="ok">Ativo</Status> : <Status tone="off">Inativo</Status>}
                      {u.active && !u.mfaEnabled && (
                        <span {...stylex.props(ui.muted)} title="Configura o aplicativo autenticador no próximo login">
                          {' '}· 2FA pendente
                        </span>
                      )}
                    </td>
                    <td {...stylex.props(ui.td, s.td, s.tdActions)}>
                      {/* uma ação à vista; as demais (e a destrutiva) no menu */}
                      <span {...stylex.props(s.actions)}>
                        {precisaDeConcessao(u.role) && (
                          <button
                            type="button"
                            onClick={() => openGrant(u)}
                            {...stylex.props(ui.textAction, s.textAction)}
                          >
                            Acessos
                          </button>
                        )}
                        <MenuButton
                          trigger="text"
                          ariaLabel={`Mais ações para ${u.username}`}
                          actions={[
                            { label: 'Perfil e WhatsApp', onSelect: () => setProfileUser(u) },
                            { label: 'Dados na conversa', onSelect: () => setDadosDe(u) },
                            ...(u.id !== meId
                              ? [{ label: 'Trocar perfil', onSelect: () => openRole(u) }]
                              : []),
                            { label: 'Trocar senha', onSelect: () => openPassword(u) },
                            ...(u.mfaEnabled
                              ? [{ label: 'Redefinir 2FA', onSelect: () => setMfaUser(u) }]
                              : []),
                            ...(u.id !== meId
                              ? [{ label: u.active ? 'Desativar' : 'Reativar', onSelect: () => setToggleUser(u) }]
                              : []),
                            ...(u.id !== meId
                              ? [{ label: 'Excluir usuário', danger: true, onSelect: () => setDelUser(u) }]
                              : []),
                          ]}
                        />
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Scroll>
        {users.length === 1 && users[0].id === meId && (
          <p {...stylex.props(s.onlyMe)}>
            Só você entra no portal por enquanto.{' '}
            <button type="button" onClick={openCreate} {...stylex.props(ui.textAction, s.textAction)}>
              Cadastrar outra pessoa
            </button>
          </p>
        )}
      </Card>
      )}

      <Drawer
        open={createOpen}
        onClose={() => !busy && setCreateOpen(false)}
        title="Novo usuário"
        size="sm"
        footer={
          <>
            {createErr && (
              <span {...stylex.props(s.footErr)} role="alert">
                {createErr}
              </span>
            )}
            <Button variant="primary" onClick={requestCreate} disabled={busy}>
              {busy ? 'Salvando…' : 'Cadastrar usuário'}
            </Button>
            <Button variant="ghost" onClick={() => setCreateOpen(false)} disabled={busy}>
              Cancelar
            </Button>
          </>
        }
      >
        <Field label="Usuário">
          <Input autoComplete="off" value={username} onChange={(e) => setU(e.target.value)} />
        </Field>
        <NewPasswordField
          id="new-user-password"
          label="Senha"
          value={password}
          onChange={setP}
          onGenerate={setP}
          show={showPw}
          onShowChange={setShowPw}
        />
        <div {...stylex.props(s.formGroup)}>
          <span {...stylex.props(s.formLabel)}>
            Papel
          </span>
          <div {...stylex.props(s.segWrap)}>
            <Segmented<Role>
              label="Papel"
              value={role}
              onChange={setRole}
              items={perfisQueCria(eu.role).map((r) => ({
                id: r,
                label: ROLE_LABEL[r],
              }))}
            />
          </div>
          <span id="role-help" {...stylex.props(s.roleHelp)} aria-live="polite">
            {roleHelp(role, eu)}
          </span>
        </div>
        <Field label="Telefone (WhatsApp)" hint="Com DDD. Opcional; necessário para usar o WhatsApp da empresa.">
          <Input
            inputMode="tel"
            autoComplete="off"
            value={newPhone}
            onChange={(e) => setNewPhone(e.target.value)}
            placeholder="(62) 99123-0496"
            maxLength={30}
          />
        </Field>
        <label {...stylex.props(s.checkRow)}>
          <input type="checkbox" checked={newWa} onChange={(e) => setNewWa(e.target.checked)} />
          <span>Permite WhatsApp (só leitura). Cargo e superior ficam em “Perfil e WhatsApp”, depois dos acessos.</span>
        </label>
      </Drawer>

      <DadosDaPessoa
        pessoa={dadosDe}
        clientes={clients}
        acessa={(c) => (grantsByUser[dadosDe?.id ?? ''] ?? []).some((g) => g.clientId === c)}
        onClose={() => setDadosDe(null)}
        onSaved={(texto) => { setDadosDe(null); setNotice(texto); }}
      />

      <UserProfileDrawer
        user={profileUser}
        users={users.some((u) => u.id === meId) ? users : [...users, eu]}
        onClose={() => setProfileUser(null)}
        onSaved={async (u) => {
          setProfileUser(null);
          setNotice(`Perfil de ${u.username} salvo.`);
          await load();
        }}
      />

      <Drawer
        open={grantFor !== null}
        onClose={() => !dlgBusy && setGrantFor(null)}
        title={grantFor ? `Acessos de ${grantFor.username}` : 'Acessos'}
        size="sm"
        footer={
          <>
            <Button variant="primary" onClick={requestSave} disabled={dlgBusy || changes.length === 0}>
              {dlgBusy ? 'Salvando…' : 'Salvar acessos'}
            </Button>
            <Button variant="ghost" onClick={() => setGrantFor(null)} disabled={dlgBusy}>
              Cancelar
            </Button>
            <span {...stylex.props(ui.muted)} aria-live="polite">
              {changes.length === 0
                ? 'Nenhuma alteração'
                : `${changes.length} ${changes.length === 1 ? 'alteração pendente' : 'alterações pendentes'}`}
            </span>
          </>
        }
      >
        <span {...stylex.props(ui.muted)}>
          Escolha o nível em cada cliente. Nada muda até você salvar.
        </span>
        {grantErr && <Alert kind="err">{grantErr}</Alert>}
        {downgrades.length > 0 && (
          <Alert kind="warn">
            Rebaixa para só leitura: <strong>{downgrades.map((x) => x.client.name).join(', ')}</strong>.
            Os agentes dessa pessoa deixam de gravar nesses clientes.
          </Alert>
        )}
        <ul {...stylex.props(s.pickList)}>
          {activeClients.map((c) => {
            const prod = isProductionEnv(c.environment);
            const was = currentLevel(c.id);
            const now = levelOf(c.id);
            return (
              <li key={c.id} {...stylex.props(s.pickItem)}>
                <div {...stylex.props(s.pickHead)}>
                  <span {...stylex.props(s.pickNameRow)}>
                    <span {...stylex.props(s.pickName)}>{c.name}</span>
                    <EnvBadge environment={c.environment} />
                  </span>
                  {now !== was && (
                    <span {...stylex.props(s.pickWas)}>Antes: {LEVEL_LABEL[was]}</span>
                  )}
                </div>
                <Segmented<Level>
                  label={`Acesso de ${grantFor?.username ?? ''} a ${c.name}`}
                  value={now}
                  onChange={(v) =>
                    setStaged((prev) => {
                      const next = { ...prev };
                      if (v === was) delete next[c.id];
                      else next[c.id] = v;
                      return next;
                    })
                  }
                  items={[
                    { id: 'none', label: LEVEL_LABEL.none },
                    { id: 'read', label: LEVEL_LABEL.read },
                    { id: 'write', label: LEVEL_LABEL.write, tone: prod ? 'prod' : 'warn' },
                  ]}
                />
              </li>
            );
          })}
          {activeClients.length === 0 && (
            <li>
              <span {...stylex.props(ui.muted)}>
                {eu.role === 'admin'
                  ? 'Nenhum cliente ativo cadastrado.'
                  : 'Nenhum cliente ativo.'}
              </span>
            </li>
          )}
        </ul>
      </Drawer>

      <ConfirmDialog
        open={confirmSave === 'prod'}
        tone="prod"
        title={grantFor ? `Liberar escrita em produção para ${grantFor.username}?` : 'Liberar escrita?'}
        confirmLabel="Conceder escrita em produção"
        busy={dlgBusy}
        onConfirm={saveGrants}
        onCancel={() => setConfirmSave(null)}
      >
        <span>
          Inclui <strong>{prodWrites.map((x) => x.client.name).join(', ')}</strong> (produção). Os
          agentes dessa pessoa poderão subir JARs e alterar botões, eventos e campos nesses ERPs.
        </span>
        <Alert kind="warn">
          Esta concessão é a única trava: com ela, os agentes gravam direto no ERP. O portal
          registra os acessos, não as gravações.
        </Alert>
        {removals.length > 0 && (
          <span>
            Também remove o acesso a{' '}
            <strong>{removals.map((x) => clientName(x.client.id)).join(', ')}</strong>.
          </span>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmSave === 'remove'}
        tone="danger"
        title={
          grantFor
            ? `Remover o acesso de ${grantFor.username} a ${removals.map((x) => clientName(x.client.id)).join(', ')}?`
            : 'Remover acesso?'
        }
        confirmLabel="Remover acesso"
        busy={dlgBusy}
        onConfirm={saveGrants}
        onCancel={() => setConfirmSave(null)}
      >
        <span>
          Os agentes dessa pessoa deixam de acessar{' '}
          {removals.length === 1 ? 'este cliente' : 'estes clientes'} na próxima chamada.
        </span>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmAdmin}
        tone="primary"
        title={`Criar ${username.trim() || 'este usuário'} como Master?`}
        confirmLabel="Criar Master"
        busy={busy}
        onConfirm={create}
        onCancel={() => setConfirmAdmin(false)}
      >
        <span>{ROLE_HELP.admin}</span>
        <span {...stylex.props(ui.muted)}>
          Para quem só conecta agentes, use Leitor e conceda acesso aos clientes necessários.
        </span>
      </ConfirmDialog>

      <Drawer
        open={roleUser !== null}
        onClose={() => !dlgBusy && setRoleUser(null)}
        title={roleUser ? `Perfil de acesso de ${roleUser.username}` : 'Perfil de acesso'}
        size="sm"
        footer={
          <>
            {roleErr && (
              <span {...stylex.props(s.footErr)} role="alert">
                {roleErr}
              </span>
            )}
            <Button variant="primary" onClick={requestRole} disabled={dlgBusy || newRole === roleUser?.role}>
              {dlgBusy ? 'Salvando…' : 'Trocar perfil'}
            </Button>
            <Button variant="ghost" onClick={() => setRoleUser(null)} disabled={dlgBusy}>
              Cancelar
            </Button>
          </>
        }
      >
        <div {...stylex.props(s.formGroup)}>
          <span {...stylex.props(s.formLabel)}>Hoje: {roleLabel(roleUser?.role)}</span>
          <div {...stylex.props(s.segWrap)}>
            <Segmented<Role>
              label="Novo perfil"
              value={newRole}
              onChange={setNewRole}
              items={perfisQueCria(eu.role).map((r) => ({ id: r, label: ROLE_LABEL[r] }))}
            />
          </div>
          <span {...stylex.props(s.roleHelp)} aria-live="polite">
            {roleHelp(newRole, eu)}
          </span>
        </div>
        <span {...stylex.props(ui.muted)}>Vale na hora, sem novo login. Os acessos já concedidos continuam.</span>
      </Drawer>

      <ConfirmDialog
        open={confirmRole}
        tone={administra(newRole) && roleUser?.role !== 'admin' ? 'primary' : 'danger'}
        title={
          roleUser
            ? administra(newRole)
              ? `Tornar ${roleUser.username} ${roleLabel(newRole)}?`
              : `Tirar ${roleUser.username} de ${roleLabel(roleUser.role)}?`
            : ''
        }
        confirmLabel={administra(newRole) ? `Tornar ${roleLabel(newRole)}` : `Mudar para ${roleLabel(newRole)}`}
        busy={dlgBusy}
        onConfirm={saveRole}
        onCancel={() => setConfirmRole(false)}
      >
        <span>
          {administra(newRole)
            ? roleHelp(newRole, eu)
            : 'A pessoa deixa de ver todos os clientes e fica só com os que foram concedidos a ela. Os agentes dela param de acessar os demais na próxima chamada.'}
        </span>
      </ConfirmDialog>

      <ConfirmDialog
        open={mfaUser !== null}
        tone="danger"
        title={mfaUser ? `Redefinir a verificação em duas etapas de ${mfaUser.username}?` : ''}
        confirmLabel="Redefinir 2FA"
        busy={dlgBusy}
        onConfirm={confirmMfaReset}
        onCancel={() => setMfaUser(null)}
      >
        <span>
          Use quando a pessoa perdeu o celular e os códigos de recuperação. O aplicativo e os códigos
          atuais deixam de valer; no próximo login ela lê um QR Code novo.
        </span>
        <span {...stylex.props(ui.muted)}>Confirme a identidade da pessoa por outro canal antes de redefinir.</span>
      </ConfirmDialog>

      <ConfirmDialog
        open={toggleUser !== null}
        tone={toggleUser?.active ? 'danger' : 'primary'}
        title={
          toggleUser
            ? toggleUser.active
              ? `Desativar ${toggleUser.username}?`
              : `Reativar ${toggleUser.username}?`
            : ''
        }
        confirmLabel={toggleUser?.active ? 'Desativar' : 'Reativar'}
        busy={dlgBusy}
        onConfirm={confirmToggle}
        onCancel={() => setToggleUser(null)}
      >
        <span>
          {toggleUser?.active
            ? 'A pessoa deixa de entrar no portal e os agentes configurados com os tokens dela param de acessar os clientes. As concessões e os tokens ficam guardados para uma reativação.'
            : 'A pessoa volta a entrar no portal, e os tokens ainda válidos voltam a funcionar.'}
        </span>
      </ConfirmDialog>

      <ConfirmDialog
        open={pwUser !== null}
        title={pwUser ? `Nova senha para ${pwUser.username}` : 'Nova senha'}
        confirmLabel="Salvar senha"
        busy={dlgBusy}
        onConfirm={savePassword}
        onCancel={() => setPwUser(null)}
      >
        <NewPasswordField
          id="reset-password"
          label="Nova senha"
          value={pw1}
          onChange={setPw1}
          onGenerate={(v) => {
            setPw1(v);
            setPw2(v);
          }}
          show={showPw1}
          onShowChange={setShowPw1}
          invalid={pwTried && !!pwError}
        />
        <Field label="Repita a nova senha">
          <Input
            type={showPw1 ? 'text' : 'password'}
            autoComplete="new-password"
            value={pw2}
            onChange={(e) => setPw2(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') savePassword();
            }}
            aria-invalid={(pwTried && !!pwError) || undefined}
          />
        </Field>
        {pwTried && pwError && (
          <span {...stylex.props(s.fieldErr)} role="alert">
            {pwError}
          </span>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={delUser !== null}
        tone="danger"
        title={delUser ? `Excluir o usuário ${delUser.username}?` : 'Excluir usuário?'}
        confirmLabel="Excluir usuário"
        busy={dlgBusy}
        onConfirm={confirmRemove}
        onCancel={() => setDelUser(null)}
      >
        <span>
          Remove o login, as concessões e os tokens de agente desta pessoa. Agentes configurados
          com esses tokens param de funcionar. Não dá para desfazer.
        </span>
      </ConfirmDialog>
    </div>
  );
}
