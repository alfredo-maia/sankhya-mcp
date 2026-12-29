import { Pessoa, Portal } from '../alcance/gerente-apoio';

/** AC-02 da #206 (telas): o administrador troca o perfil de um usuário, sem nunca deixar o portal sem administrador. */
describe('trocar o perfil de um usuário', () => {
  let p: Portal;
  beforeAll(async () => { p = await Portal.subir(); }, 60000);
  afterAll(() => p.descer());
  const trocar = (de: Pessoa, id: string, role: string) => de.pedir('PATCH', `/users/${id}/role`, { role });
  const perfil = async (id: string) => (await p.users.findById(id))!.role;

  it('vale na hora, sem novo login, e fica na auditoria', async () => {
    const rui = await p.pessoa('leitor');
    expect((await rui.pedir('GET', '/users')).status).toBe(403);
    const r = await trocar(p.admin, rui.id, 'admin');
    expect([r.status, r.body.role]).toEqual([200, 'admin']);
    expect((await rui.pedir('GET', '/users')).status).toBe(200);
    expect((await trocar(p.admin, rui.id, 'operador')).status).toBe(200);
    expect((await rui.pedir('GET', '/users')).status).toBe(403);
    const eventos = (await p.admin.pedir('GET', '/audit/events')).body.filter((e: any) => e.action === 'user.role');
    expect(eventos.map((e: any) => [e.actorUserId, /de=(\w+) para=(\w+)/.exec(e.detail)!.slice(1)])).toEqual([[p.admin.id, ['admin', 'operador']], [p.admin.id, ['leitor', 'admin']]]);
  });

  it('quem deixa de ser administrador perde no MCP os clientes sem concessão', async () => {
    const eva = await p.pessoa('admin');
    const [comConcessao, sem] = [await p.cliente(p.admin), await p.cliente(p.admin)];
    await p.conceder(p.admin, eva.id, comConcessao, 'read');
    const agentToken = (await eva.pedir('POST', '/me/tokens', { name: 'agente' })).body.plaintext;
    const abre = async (clientId: string) => (await p.interno('/internal/check', { agentToken, clientId })).status;
    expect([await abre(comConcessao), await abre(sem)]).toEqual([200, 200]);
    await trocar(p.admin, eva.id, 'operador');
    expect([await abre(comConcessao), await abre(sem)]).toEqual([200, 403]);
  });

  it('só o administrador troca, nunca o próprio perfil, e só para um perfil que existe', async () => {
    const alvo = await p.usuario(p.admin, { role: 'leitor' });
    for (const role of ['gerente', 'operador', 'leitor'] as const) expect((await trocar(await p.pessoa(role), alvo, 'operador')).status).toBe(403);
    expect((await trocar(p.admin, p.admin.id, 'leitor')).status).toBe(403);
    for (const role of ['dono', '']) expect((await trocar(p.admin, alvo, role)).status).toBe(400);
    expect((await trocar(p.admin, '00000000-0000-4000-8000-000000000000', 'leitor')).status).toBe(404);
    expect([await perfil(alvo), await perfil(p.admin.id)]).toEqual(['leitor', 'admin']);
  });

  it('se a gravação cair no meio, não fica perfil trocado sem registro, nem registro de troca que não houve', async () => {
    const alvo = await p.usuario(p.admin, { role: 'leitor' });
    const banco = (p.store as any).backend;
    const gravar = banco.writeAll.bind(banco);
    const registros = async () => (await p.store.readAll<any>('audit')).filter((e) => e.action === 'user.role').length;
    const antes = await registros();
    for (const cai of ['audit', 'users']) {
      const queda = jest.spyOn(banco, 'writeAll').mockImplementation((c: any, rows: any) => (c === cai ? Promise.reject(new Error('queda')) : gravar(c, rows)));
      const r = await trocar(p.admin, alvo, 'admin');
      queda.mockRestore();
      expect([cai, r.status, await perfil(alvo), await registros()]).toEqual([cai, 500, 'leitor', antes]);
    }
    expect((await trocar(p.admin, alvo, 'admin')).status).toBe(200);
    expect([await perfil(alvo), await registros()]).toEqual(['admin', antes + 1]);
  });

  it('se o perfil mudou depois que a tela abriu, recusa e não muda nada', async () => {
    const alvo = await p.usuario(p.admin, { role: 'leitor' });
    const como = (de: string, role: string) => p.admin.pedir('PATCH', `/users/${alvo}/role`, { role, de });
    expect((await como('leitor', 'admin')).status).toBe(200);
    expect((await como('leitor', 'operador')).status).toBe(409); // a outra tela ainda mostrava leitor
    expect(await perfil(alvo)).toBe('admin');
    expect((await como('dono', 'operador')).status).toBe(400);
    expect((await como('admin', 'operador')).status).toBe(200);
  });

  it('dois administradores tirando um ao outro no mesmo instante: um sempre fica', async () => {
    for (let i = 0; i < 10; i++) {
      const [a, b] = [await p.pessoa('admin'), await p.pessoa('admin')];
      const r = await Promise.all([trocar(a, b.id, 'leitor'), trocar(b, a.id, 'leitor')]);
      expect(r.map((x) => x.status).sort()).toEqual([200, 403]);
      expect([await perfil(a.id), await perfil(b.id)].sort()).toEqual(['admin', 'leitor']);
    }
  });
});
