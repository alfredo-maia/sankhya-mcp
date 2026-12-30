import { Pessoa, Portal } from './gerente-apoio';

/** AC-01 e AC-02 da #206 (VPN): o gerente cadastra e muda VPN, e ela só conecta depois de aprovada. */
describe('gerente: VPN própria', () => {
  let p: Portal; let ana: Pessoa; let beto: Pessoa;
  const corpo = (extra: object = {}) => ({ label: 'vpn-da-ana', type: 'fortinet-ssl', gateway: 'vpn.exemplo.com:443', username: 'u', password: 'senha-da-vpn', ...extra });
  const criar = async (de: Pessoa, extra: object = {}) => (await de.pedir('POST', '/vpn-networks', corpo(extra))).body.id as string;
  const ver = async (de: Pessoa, id: string) => (await de.pedir('GET', '/vpn-networks')).body.find((r: any) => r.id === id);
  const aprovar = async (id: string, versao?: string) => p.admin.pedir('POST', `/vpn-networks/${id}/aprovar`, { versao: versao ?? (await ver(p.admin, id)).updatedAt });
  /** O que o serviço de VPN recebe para conectar. */
  const conectar = async () => (await p.internoGet('/internal/vpn/active')).body.desired.map((d: any) => d.networkId);
  const pedirConexao = (id: string) => p.store.mutate<any, true>('vpn_state', (rows) => {
    const s = rows[0] ?? { id: 'singleton', active: {}, agents: {} };
    const at = new Date().toISOString();
    return { rows: [{ ...s, active: { ...s.active, [id]: at }, agents: { ...s.agents, [id]: { networkId: id, state: 'up', lastError: null, routes: [], connectedAt: at, reportedAt: at } } }], result: true };
  });
  beforeAll(async () => { p = await Portal.subir(); [ana, beto] = [await p.pessoa('gerente'), await p.pessoa('gerente')]; }, 60000);
  afterAll(() => p.descer());

  it('nasce aguardando, não conecta nem à força, e só o administrador aprova', async () => {
    const r = await ana.pedir('POST', '/vpn-networks', corpo({ notes: 'minha' }));
    expect([r.status, r.body.pendente, r.body.podeEditar, r.body.notes]).toEqual([201, true, true, 'minha']);
    expect(r.texto).not.toMatch(/createdBy|senha-da-vpn/);
    const id = r.body.id;
    for (const quem of [ana, p.admin]) expect((await quem.pedir('POST', `/vpn-networks/${id}/test`)).status).toBe(400);
    await pedirConexao(id);
    expect(await conectar()).not.toContain(id);
    for (const quem of [ana, beto]) expect((await quem.pedir('POST', `/vpn-networks/${id}/aprovar`, { versao: r.body.updatedAt })).status).toBe(403);
    const ok = await aprovar(id);
    expect([ok.status, ok.body.pendente]).toEqual([200, false]);
    expect((await ver(ana, id)).pendente).toBe(false);
    await pedirConexao(id);
    expect(await conectar()).toContain(id);
  });

  it('mudar para onde ou com que senha conecta derruba e pede nova aprovação; nome e observação, não', async () => {
    const id = await criar(ana);
    for (const m of [{ gateway: 'outra.exemplo.com:443' }, { type: 'ipsec' }, { username: 'outro' }, { password: 'outra' }, { trustedCert: 'ab'.repeat(32) }, { subnets: ['10.9.0.0/24'] }]) {
      await aprovar(id); await pedirConexao(id);
      const leve = await ana.pedir('PATCH', `/vpn-networks/${id}`, { label: 'novo nome', notes: 'x', gateway: (await ver(ana, id)).gateway });
      expect([leve.status, leve.body.pendente, (await conectar()).includes(id)]).toEqual([200, false, true]);
      const r = await ana.pedir('PATCH', `/vpn-networks/${id}`, m);
      expect([m, r.status, r.body.pendente, r.body.isActive]).toEqual([m, 200, true, false]);
      expect(await conectar()).not.toContain(id);
    }
  });

  it('a VPN que o administrador desligou não volta sem ele', async () => {
    const id = await criar(ana);
    await aprovar(id);
    expect((await p.admin.pedir('PATCH', `/vpn-networks/${id}`, { active: false })).status).toBe(200);
    expect((await ana.pedir('PATCH', `/vpn-networks/${id}`, { active: true })).body.pendente).toBe(true);
  });

  it('aprovar vale só para o que o administrador viu', async () => {
    const id = await criar(ana);
    const visto = (await ver(p.admin, id)).updatedAt;
    await ana.pedir('PATCH', `/vpn-networks/${id}`, { gateway: 'trocada.exemplo.com:443' });
    expect((await aprovar(id, visto)).status).toBe(409);
    expect((await p.admin.pedir('POST', `/vpn-networks/${id}/aprovar`, {})).status).toBe(400);
    expect((await ver(p.admin, id)).pendente).toBe(true);
    expect((await aprovar('00000000-0000-4000-8000-000000000000', visto)).status).toBe(404);
  });

  it('aprovar no meio da edição não aprova a senha que ainda não entrou', async () => {
    const id = await criar(ana);
    const original = p.store.mutate.bind(p.store);
    let aprovacao: Promise<{ status: number }> | null = null;
    const meio = jest.spyOn(p.store, 'mutate').mockImplementation((async (c: string, fn: any) => {
      if (c === 'vpn_secrets' && !aprovacao) {
        const versao = (await p.store.readAll<any>('vpn_networks')).find((r) => r.id === id).updatedAt;
        aprovacao = aprovar(id, versao);
        await new Promise((r) => setTimeout(r, 100));
        expect((await p.store.readAll<any>('vpn_networks')).find((r) => r.id === id).pendente).toBe(true);
      }
      return original(c, fn);
    }) as any);
    const r = await ana.pedir('PATCH', `/vpn-networks/${id}`, { password: 'nova' });
    meio.mockRestore();
    expect([r.status, (await aprovacao!).status]).toEqual([200, 200]);
  });

  it('se o portal cai antes de gravar a senha, a VPN não é aprovada nem conecta até informar a senha de novo', async () => {
    /** Queda entre o cadastro e a senha: a gravação da senha não acontece. */
    const cair = async (fn: () => Promise<{ status: number }>) => {
      const original = p.store.mutate.bind(p.store);
      const queda = jest.spyOn(p.store, 'mutate').mockImplementation((async (c: string, f: any) => { if (c === 'vpn_secrets') throw new Error('queda'); return original(c, f); }) as any);
      const r = await fn();
      queda.mockRestore();
      expect(r.status).toBe(500);
    };
    const id = await criar(ana, { label: 'editada' });
    await aprovar(id); await pedirConexao(id);
    await cair(() => ana.pedir('PATCH', `/vpn-networks/${id}`, { gateway: 'nova.exemplo.com:443', password: 'senha-nova' }));
    await cair(() => ana.pedir('POST', '/vpn-networks', corpo({ label: 'criada' })));
    const nova = (await ana.pedir('GET', '/vpn-networks')).body.find((r: any) => r.label === 'criada').id;
    for (const alvo of [id, nova]) {
      const r = await aprovar(alvo);
      expect([r.status, r.body.message]).toEqual([409, expect.stringContaining('usuário e a senha')]);
      expect((await ana.pedir('PATCH', `/vpn-networks/${alvo}`, { notes: 'x' })).status).toBe(200);
      expect((await aprovar(alvo)).status).toBe(409);
      expect((await ana.pedir('PATCH', `/vpn-networks/${alvo}`, { username: 'so-o-usuario' })).status).toBe(400);
      await pedirConexao(alvo);
      expect(await conectar()).not.toContain(alvo);
      expect((await ana.pedir('PATCH', `/vpn-networks/${alvo}`, { username: 'u2', password: 'completa' })).status).toBe(200);
      expect((await aprovar(alvo)).status).toBe(200);
      await pedirConexao(alvo);
      const d = (await p.internoGet('/internal/vpn/active')).body.desired.find((x: any) => x.networkId === alvo);
      expect([d.username, d.password]).toEqual(['u2', 'completa']);
    }
  });

  it('a do administrador nasce aprovada, e as que já existiam continuam valendo', async () => {
    const id = await criar(p.admin);
    expect(!!(await ver(p.admin, id)).pendente).toBe(false);
    await p.store.mutate<any, true>('vpn_networks', (rows) => ({ rows: rows.map((r) => { const { pendente: _p, createdBy: _c, ...antiga } = r; return r.id === id ? antiga : r; }), result: true }));
    await pedirConexao(id);
    expect(await conectar()).toContain(id);
    expect((await p.admin.pedir('PATCH', `/vpn-networks/${id}`, { gateway: 'nova.exemplo.com:443' })).body.isActive).toBe(true);
    expect(await conectar()).toContain(id);
  });

  it('edita e exclui qualquer uma que vê, enquanto nenhum cliente de fora usa', async () => {
    const minha = await criar(ana);
    const doChefe = await criar(p.admin);
    const comum = await p.cliente(p.admin, { vpnNetworkId: doChefe });
    const pode = async (quem: Pessoa, id: string) => [(await quem.pedir('PATCH', `/vpn-networks/${id}`, { label: 'z' })).status, (await quem.pedir('DELETE', `/vpn-networks/${id}`)).status];
    expect((await ver(ana, doChefe)).podeEditar).toBe(true);
    const deFora = await p.cliente(p.admin, { vpnNetworkId: minha, especial: true });
    // só o especial usa: some até para quem a cadastrou
    expect([await ver(ana, minha), await pode(ana, minha), (await ana.pedir('POST', `/vpn-networks/${minha}/test`)).status]).toEqual([undefined, [404, 404], 404]);
    const dividido = await p.cliente(p.admin, { vpnNetworkId: minha });
    expect([(await ver(ana, minha)).podeEditar, await pode(ana, minha), await pode(beto, minha)]).toEqual([false, [403, 403], [403, 403]]);
    for (const c of [deFora, dividido]) await p.admin.pedir('DELETE', `/clients/${c}`);
    expect(await pode(beto, minha)).toEqual([200, 204]);
    await p.marcar(comum);
    expect([await ver(ana, doChefe), await pode(ana, doChefe)]).toEqual([undefined, [404, 404]]);
  });

  it('tudo fica na auditoria, sem senha', async () => {
    await p.store.mutate<any, true>('audit', () => ({ rows: [], result: true }));
    const id = await criar(ana, { label: 'auditada' });
    await ana.pedir('PATCH', `/vpn-networks/${id}`, { password: 'segredo-novo' });
    await aprovar(id);
    await ana.pedir('DELETE', `/vpn-networks/${id}`);
    const eventos = (await p.store.readAll<any>('audit')).filter((e) => e.action.startsWith('vpn.'));
    expect(eventos.map((e) => [e.action, e.actorUserId])).toEqual([['vpn.create', ana.id], ['vpn.update', ana.id], ['vpn.aprovar', p.admin.id], ['vpn.remove', ana.id]]);
    expect(JSON.stringify(eventos)).toContain('auditada');
    expect(JSON.stringify(eventos)).not.toMatch(/segredo-novo|senha-da-vpn/);
  });
});
