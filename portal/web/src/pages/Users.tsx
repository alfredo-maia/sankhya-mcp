import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import {
  api,
  ApiError,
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
  Scroll,
  ConfirmDialog,
  Drawer,
  EnvBadge,
  AccessBadge,
  MenuButton,
  roleLabel,
  ui,
} from '../ui';
import { envLabel, isProductionEnv } from '../env';

const s = stylex.create({
  grid: { display: 'grid', gap: space.lg, gridTemplateColumns: 'minmax(0, 1fr)' },
  fieldErr: { fontSize: 13, color: colors.danger, fontWeight: 600 },
  form: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
    gap: space.md,
    alignItems: 'start',
  },
  roleHelp: { fontSize: 13, color: colors.textMuted, lineHeight: 1.45 },
  access: { display: 'flex', flexWrap: 'wrap', gap: space.xs, alignItems: 'center', maxWidth: 420 },
  accessItem: { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13 },
  pickList: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column' },
  pickName: { flex: 1, minWidth: 0, overflowWrap: 'anywhere' },
  pickItem: { display: 'flex', alignItems: 'center', gap: space.sm, borderBottom: `1px solid ${colors.border}` },
  pickLabel: { flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: space.sm, padding: `${space.sm} 0`, fontSize: 14, cursor: 'pointer', flexWrap: 'wrap' },
  actions: { display: 'flex', gap: space.sm, alignItems: 'center', justifyContent: 'flex-end', whiteSpace: 'nowrap' },
});

// Fato da API: só "admin" tem regra própria (gerencia tudo e tem escrita em
// todos os clientes). Operador e leitor têm as mesmas permissões no portal;
// o que cada um pode no ERP vem das concessões (leitura ou escrita).
const ROLE_HELP: Record<Role, string> = {
  leitor:
    'Conecta agentes aos clientes concedidos. O que pode fazer em cada ERP depende da concessão (leitura ou escrita).',
  operador:
    'Hoje tem as mesmas permissões de Leitor no portal. O que pode fazer em cada ERP depende da concessão.',
  admin:
    'Gerencia clientes, usuários e concessões, e tem escrita em todos os clientes, inclusive produção, sem precisar de concessão.',
};

