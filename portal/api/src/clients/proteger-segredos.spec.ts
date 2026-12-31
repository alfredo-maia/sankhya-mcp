import { Pessoa, Portal } from '../alcance/gerente-apoio';

/** #204: a proteção de senhas e chaves vem ligada em todo cliente, e só o Master a desliga, com registro. */
describe('proteção de senhas e chaves', () => {
  let p: Portal; let gerente: Pessoa; let operador: Pessoa; let a: string; let b: string;
  beforeAll(async () => {
    p = await Portal.subir();
    [gerente, operador] = [await p.pessoa('gerente'), await p.pessoa('operador')];
    a = await p.cliente(p.admin, { name: 'Alfa SA', features: { security: { oauthOnly: false, mascararDados: true } } });
    b = await p.cliente(p.admin, { name: 'Beta SA' });
  }, 60000);
  afterEach(() => salvar(p.admin, a, true));
  afterAll(() => p.descer());

  const salvar = (q: Pessoa, id: string, protegerSegredos?: boolean, mais = {}) =>
    q.pedir('PATCH', `/clients/${id}`, { features: { security: { oauthOnly: false, protegerSegredos, ...mais } } });
  const guardado = async (id: string) => (await p.store.readAll<any>('clients')).find((c) => c.id === id).features?.security ?? {};
  const eventos = async (id = a) => (await p.store.readAll<any>('audit'))
    .filter((e) => e.action === 'cliente.senhas-protegidas' && e.clientId === id).map((e) => [e.actorUserId, `${e.result} ${e.detail}`]);

  it('ligada sem precisar gravar; desligar vale só naquele cliente, chega ao MCP e fica registrado', async () => {
    const agentToken = (await p.admin.pedir('POST', '/me/tokens', { name: 't' })).body.plaintext;
    const noMcp = async (clientId: string) => (await p.interno('/internal/resolve', { agentToken, clientId })).body.features?.security?.protegerSegredos;
    expect([await guardado(a), await noMcp(a), await eventos()]).toEqual([expect.not.objectContaining({ protegerSegredos: expect.anything() }), undefined, []]);
    expect((await salvar(p.admin, a, false)).status).toBe(200);
    expect([await noMcp(a), await noMcp(b), (await guardado(a)).mascararDados]).toEqual([false, undefined, true]);
    // salvar outra coisa, ou outra opção de segurança, não muda
    await p.admin.pedir('PATCH', `/clients/${a}`, { name: 'Alfa SA' });
    await salvar(p.admin, a, undefined, { mascararDados: false });
    expect([await noMcp(a), await eventos()]).toEqual([false, [[p.admin.id, 'ok desligada']]]);
    await salvar(p.admin, a, true);
    expect([await noMcp(a), await eventos()]).toEqual([undefined, [[p.admin.id, 'ok desligada'], [p.admin.id, 'ok ligada']]]);
  });

  it('o Administrador não liga nem desliga, por nenhum caminho, e salva o resto', async () => {
    for (const antes of [true, false]) {
      await salvar(p.admin, a, antes);
      const total = (await eventos()).length;
      const tentativas = [{ security: { oauthOnly: false, protegerSegredos: !antes } }, ...(antes ? [] : [null, { security: null }])];
      for (const features of tentativas) {
        const r = await gerente.pedir('PATCH', `/clients/${a}`, { name: 'Mudou', features });
        expect([antes, features, r.status, /master/i.test(r.texto)]).toEqual([antes, features, 403, false]);
      }
      expect((await salvar(gerente, a, antes, { bloquearSensiveis: true })).status).toBe(200);
      const c = (await p.admin.pedir('GET', `/clients/${a}`)).body;
      expect([c.name, (await guardado(a)).protegerSegredos, (await guardado(a)).bloquearSensiveis, (await eventos()).length]).toEqual(['Alfa SA', antes ? undefined : false, true, total]);
    }
    expect((await gerente.pedir('POST', '/clients', p.novoCliente({ features: { security: { oauthOnly: false, protegerSegredos: false } } }))).status).toBe(403);
    expect((await gerente.pedir('POST', '/clients', p.novoCliente({ features: { security: { oauthOnly: false, protegerSegredos: true } } }))).status).toBe(201);
    expect((await salvar(operador, a, false)).status).toBe(403);
  });

  it('cliente cadastrado já desligado também é registrado; valor que não é sim ou não é recusado', async () => {
    const c = await p.cliente(p.admin, { name: 'Gama SA', features: { security: { oauthOnly: false, protegerSegredos: false } } });
    expect(await eventos(c)).toEqual([[p.admin.id, 'ok desligada']]);
    expect((await p.admin.pedir('PATCH', `/clients/${a}`, { features: { security: { oauthOnly: false, protegerSegredos: 'false' } } })).status).toBe(400);
  });

  it('sem registro não desliga', async () => {
    const original = (p.store.append as any).bind(p.store);
    const queda = jest.spyOn(p.store, 'append').mockImplementation((async (c: string, x: any) => { if (c === 'audit') throw new Error('queda'); return original(c, x); }) as any);
    expect((await salvar(p.admin, a, false)).status).toBe(500);
    queda.mockRestore();
    expect((await guardado(a)).protegerSegredos).toBeUndefined();
  });
});
