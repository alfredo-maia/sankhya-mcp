import { Portal, SENHA_ERP } from './gerente-apoio';

/** AC-04 da #206 (rede): duas pessoas salvando o mesmo cliente no mesmo instante. */
describe('edições simultâneas do mesmo cliente', () => {
  jest.setTimeout(30000); // o armazenamento é lento de propósito
  let p: Portal;
  beforeAll(async () => {
    p = await Portal.subir();
    // armazenamento lento: as edições se cruzam sempre, e não só quando a máquina deixa
    const [ler, gravar] = [p.store.readAll.bind(p.store), p.store.mutate.bind(p.store)];
    const demora = (c: string) => (c === 'clients' || c === 'client_secrets' ? new Promise((r) => setTimeout(r, Math.random() * 15)) : null);
    jest.spyOn(p.store, 'readAll').mockImplementation(async (c: string) => { const rows = await ler<any>(c); await demora(c); return rows; });
    jest.spyOn(p.store, 'mutate').mockImplementation((async (c: string, fn: any) => { await demora(c); return gravar(c, fn); }) as any);
  }, 60000);
  afterAll(() => p.descer());

  it('nenhuma desfaz a outra', async () => {
    for (let i = 0; i < 10; i++) {
      const id = await p.cliente(p.admin);
      const r = await Promise.all([{ name: 'Nome novo' }, { environment: 'Novo' }, { website: 'https://exemplo.com' }].map((c) => p.admin.pedir('PATCH', `/clients/${id}`, c)));
      expect(r.map((x) => x.status)).toEqual([200, 200, 200]);
      const c = (await p.admin.pedir('GET', `/clients/${id}`)).body;
      expect([c.name, c.environment, c.website]).toEqual(['Nome novo', 'Novo', 'https://exemplo.com']);
    }
  });

  it('a senha de uma nunca fica com o endereço da outra, nem num teste no meio', async () => {
    const ana = await p.pessoa('gerente');
    const a = p.urlErp; const b = a.replace('127.0.0.1', 'localhost');
    const host = (u: string) => new URL(u).host;
    for (let i = 0; i < 10; i++) {
      const id = await p.cliente(p.admin, { baseUrl: 'http://127.0.0.1:9' });
      await p.conceder(p.admin, ana.id, id, 'write');
      p.recebido = [];
      const muda = (baseUrl: string, erpPassword: string) => ana.pedir('PATCH', `/clients/${id}`, { baseUrl, erpUser: 'U', erpPassword });
      const testa = () => ana.pedir('POST', `/clients/${id}/test`);
      await Promise.all([muda(a, 'senha-do-a'), testa(), muda(b, 'senha-do-b'), testa()]);
      await testa();
      const em = (u: string) => p.recebido.filter((r) => r.startsWith(host(u))).join();
      expect(p.recebido.length).toBeGreaterThan(0);
      expect([em(a).includes('senha-do-b'), em(b).includes('senha-do-a'), p.recebido.join().includes(SENHA_ERP)]).toEqual([false, false, false]);
    }
  });

  it('excluir junto com editar não deixa resto do cliente', async () => {
    for (let i = 0; i < 5; i++) {
      const id = await p.cliente(p.admin);
      await Promise.all([p.admin.pedir('PATCH', `/clients/${id}`, { erpPassword: 'outra' }), p.admin.pedir('DELETE', `/clients/${id}`), p.admin.pedir('PATCH', `/clients/${id}`, { erpPassword: 'mais-uma' })]);
      expect((await p.store.readAll<any>('client_secrets')).filter((s) => s.clientId === id)).toEqual([]);
    }
  });
});
