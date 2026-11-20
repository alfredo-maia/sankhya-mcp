import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { space } from '../tokens.stylex';
import { api, ApiError, type Role, type UserPublic } from '../api';
import { Button, Input, Field, Card, Alert, Badge, Scroll, ui } from '../ui';

const s = stylex.create({
  grid: { display: 'grid', gap: space.lg },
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

  async function resetPassword(u: UserPublic) {
    const np = prompt(`Nova senha para ${u.username} (mín. 8 caracteres):`);
    if (!np) return;
    try {
      await api.setUserPassword(u.id, np);
      alert('Senha atualizada.');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao trocar senha');
    }
  }

  async function remove(u: UserPublic) {
    if (!confirm(`Excluir o usuário ${u.username}?`)) return;
    try {
      await api.deleteUser(u.id);
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao excluir');
    }
  }

  return (
    <div {...stylex.props(s.grid)}>
      <h2 {...stylex.props(ui.h2)}>Usuários</h2>
      {err && <Alert kind="err">{err}</Alert>}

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
                <option value="leitor">leitor</option>
                <option value="operador">operador</option>
                <option value="admin">admin</option>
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
                  <Badge>{u.role}</Badge>
                </td>
                <td {...stylex.props(ui.td)}>
                  {u.active ? <Badge tone="ok">ativo</Badge> : <Badge tone="warn">inativo</Badge>}
                </td>
                <td {...stylex.props(ui.td)}>
                  <span {...stylex.props(ui.rowWrap)}>
                    <Button onClick={() => resetPassword(u)}>Senha</Button>
                    {u.id !== meId && (
                      <>
                        <Button onClick={() => toggleActive(u)}>
                          {u.active ? 'Desativar' : 'Ativar'}
                        </Button>
                        <Button variant="danger" onClick={() => remove(u)}>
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
    </div>
  );
}
