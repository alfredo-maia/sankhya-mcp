import { Pessoa, Portal, SENHA_ERP } from './gerente-apoio';

/** AC-02 da #206: o gerente não leva a senha guardada para um servidor dele. */
describe('gerente: credencial guardada', () => {
  let p: Portal; let ana: Pessoa; let recebido: string;
  beforeAll(async () => {
    p = await Portal.subir();
    ana = await p.pessoa('gerente');
    recebido = await p.cliente(p.admin);
    await p.conceder(p.admin, ana.id, recebido, 'write');
  }, 60000);
  afterAll(() => p.descer());
  beforeEach(() => { p.recebido = []; });
  const mudar = (corpo: object, id = recebido) => ana.pedir('PATCH', `/clients/${id}`, corpo);
  const ativador = (expectedNodes: string[]) => ({ activator: { actionId: '1', moduleId: '1', cluster: true, enabled: true, expectedNodes } });

  it('trocar endereço, tipo, nós ou VPN sem as credenciais é recusado e não muda nada', async () => {
    const rede = await p.store.mutate<any, string>('vpn_networks', (rows) => ({ rows: [...rows, { id: 'rede-da-ana', label: 'x', createdBy: ana.id }], result: 'rede-da-ana' }));
    const antes = (await p.admin.pedir('GET', `/clients/${recebido}`)).body;
    for (const c of [{ baseUrl: p.urlErp }, { baseUrl: p.urlErp, erpUser: 'OUTRO' }, { apiType: 'legacy_token' }, ativador(['127.0.0.1']), { vpnNetworkId: rede }]) {
      const r = await mudar(c);
      expect([c, r.status]).toEqual([c, 400]);
    }
    expect((await p.admin.pedir('GET', `/clients/${recebido}`)).body).toEqual(antes);
    await ana.pedir('POST', `/clients/${recebido}/test`);
    expect(p.recebido).toEqual([]);
  });

  it('com as credenciais novas muda, e só elas chegam ao endereço novo', async () => {
    expect((await mudar({ baseUrl: p.urlErp, erpUser: 'NOVO', erpPassword: 'digitada-agora' })).status).toBe(200);
    await ana.pedir('POST', `/clients/${recebido}/test`);
    expect(p.recebido.join()).toContain('digitada-agora');
    expect(p.recebido.join()).not.toContain(SENHA_ERP);
  });

  it('se o portal cair no meio da gravação, nenhuma senha vai para o servidor errado', async () => {
    const velho = p.urlErp;
    const novo = velho.replace('127.0.0.1', 'localhost'); // o mesmo Sankhya falso, separado pelo nome do servidor
    const troca = { baseUrl: novo, erpUser: 'NOVO', erpPassword: 'digitada-agora' };
    const em = (url: string) => p.recebido.filter((r) => r.startsWith(new URL(url).host)).join();
    for (const interrompida of [1, 2, 3]) {
      p.recebido = [];
      const id = await p.cliente(p.admin, { baseUrl: velho });
      await p.conceder(p.admin, ana.id, id, 'write');
      const original = p.store.mutate.bind(p.store);
      let n = 0;
      const queda = jest.spyOn(p.store, 'mutate').mockImplementation(((colecao: string, fn: any) => {
        if (['clients', 'client_secrets'].includes(colecao) && ++n === interrompida) return Promise.reject(new Error('queda'));
        return original(colecao, fn);
      }) as any);
      const r = await mudar(troca, id);
      queda.mockRestore();
      expect([interrompida, r.status]).toEqual([interrompida, 500]);
      await ana.pedir('POST', `/clients/${id}/test`);
      expect([interrompida, em(novo).includes(SENHA_ERP), em(velho).includes('digitada-agora')]).toEqual([interrompida, false, false]);
      // salvar de novo conclui a troca
      expect((await mudar(troca, id)).status).toBe(200);
      p.recebido = [];
      await ana.pedir('POST', `/clients/${id}/test`);
      expect([em(novo).includes('digitada-agora'), em(velho)]).toEqual([true, '']);
    }
  });

  it('edição recusada por número de WhatsApp inválido não troca a senha', async () => {
    const id = await p.cliente(p.admin, { baseUrl: p.urlErp });
    const r = await p.admin.pedir('PATCH', `/clients/${id}`, { whatsappNumber: '123', erpPassword: 'digitada-agora' });
    expect(r.status).toBe(400);
    await p.admin.pedir('POST', `/clients/${id}/test`);
    expect(p.recebido.join()).toContain(SENHA_ERP);
    expect(p.recebido.join()).not.toContain('digitada-agora');
  });

  it('salvar com o mesmo endereço não pede a senha, e a resposta nunca a traz', async () => {
    const id = await p.cliente(ana, { baseUrl: p.urlErp });
    const r = await mudar({ baseUrl: p.urlErp, vpnNetworkId: '', name: 'Outro' }, id);
    expect(r.status).toBe(200);
    for (const x of [r, await ana.pedir('GET', '/clients'), await ana.pedir('GET', '/me/clients'), await ana.pedir('POST', `/clients/${id}/test`)]) expect(x.texto).not.toContain(SENHA_ERP);
    expect(p.recebido.join()).toContain(SENHA_ERP); // no endereço original a senha continua valendo
  });

  it('VPN de fora do alcance não é ligada nem revelada', async () => {
    await p.store.mutate<any, true>('vpn_networks', (rows) => ({ rows: [...rows, { id: 'rede-do-chefe', label: 'x' }], result: true }));
    const cred = { erpUser: 'A', erpPassword: 'digitada-agora' };
    const real = await mudar({ vpnNetworkId: 'rede-do-chefe', ...cred });
    const falsa = await mudar({ vpnNetworkId: 'inventada', ...cred });
    expect([real.status, real.texto]).toEqual([404, falsa.texto]);
    expect((await ana.pedir('POST', '/clients', p.novoCliente({ vpnNetworkId: 'rede-do-chefe' }))).status).toBe(404);
  });

  it('para o administrador nada muda: troca o endereço e mantém a senha', async () => {
    const id = await p.cliente(p.admin);
    expect((await p.admin.pedir('PATCH', `/clients/${id}`, { baseUrl: p.urlErp })).status).toBe(200);
    await p.admin.pedir('POST', `/clients/${id}/test`);
    expect(p.recebido.join()).toContain(SENHA_ERP);
  });
});
