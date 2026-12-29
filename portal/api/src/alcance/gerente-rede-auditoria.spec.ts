import { randomUUID } from 'crypto';
import { Pessoa, Portal } from './gerente-apoio';

/** AC-01 da #206 (rede): VPN e auditoria só do alcance do gerente. */
describe('gerente: VPN e auditoria', () => {
  let p: Portal; let ana: Pessoa; let maria: string; let meu: string; let recebido: string; let antigo: string;
  const rede = async (label: string) => (await p.admin.pedir('POST', '/vpn-networks', { label, type: 'fortinet-ssl', gateway: 'vpn.exemplo.com:443', username: 'u', password: 'senha-da-vpn', notes: 'anotação interna' })).body.id as string;
  const estado = (id: string, state: string, lastError: string | null = null, haMs = 0) => p.store.mutate<any, true>('vpn_state', (rows) => {
    const s = rows[0] ?? { id: 'singleton', active: {}, agents: {} };
    const at = new Date(Date.now() - haMs).toISOString();
    return { rows: [{ ...s, active: { ...s.active, [id]: at }, agents: { ...s.agents, [id]: { networkId: id, state, lastError, routes: [], connectedAt: at, reportedAt: at } } }], result: true };
  });
  const pedidoDe = async (id: string) => (await p.store.readAll<any>('vpn_state'))[0]?.active[id];
  let deRecebido: string; let deFora: string; let dividida: string;
  beforeAll(async () => {
    p = await Portal.subir();
    ana = await p.pessoa('gerente');
    maria = await p.usuario(ana);
    [deRecebido, deFora, dividida] = [await rede('vpn-recebida'), await rede('vpn-secreta'), await rede('vpn-dividida')];
    recebido = await p.cliente(p.admin, { vpnNetworkId: deRecebido });
    antigo = await p.cliente(p.admin, { vpnNetworkId: dividida });
    await p.cliente(p.admin, { vpnNetworkId: deFora });
    const outro = await p.cliente(p.admin, { vpnNetworkId: dividida });
    for (const c of [recebido, outro]) await p.conceder(p.admin, ana.id, c, 'write');
    meu = await p.cliente(ana);
  }, 60000);
  afterAll(() => p.descer());

  it('vê só as VPNs dos clientes do alcance, sem anotações nem o nome da VPN de outra empresa', async () => {
    await estado(deRecebido, 'route_conflict', 'a rota 10.0.0.0/8 se sobrepõe a 10.1.0.0/16 da VPN "vpn-secreta"');
    const r = await ana.pedir('GET', '/vpn-networks');
    expect(r.body.map((x: any) => x.id).sort()).toEqual([deRecebido, dividida].sort());
    // a tela só oferece desconectar a que nenhuma empresa de fora usa
    expect(r.body.find((x: any) => x.id === dividida).podeDesconectar).toBe(false);
    expect(r.body.find((x: any) => x.id === deRecebido).podeDesconectar).toBe(true);
    expect(r.texto).not.toMatch(/vpn-secreta|anotação|createdBy|senha-da-vpn/);
    expect((await p.admin.pedir('GET', '/vpn-networks')).body).toHaveLength(3);
  });

  it('VPN de fora responde igual a uma inventada', async () => {
    for (const [m, r] of [['GET', 'status'], ['POST', 'test'], ['POST', 'disconnect']]) {
      const falso = await ana.pedir(m, `/vpn-networks/${randomUUID()}/${r}`);
      const real = await ana.pedir(m, `/vpn-networks/${deFora}/${r}`);
      expect([r, real.status, real.texto]).toEqual([r, 404, falso.texto]);
    }
  });

  it('não reinicia nem desconecta a que outra empresa também usa; a só do alcance, desconecta', async () => {
    // conectada; com o informe atrasado; conectando; com erro: em nenhum caso o pedido de conexão muda
    for (const [s, haMs] of [['up', 60_000], ['connecting', 60_000], ['auth_failed', 0], ['up', 0]] as [string, number][]) {
      await estado(dividida, s, null, haMs);
      const pedido = await pedidoDe(dividida);
      const r = await ana.pedir('POST', `/vpn-networks/${dividida}/test`);
      expect([s, haMs, r.status, r.body.ok, await pedidoDe(dividida)]).toEqual([s, haMs, 200, s === 'up' && haMs === 0, pedido]);
    }
    const antes = await pedidoDe(dividida);
    expect((await ana.pedir('POST', `/vpn-networks/${dividida}/disconnect`)).status).toBe(403);
    expect(await pedidoDe(dividida)).toBe(antes);
    await estado(deRecebido, 'up');
    expect((await ana.pedir('POST', `/vpn-networks/${deRecebido}/disconnect`)).status).toBe(204);
    expect(await pedidoDe(deRecebido)).toBeUndefined();
  });

  it('não cadastra, edita, exclui nem desconecta todas', async () => {
    const corpo = { label: 'x', type: 'fortinet-ssl', gateway: 'vpn.exemplo.com:443' };
    for (const [m, r, c] of [['POST', '/vpn-networks', corpo], ['PATCH', `/vpn-networks/${deRecebido}`, { label: 'x' }], ['DELETE', `/vpn-networks/${deRecebido}`], ['POST', '/vpn-networks/disconnect']] as [string, string, unknown?][]) {
      expect([m, r, (await ana.pedir(m, r, c)).status]).toEqual([m, r, 403]);
    }
  });

  it('auditoria: só ele e quem criou, nos clientes do alcance, inclusive nos totais', async () => {
    await p.store.mutate<any, true>('audit', () => ({ rows: [], result: true }));
    const ev = (actorUserId: string | null, clientId: string | null, action: string) => p.store.append('audit', { id: randomUUID(), at: new Date().toISOString(), actorUserId, tokenId: null, clientId, action, result: 'ok', detail: `detalhe-de-${action}` });
    await ev(ana.id, meu, 'dela'); await ev(maria, recebido, 'de-maria'); await ev(maria, null, 'maria-sem-cliente');
    await ev(maria, antigo, 'maria-fora'); await ev(p.admin.id, recebido, 'do-chefe'); await ev(null, recebido, 'sem-autor'); await ev(p.admin.id, null, 'chefe-sem-cliente');
    const r = await ana.pedir('GET', '/audit/events');
    expect(r.body.map((e: any) => e.action).sort()).toEqual(['de-maria', 'dela', 'maria-sem-cliente']);
    expect(r.texto).not.toContain('detalhe-de-maria-sem-cliente');
    expect(r.texto).not.toContain(antigo);
    expect((await ana.pedir('GET', '/audit/events?limit=1')).body).toHaveLength(1);
    expect((await ana.pedir('GET', '/audit/retention')).body.counts.audit).toBe(3);
    expect((await p.admin.pedir('GET', '/audit/events')).body).toHaveLength(7);
    // nem o movimento de outras empresas, nem o da equipe em cliente que ele não alcança mais, esconde o que ele pode ver
    await p.store.mutate<any, true>('audit', (rows) => ({ rows: [...rows, ...Array.from({ length: 12000 }, (_, i) => ({ id: `r${i}`, at: new Date(Date.now() + 1000 + i).toISOString(), actorUserId: i % 2 ? p.admin.id : maria, tokenId: null, clientId: antigo, action: 'ruido', result: 'ok' }))], result: true }));
    expect((await ana.pedir('GET', '/audit/events')).body).toHaveLength(3);
    expect((await ana.pedir('GET', '/audit/retention')).body.counts.audit).toBe(3);
    expect((await ana.pedir('GET', '/audit/api-log')).status).toBe(403);
  });

  it('testes de conexão: só dos clientes do alcance, inclusive nos totais', async () => {
    for (const c of [meu, antigo]) await p.admin.pedir('POST', `/clients/${c}/test`);
    const r = await ana.pedir('GET', '/audit/tests');
    expect(r.body.history.map((t: any) => t.clientId)).toEqual([meu]);
    expect(r.texto).not.toContain(antigo);
    expect((await ana.pedir('GET', '/audit/retention')).body.counts).toEqual({ audit: expect.any(Number), tests: 1 });
    expect((await p.admin.pedir('GET', '/audit/retention')).body.counts.tests).toBe(2);
  });
});
