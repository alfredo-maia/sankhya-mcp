import { randomUUID } from 'crypto';
import { Pessoa, Portal } from './gerente-apoio';

/** AC-02 e AC-03 da #215: o Administrador administra todas as pessoas, e o Master não existe para ele. */
describe('gerente: usuários', () => {
  let p: Portal; let ana: Pessoa; let beto: Pessoa; let maria: string; let doChefe: string; let outroMaster: string;
  beforeAll(async () => {
    p = await Portal.subir();
    [ana, beto] = [await p.pessoa('gerente'), await p.pessoa('gerente')];
    maria = await p.usuario(ana);
    doChefe = await p.usuario(p.admin);
    outroMaster = await p.usuario(p.admin, { role: 'admin', username: 'segundo-master' });
  }, 60000);
  afterAll(() => p.descer());
  const mudancas = (id: string): [string, string, unknown?][] => [
    ['PATCH', `/users/${id}/profile`, { name: 'x' }], ['PATCH', `/users/${id}/profile`, { phone: '5562999990000' }], ['PATCH', `/users/${id}/active`, { active: false }],
    ['PATCH', `/users/${id}/active`, { active: true }], ['PATCH', `/users/${id}/password`, { password: 'trocada-por-ana' }], ['POST', `/users/${id}/mfa/reset`],
    ['PATCH', `/users/${id}/role`, { role: 'operador' }], ['PATCH', `/users/${id}/role`, { role: 'leitor', de: 'admin' }], ['GET', `/grants/user/${id}`], ['DELETE', `/users/${id}`],
  ];

  it('o Master responde como inexistente em todas as rotas, e nada nele muda', async () => {
    const antes = await p.users.findById(outroMaster);
    const inventado = randomUUID();
    for (const id of [p.admin.id, outroMaster]) {
      for (let i = 0; i < mudancas(id).length; i++) {
        const [m, r, c] = mudancas(id)[i];
        const falso = await ana.pedir(...(mudancas(inventado)[i] as [string, string, unknown]));
        const real = await ana.pedir(m, r, c);
        expect([m, r, real.status, real.texto]).toEqual([m, r, 404, falso.texto]);
      }
    }
    expect(await p.users.findById(outroMaster)).toEqual(antes);
  });

  it('vê todas as pessoas, menos os Masters, sem o código nem o nome deles', async () => {
    await p.admin.pedir('PATCH', `/users/${maria}/profile`, { reportsTo: p.admin.id });
    const lista = await ana.pedir('GET', '/users');
    expect(lista.body.map((u: any) => u.id).sort()).toEqual([ana.id, beto.id, maria, doChefe].sort());
    const edicao = await ana.pedir('PATCH', `/users/${maria}/profile`, { name: 'Maria' });
    for (const texto of [lista.texto, edicao.texto]) for (const s of [p.admin.id, outroMaster, 'segundo-master', '"admin"']) expect([s, texto.includes(s)]).toEqual([s, false]);
    expect((await p.admin.pedir('GET', '/users')).body).toHaveLength(6);
  });

  it('cria e troca o perfil de qualquer pessoa, até Administrador; Master responde como perfil inventado', async () => {
    for (const role of ['gerente', 'operador', 'leitor']) {
      expect((await ana.pedir('POST', '/users', p.novoUsuario({ role }))).body.role).toBe(role);
      expect((await ana.pedir('PATCH', `/users/${doChefe}/role`, { role })).body.role).toBe(role);
    }
    const [criarMaster, criarInventado] = [await ana.pedir('POST', '/users', p.novoUsuario({ role: 'admin' })), await ana.pedir('POST', '/users', p.novoUsuario({ role: 'dono' }))];
    expect([criarMaster.status, criarMaster.texto]).toEqual([400, criarInventado.texto]);
    const [darMaster, darInventado] = [await ana.pedir('PATCH', `/users/${doChefe}/role`, { role: 'admin' }), await ana.pedir('PATCH', `/users/${doChefe}/role`, { role: 'dono' })];
    expect([darMaster.status, darMaster.texto]).toEqual([400, darInventado.texto]);
    expect(darMaster.texto).not.toContain('admin');
    expect((await p.users.findById(doChefe))!.role).toBe('leitor');
    expect((await ana.pedir('PATCH', `/users/${ana.id}/role`, { role: 'leitor' })).status).toBe(403);
  });

  it('quem vira Master no mesmo instante não é rebaixado por um Administrador', async () => {
    const u = await p.usuario(p.admin);
    await p.users.setRole(u, 'admin', p.admin.id);
    await expect(p.users.setRole(u, 'leitor', ana.id)).rejects.toThrow('usuário não encontrado');
    await expect(p.users.setRole(maria, 'admin', ana.id)).rejects.toThrow('usuário não encontrado');
  });

  it('administra por completo quem o Master cadastrou, inclusive reativar quem ele desativou', async () => {
    const u = await p.usuario(p.admin);
    await p.admin.pedir('PATCH', `/users/${u}/active`, { active: false });
    for (const [m, r, c] of mudancas(u).filter(([, , c]) => (c as any)?.de !== 'admin')) expect([m, r, (await ana.pedir(m, r, c)).status < 300]).toEqual([m, r, true]);
  });

  it('assumir a conta de quem tinha acesso ao especial não dá acesso a ele', async () => {
    const secreto = await p.cliente(p.admin, { name: 'Segredo SA' });
    const u = await p.usuario(p.admin);
    await p.conceder(p.admin, u, secreto, 'write');
    await p.marcar(secreto);
    expect((await ana.pedir('PATCH', `/users/${u}/password`, { password: 'trocada-por-ana' })).status).toBe(204);
    expect((await ana.pedir('PATCH', `/users/${u}/role`, { role: 'gerente' })).status).toBe(200);
    const como = await p.entrarComo(u);
    for (const r of ['/me/clients', '/clients', '/grants', '/me/consultas/equipe']) expect([r, /Segredo/.test((await como.pedir('GET', r)).texto)]).toEqual([r, false]);
    expect((await ana.pedir('GET', `/grants/user/${u}`)).body).toEqual([]);
  });

  it('superior: qualquer pessoa que ele vê; o Master responde como inexistente', async () => {
    const [real, falso] = [await ana.pedir('PATCH', `/users/${maria}/profile`, { reportsTo: outroMaster }), await ana.pedir('PATCH', `/users/${maria}/profile`, { reportsTo: randomUUID() })];
    expect([real.status, real.texto]).toEqual([403, falso.texto]);
    expect((await ana.pedir('POST', '/users', p.novoUsuario({ reportsTo: outroMaster }))).texto).toBe(falso.texto);
  });

  it('nas consultas, vê a equipe toda, menos os Masters e o que eles consultaram', async () => {
    const cliente = await p.cliente(p.admin);
    for (const [userId, tool] of [[p.admin.id, 'do-master'], [doChefe, 'da-equipe']]) {
      await p.store.append('tool_calls', { id: randomUUID(), at: new Date().toISOString(), userId, clientId: cliente, tokenId: null, tool, channel: 'mcp', result: 'ok' });
    }
    expect((await ana.pedir('GET', '/me/consultas/equipe')).texto).not.toContain(p.admin.id);
    const r = await ana.pedir('GET', '/me/consultas');
    expect([r.texto.includes('da-equipe'), r.texto.includes('do-master')]).toEqual([true, false]);
    expect((await ana.pedir('GET', `/me/consultas?usuario=${p.admin.id}`)).texto).toBe((await ana.pedir('GET', `/me/consultas?usuario=${randomUUID()}`)).texto);
    expect((await p.admin.pedir('GET', '/me/consultas')).texto).toContain('do-master');
  });

  it('nem o próprio perfil, nem o login, nem os relatórios salvos dizem que há um Master', async () => {
    await p.admin.pedir('PATCH', `/users/${ana.id}/profile`, { reportsTo: p.admin.id });
    const eu = await ana.pedir('GET', '/auth/me');
    expect([eu.body.id, eu.body.createdBy, eu.body.reportsTo]).toEqual([ana.id, null, null]);
    expect((await p.login(ana.id)).user).toMatchObject({ id: ana.id, createdBy: null, reportsTo: null });
    const cliente = await p.cliente(p.admin);
    const receita = (id: string, userId: string) => ({ id, clientId: cliente, userId, nome: id, descricao: '', escopo: 'empresa', passos: [], criadaEm: '', atualizadaEm: '', usos: 0, ultimoUso: null });
    await p.store.append('receitas', receita('do-master', p.admin.id)); await p.store.append('receitas', receita('de-beto', beto.id));
    const donos = async (q: Pessoa) => Object.fromEntries((await q.pedir('GET', `/clients/${cliente}/receitas`)).body.map((r: any) => [r.id, r.dono]));
    const nomeDeBeto = (await p.users.findById(beto.id))!.username;
    expect(await donos(ana)).toEqual({ 'do-master': '(usuário removido)', 'de-beto': nomeDeBeto });
    expect(await donos(p.admin)).toEqual({ 'do-master': 'chefe', 'de-beto': nomeDeBeto });
  });

  it('salva e apaga relatório da empresa pelo MCP, como o Master; o operador, não', async () => {
    const clientId = await p.cliente(p.admin);
    const salvar = async (quem: Pessoa) => {
      const agentToken = (await quem.pedir('POST', '/me/tokens', { name: 'x' })).body.plaintext;
      return p.interno('/internal/receitas/salvar', { agentToken, clientId, nome: 'Vendas', descricao: 'vendas do mês', escopo: 'empresa', passos: [{ tool: 'mge_dbexplorer_query', args: { sql: 'SELECT 1 FROM DUAL' } }] });
    };
    const operador = await p.pessoa('operador');
    await p.conceder(p.admin, operador.id, clientId, 'write');
    expect([(await salvar(ana)).status, (await salvar(operador)).status]).toEqual([200, 403]);
  });
});
