import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, type Role, type UserPublic } from '../api';
import { Button, Input, Field, Card, Alert, Badge, Scroll, ConfirmDialog, roleLabel, ui } from '../ui';

const s = stylex.create({
  grid: { display: 'grid', gap: space.lg },
  fieldErr: { fontSize: 13, color: colors.danger, fontWeight: 600 },
  form: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
    gap: space.md,
  },
});

export function Users({ meId }: { meId: string }) {
  const [users, setUsers] = useState<UserPublic[]>([]);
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
  const [dlgBusy, setDlgBusy] = useState(false);

  const pwError =
    pw1.length < 8
      ? 'A senha precisa de pelo menos 8 caracteres.'
      : pw1 !== pw2
        ? 'As duas senhas não conferem.'
        : null;

  async function load() {
    try {
      setUsers(await api.listUsers());
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao carregar');
    }
  }
  useEffect(() => {
    load();
  }, []);

  async function create() {
    setErr(null);
    setBusy(true);
    try {
      await api.createUser({ username: username.trim(), password, role });
      setU('');
      setP('');
      setRole('leitor');
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao criar usuário');
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(u: UserPublic) {
    try {
      await api.setUserActive(u.id, !u.active);
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao alterar estado');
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
      setErr(e instanceof ApiError ? e.message : 'Falha ao trocar senha');
    } finally {
      setDlgBusy(false);
    }
  }

  async function confirmRemove() {
    if (!delUser) return;
    setDlgBusy(true);
    try {
      await api.deleteUser(delUser.id);
      setDelUser(null);
      await load();
    } catch (e) {
      setDelUser(null);
      setErr(e instanceof ApiError ? e.message : 'Falha ao excluir');
    } finally {
      setDlgBusy(false);
    }
  }

  return (
    <div {...stylex.props(s.grid)}>
      <h2 {...stylex.props(ui.h2)}>Usuários</h2>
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
            <Field label="Papel">
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as Role)}
                {...stylex.props(ui.input)}
              >
                <option value="leitor">{roleLabel('leitor')}</option>
                <option value="operador">{roleLabel('operador')}</option>
                <option value="admin">{roleLabel('admin')}</option>
              </select>
            </Field>
          </div>
          <div>
            <Button variant="primary" onClick={create} disabled={busy}>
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
              <th {...stylex.props(ui.th)}>Estado</th>
              <th {...stylex.props(ui.th)} />
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td {...stylex.props(ui.td)}>
                  {u.username}
                  {u.id === meId && <span {...stylex.props(ui.muted)}> (você)</span>}
                </td>
                <td {...stylex.props(ui.td)}>
                  <Badge>{roleLabel(u.role)}</Badge>
                </td>
                <td {...stylex.props(ui.td)}>
                  {u.active ? <Badge tone="ok">ativo</Badge> : <Badge tone="off">inativo</Badge>}
                </td>
                <td {...stylex.props(ui.td)}>
                  <span {...stylex.props(ui.rowWrap)}>
                    <Button onClick={() => openPassword(u)}>Trocar senha</Button>
                    {u.id !== meId && (
                      <>
                        <Button onClick={() => toggleActive(u)}>
                          {u.active ? 'Desativar' : 'Ativar'}
                        </Button>
                        <Button variant="danger" onClick={() => setDelUser(u)}>
                          Excluir
                        </Button>
                      </>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </Scroll>
      </Card>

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