export function Users({ meId }: { meId: string }) {
  const [users, setUsers] = useState<UserPublic[]>([]);
  const [clients, setClients] = useState<ClientPublic[]>([]);
  const [grantsByUser, setGrantsByUser] = useState<Record<string, GrantRecord[]>>({});
  const [username, setU] = useState('');
  const [password, setP] = useState('');
  const [role, setRole] = useState<Role>('leitor');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pwUser, setPwUser] = useState<UserPublic | null>(null);
  const [pw1, setPw1] = useState('');
  const [pw2, setPw2] = useState('');
  const [pwTried, setPwTried] = useState(false);
  const [delUser, setDelUser] = useState<UserPublic | null>(null);
  const [toggleUser, setToggleUser] = useState<UserPublic | null>(null);
  const [confirmAdmin, setConfirmAdmin] = useState(false);
  const [dlgBusy, setDlgBusy] = useState(false);
  // concessão em lote: um usuário, vários clientes
  const [grantFor, setGrantFor] = useState<UserPublic | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkAccess, setBulkAccess] = useState<'read' | 'write'>('read');
  const [confirmBulkProd, setConfirmBulkProd] = useState(false);
  const [removeGrant, setRemoveGrant] = useState<GrantRecord | null>(null);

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
    try {
      const [us, cs] = await Promise.all([api.listUsers(), api.listClients()]);
      setUsers(us);
      setClients(cs);
      const lists = await Promise.all(
        us.map((u) => api.listGrantsByUser(u.id).catch(() => [] as GrantRecord[])),
      );
      setGrantsByUser(Object.fromEntries(us.map((u, i) => [u.id, lists[i]])));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível carregar os usuários.');
    }
  }
  useEffect(() => {
    load();
  }, []);

  function requestCreate() {
    if (role === 'admin') setConfirmAdmin(true);
    else create();
  }

  async function create() {
    setConfirmAdmin(false);
    setErr(null);
    setNotice(null);
    setBusy(true);
    try {
      const created = await api.createUser({ username: username.trim(), password, role });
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
      setErr(e instanceof ApiError ? e.message : 'Não foi possível criar o usuário.');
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

  function openPassword(u: UserPublic) {
    setNotice(null);
    setPwUser(u);
    setPw1('');
    setPw2('');
    setPwTried(false);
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
    setGrantFor(u);
    setPicked(new Set());
    setBulkAccess('read');
  }

  const activeClients = clients.filter((c) => c.active);
  const pickedProd = activeClients.filter((c) => picked.has(c.id) && isProductionEnv(c.environment));

  // escolher "Só leitura" num cliente onde a pessoa já grava é um rebaixamento
  const downgrades =
    grantFor && bulkAccess === 'read'
      ? activeClients.filter(
          (c) =>
            picked.has(c.id) &&
            (grantsByUser[grantFor.id] ?? []).some((g) => g.clientId === c.id && g.access === 'write'),
        )
      : [];

  async function confirmRemoveGrant() {
    if (!removeGrant || !grantFor) return;
    setDlgBusy(true);
    try {
      await api.deleteGrant(removeGrant.id);
      setNotice(`${grantFor.username} não tem mais acesso a ${clientName(removeGrant.clientId)}.`);
      setRemoveGrant(null);
      await load();
    } catch (e) {
      setRemoveGrant(null);
      setErr(e instanceof ApiError ? e.message : 'Não foi possível remover o acesso.');
    } finally {
      setDlgBusy(false);
    }
  }

  function requestBulk() {
    if (picked.size === 0) return;
    if (bulkAccess === 'write' && pickedProd.length > 0) setConfirmBulkProd(true);
    else bulkGrant();
  }

  async function bulkGrant() {
    if (!grantFor) return;
    setConfirmBulkProd(false);
    setDlgBusy(true);
    const done: string[] = [];
    try {
      // a API faz upsert: conceder de novo só ajusta o nível de acesso
      for (const id of picked) {
        await api.createGrant(grantFor.id, id, bulkAccess);
        done.push(id);
      }
      setNotice(
        `${grantFor.username} recebeu ${bulkAccess === 'write' ? 'leitura e escrita' : 'só leitura'} em ${picked.size} ${
          picked.size === 1 ? 'cliente' : 'clientes'
        }.`,
      );
      setGrantFor(null);
      await load();
    } catch (e) {
      const why = e instanceof ApiError ? e.message : 'falha de conexão';
      // diz o que já foi aplicado: a concessão é upsert, repetir é seguro
      setErr(
        done.length > 0
          ? `Parou no meio (${why}). Já aplicado: ${done.map(clientName).join(', ')}. Os demais ficaram como estavam; tente de novo.`
          : `Não foi possível conceder o acesso (${why}).`,
      );
      setPicked((prev) => new Set([...prev].filter((id) => !done.includes(id))));
      await load();
    } finally {
      setDlgBusy(false);
    }
  }

  return (
    <div {...stylex.props(s.grid)}>
      <h1 {...stylex.props(ui.h1)}>Usuários</h1>
      {err && <Alert kind="err">{err}</Alert>}
      {notice && <Alert kind="ok">{notice}</Alert>}

      <Card>
        <div {...stylex.props(ui.stack)}>
          <strong>Novo usuário</strong>
          <div {...stylex.props(s.form)}>
            <Field label="Usuário">
              <Input value={username} onChange={(e) => setU(e.target.value)} />
            </Field>
            <Field label="Senha (mín. 8)">
              <Input type="password" value={password} onChange={(e) => setP(e.target.value)} />
            </Field>
            <div {...stylex.props(ui.stack)}>
              <Field label="Papel">
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as Role)}
                  aria-describedby="role-help"
                  {...stylex.props(ui.input)}
                >
                  <option value="leitor">{roleLabel('leitor')}</option>
                  <option value="operador">{roleLabel('operador')}</option>
                  <option value="admin">{roleLabel('admin')}</option>
                </select>
              </Field>
              <span id="role-help" {...stylex.props(s.roleHelp)}>
                {ROLE_HELP[role]}
              </span>
            </div>
          </div>
          <div>
            <Button variant="primary" onClick={requestCreate} disabled={busy}>
              {busy ? 'Salvando…' : 'Cadastrar'}
            </Button>
          </div>
        </div>
      </Card>

      <Card>
        <Scroll>
          <table {...stylex.props(ui.table)}>
            <thead>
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
            <tbody>
              {users.map((u) => {
                const gs = grantsByUser[u.id] ?? [];
                return (
                  <tr key={u.id}>
                    <td {...stylex.props(ui.td)}>
                      {u.username}
                      {u.id === meId && <span {...stylex.props(ui.muted)}> (você)</span>}
                    </td>
                    <td {...stylex.props(ui.td)}>
                      <Badge>{roleLabel(u.role)}</Badge>
                    </td>
                    <td {...stylex.props(ui.td)}>
                      {u.role === 'admin' ? (
                        <span {...stylex.props(ui.muted)}>Todos os clientes, com escrita</span>
                      ) : gs.length === 0 ? (
                        <span {...stylex.props(ui.muted)}>Nenhum cliente</span>
                      ) : (
                        <span {...stylex.props(s.access)}>
                          {gs.map((g) => (
                            <span key={g.id} {...stylex.props(s.accessItem)}>
                              {clientName(g.clientId)} <AccessBadge access={g.access} />
                            </span>
                          ))}
                        </span>
                      )}
                    </td>
                    <td {...stylex.props(ui.td)}>
                      {u.active ? <Badge tone="ok">ativo</Badge> : <Badge tone="off">inativo</Badge>}
                    </td>
                    <td {...stylex.props(ui.td)}>
                      {/* uma ação à vista; as demais (e a destrutiva) no menu */}
                      <span {...stylex.props(s.actions)}>
                        {u.role !== 'admin' && (
                          <Button onClick={() => openGrant(u)}>Acessos</Button>
                        )}
                        <MenuButton
                          ariaLabel={`Mais ações para ${u.username}`}
                          actions={[
                            { label: 'Trocar senha', onSelect: () => openPassword(u) },
                            ...(u.id !== meId
                              ? [
                                  {
                                    label: u.active ? 'Desativar' : 'Reativar',
                                    onSelect: () => setToggleUser(u),
                                  },
                                  { label: 'Excluir usuário', danger: true, onSelect: () => setDelUser(u) },
                                ]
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
      </Card>

      <Drawer
        open={grantFor !== null}
        onClose={() => !dlgBusy && setGrantFor(null)}
        title={grantFor ? `Acessos de ${grantFor.username}` : 'Acessos'}
        footer={
          <>
            <Button variant="primary" onClick={requestBulk} disabled={dlgBusy || picked.size === 0}>
              {dlgBusy
                ? 'Concedendo…'
                : picked.size === 0
                  ? 'Escolha os clientes'
                  : `Conceder em ${picked.size} ${picked.size === 1 ? 'cliente' : 'clientes'}`}
            </Button>
            <Button variant="ghost" onClick={() => setGrantFor(null)} disabled={dlgBusy}>
              Cancelar
            </Button>
          </>
        }
      >
        <Field label="Nível de acesso">
          <select
            value={bulkAccess}
            onChange={(e) => setBulkAccess(e.target.value as 'read' | 'write')}
            {...stylex.props(ui.input)}
          >
            <option value="read">Só leitura</option>
            <option value="write">Leitura e escrita</option>
          </select>
        </Field>
        <span {...stylex.props(ui.muted)}>
          Marque os clientes para conceder ou mudar o nível. Os que já têm acesso mostram o nível
          atual e podem ser removidos.
        </span>
        {downgrades.length > 0 && (
          <Alert kind="warn">
            Rebaixa para só leitura: <strong>{downgrades.map((c) => c.name).join(', ')}</strong>. Os
            agentes dessa pessoa deixam de gravar nesses clientes.
          </Alert>
        )}
        <ul {...stylex.props(s.pickList)}>
          {activeClients.map((c) => {
            const current = grantFor
              ? (grantsByUser[grantFor.id] ?? []).find((g) => g.clientId === c.id)
              : undefined;
            return (
              <li key={c.id} {...stylex.props(s.pickItem)}>
                <label {...stylex.props(s.pickLabel)}>
                  <input
                    type="checkbox"
                    checked={picked.has(c.id)}
                    onChange={() =>
                      setPicked((prev) => {
                        const next = new Set(prev);
                        next.has(c.id) ? next.delete(c.id) : next.add(c.id);
                        return next;
                      })
                    }
                  />
                  <span {...stylex.props(s.pickName)}>{c.name}</span>
                  <EnvBadge environment={c.environment} />
                  {current && <AccessBadge access={current.access} />}
                </label>
                {current && (
                  <Button
                    variant="ghost"
                    onClick={() => setRemoveGrant(current)}
                    disabled={dlgBusy}
                    aria-label={`Remover acesso de ${grantFor?.username} a ${c.name}`}
                  >
                    Remover
                  </Button>
                )}
              </li>
            );
          })}
          {activeClients.length === 0 && (
            <li>
              <span {...stylex.props(ui.muted)}>Nenhum cliente ativo cadastrado.</span>
            </li>
          )}
        </ul>
      </Drawer>

      <ConfirmDialog
        open={confirmBulkProd}
        tone="prod"
        title={grantFor ? `Liberar escrita em produção para ${grantFor.username}?` : 'Liberar escrita?'}
        confirmLabel="Conceder escrita em produção"
        busy={dlgBusy}
        onConfirm={bulkGrant}
        onCancel={() => setConfirmBulkProd(false)}
      >
        <span>
          Inclui <strong>{pickedProd.map((c) => c.name).join(', ')}</strong> (produção). Os agentes
          dessa pessoa poderão subir JARs e alterar botões, eventos e campos nesses ERPs.
        </span>
        <Alert kind="warn">
          Esta concessão é a única trava: com ela, os agentes gravam direto no ERP. O portal
          registra os acessos, não as gravações.
        </Alert>
      </ConfirmDialog>

      <ConfirmDialog
        open={removeGrant !== null}
        tone="danger"
        title={
          removeGrant && grantFor
            ? `Remover o acesso de ${grantFor.username} a ${clientName(removeGrant.clientId)}?`
            : 'Remover acesso?'
        }
        confirmLabel="Remover acesso"
        busy={dlgBusy}
        onConfirm={confirmRemoveGrant}
        onCancel={() => setRemoveGrant(null)}
      >
        <span>Os agentes dessa pessoa deixam de acessar este cliente na próxima chamada.</span>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmAdmin}
        tone="primary"
        title={`Criar ${username.trim() || 'este usuário'} como Administrador?`}
        confirmLabel="Criar administrador"
        busy={busy}
        onConfirm={create}
        onCancel={() => setConfirmAdmin(false)}
      >
        <span>{ROLE_HELP.admin}</span>
        <span {...stylex.props(ui.muted)}>
          Para quem só conecta agentes, use Leitor e conceda acesso aos clientes necessários.
        </span>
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
        <Field label="Nova senha (mín. 8 caracteres)">
          <Input
            type="password"
            autoComplete="new-password"
            value={pw1}
            onChange={(e) => setPw1(e.target.value)}
            aria-invalid={(pwTried && !!pwError) || undefined}
          />
        </Field>
        <Field label="Repita a nova senha">
          <Input
            type="password"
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
