import { randomUUID } from 'crypto';
import { Pessoa, Portal } from './gerente-apoio';

/** AC-03 da #206: o gerente administra só quem criou, e nunca entra como quem alcança mais do que ele. */
describe('gerente: usuários', () => {
  let p: Portal; let ana: Pessoa; let beto: Pessoa; let maria: string; let doChefe: string;
  beforeAll(async () => {
    p = await Portal.subir();
    [ana, beto] = [await p.pessoa('gerente'), await p.pessoa('gerente')];
    maria = await p.usuario(ana);
    doChefe = await p.usuario(p.admin);
  }, 60000);
  afterAll(() => p.descer());
  const mudancas = (id: string): [string, string, unknown?][] => [
    ['PATCH', `/users/${id}/profile`, { name: 'x' }], ['PATCH', `/users/${id}/active`, { active: true }],
    ['PATCH', `/users/${id}/password`, { password: 'trocada-por-ana' }], ['POST', `/users/${id}/mfa/reset`],
    ['GET', `/grants/user/${id}`], ['DELETE', `/users/${id}`],
  ];
  const deEntrar = (id: string): [string, string, unknown?][] => [
    ['PATCH', `/users/${id}/password`, { password: 'trocada-por-ana' }], ['POST', `/users/${id}/mfa/reset`],
    ['PATCH', `/users/${id}/profile`, { phone: '5562999990000' }], ['PATCH', `/users/${id}/profile`, { whatsappAllowed: true }], ['DELETE', `/users/${id}`],
  ];

  it('cria operador e leitor; gerente e administrador, não', async () => {
    for (const role of ['operador', 'leitor']) expect((await ana.pedir('POST', '/users', p.novoUsuario({ role }))).body.role).toBe(role);
    expect((await ana.pedir('POST', '/users', p.novoUsuario({ role: 'admin' }))).status).toBe(403);
    expect((await ana.pedir('POST', '/users', p.novoUsuario({ role: 'gerente' }))).status).toBeGreaterThanOrEqual(400);
    expect((await p.admin.pedir('POST', '/users', p.novoUsuario({ role: 'gerente' }))).status).toBe(201);
  });

  it('vê só quem criou, e os demais respondem como inexistentes', async () => {
    const lista = await ana.pedir('GET', '/users');
    expect(lista.body.map((u: any) => u.id)).toContain(maria);
    expect(lista.body.every((u: any) => u.createdBy === ana.id)).toBe(true);
    expect((await beto.pedir('GET', '/users')).body).toEqual([]);
    const inventado = randomUUID();
    for (const id of [doChefe, beto.id, p.admin.id, ana.id]) {
      for (let i = 0; i < mudancas(id).length; i++) {
        const [m, r, c] = mudancas(id)[i];
        if (id === ana.id && m === 'DELETE') continue; // a própria conta tem recusa própria
        const falso = await ana.pedir(...(mudancas(inventado)[i] as [string, string, unknown]));
        const real = await ana.pedir(m, r, c);
        expect([m, r, real.status, real.texto]).toEqual([m, r, 404, falso.texto]);
      }
    }
    expect(await p.users.validateCredentials((await p.users.findById(doChefe))!.username, 'senha-ficticia-1')).not.toBeNull();
  });

  it('administra por completo quem criou', async () => {
    const u = await p.usuario(ana);
    for (const [m, r, c] of mudancas(u)) expect([m, r, (await ana.pedir(m, r, c)).status < 300]).toEqual([m, r, true]);
  });

  it('se a pessoa alcança mais do que ele, não troca senha, 2FA nem telefone, nem exclui; e não sabe qual é a empresa', async () => {
    const secreto = await p.cliente(p.admin, { name: 'Segredo SA' });
    const u = await p.usuario(ana);
    await p.conceder(p.admin, u, secreto, 'read');
    for (const [m, r, c] of deEntrar(u)) {
      const x = await ana.pedir(m, r, c);
      expect([m, r, x.status]).toEqual([m, r, 403]);
      expect(x.texto).not.toMatch(new RegExp(`Segredo|${secreto}`));
    }
    expect((await ana.pedir('GET', `/grants/user/${u}`)).body).toEqual([]);
    expect((await ana.pedir('GET', '/grants')).texto).not.toContain(secreto);
    expect((await ana.pedir('PATCH', `/users/${u}/active`, { active: false })).status).toBe(200);
  });

  it('vale também quando a pessoa grava onde ele só lê', async () => {
    const c = await p.cliente(p.admin);
    const u = await p.usuario(ana);
    await p.conceder(p.admin, ana.id, c, 'read');
    await p.conceder(p.admin, u, c, 'write');
    for (const [m, r, x] of deEntrar(u)) expect([m, r, (await ana.pedir(m, r, x)).status]).toEqual([m, r, 403]);
    await p.conceder(p.admin, ana.id, c, 'write');
    expect((await ana.pedir('POST', `/users/${u}/mfa/reset`)).status).toBe(200);
  });

  it('não reativa quem o administrador desativou, nem desativando de novo antes', async () => {
    const u = await p.usuario(ana);
    await p.admin.pedir('PATCH', `/users/${u}/active`, { active: false });
    expect((await ana.pedir('PATCH', `/users/${u}/active`, { active: true })).status).toBe(403);
    await ana.pedir('PATCH', `/users/${u}/active`, { active: false });
    expect((await ana.pedir('PATCH', `/users/${u}/active`, { active: true })).status).toBe(403);
    await p.admin.pedir('PATCH', `/users/${u}/active`, { active: true });
    await ana.pedir('PATCH', `/users/${u}/active`, { active: false });
    expect((await ana.pedir('PATCH', `/users/${u}/active`, { active: true })).status).toBe(200);
  });

  it('superior: só ele ou quem criou, e o de fora não aparece', async () => {
    const real = await ana.pedir('PATCH', `/users/${maria}/profile`, { reportsTo: doChefe });
    const falso = await ana.pedir('PATCH', `/users/${maria}/profile`, { reportsTo: randomUUID() });
    expect([real.status, real.texto]).toEqual([403, falso.texto]);
    expect((await ana.pedir('POST', '/users', p.novoUsuario({ reportsTo: doChefe }))).texto).toBe(falso.texto);
    await p.admin.pedir('PATCH', `/users/${maria}/profile`, { reportsTo: p.admin.id });
    expect((await ana.pedir('GET', '/users')).texto).not.toContain(p.admin.id);
    expect((await ana.pedir('PATCH', `/users/${maria}/profile`, { name: 'Maria' })).texto).not.toContain(p.admin.id);
  });

  it('a lista diz o que ele pode em cada pessoa, igual ao que o servidor aceita', async () => {
    const eu = await p.pessoa('gerente');
    const [livre, comAcesso, parada] = [await p.usuario(eu, { role: 'leitor' }), await p.usuario(eu, { role: 'leitor' }), await p.usuario(eu, { role: 'leitor' })];
    await p.conceder(p.admin, comAcesso, await p.cliente(p.admin), 'read');
    await p.admin.pedir('PATCH', `/users/${parada}/active`, { active: false });
    const lista = (await eu.pedir('GET', '/users')).body;
    expect(lista).toHaveLength(3);
    for (const [id, entrar, reativar] of [[livre, true, true], [comAcesso, false, true], [parada, true, false]] as const) {
      expect(lista.find((u: any) => u.id === id).pode).toEqual({ entrar, reativar });
      expect((await eu.pedir('PATCH', `/users/${id}/password`, { password: 'outra-senha-1' })).status).toBe(entrar ? 204 : 403);
      expect((await eu.pedir('PATCH', `/users/${id}/active`, { active: true })).status).toBe(reativar ? 200 : 403);
    }
    expect((await p.admin.pedir('GET', '/users')).body.every((u: any) => u.pode === undefined)).toBe(true);
  });
});
