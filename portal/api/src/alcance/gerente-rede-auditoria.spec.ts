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
    antigo = await p.cliente(p.admin, { vpnNetworkId: dividida, especial: true });
    await p.cliente(p.admin, { vpnNetworkId: deFora, especial: true });
    await p.cliente(p.admin, { vpnNetworkId: dividida });
    meu = await p.cliente(ana);
  }, 60000);
  afterAll(() => p.descer());

  it('vê só as VPNs dos clientes do alcance, sem o nome da VPN de fora, nem a anotação da dividida', async () => {
    await estado(deRecebido, 'route_conflict', 'a rota 10.0.0.0/8 se sobrepõe a 10.1.0.0/16 da VPN "vpn-secreta"');
    const r = await ana.pedir('GET', '/vpn-networks');
    expect(r.body.map((x: any) => x.id).sort()).toEqual([deRecebido, dividida].sort());
    // a tela só oferece desconectar a que nenhuma empresa de fora usa
    expect(r.body.find((x: any) => x.id === dividida).podeDesconectar).toBe(false);
    expect(r.body.find((x: any) => x.id === deRecebido).podeDesconectar).toBe(true);
    expect(r.texto).not.toMatch(/vpn-secreta|createdBy|senha-da-vpn/);
    expect(r.body.find((x: any) => x.id === dividida).notes).toBeUndefined();
    expect(r.body.find((x: any) => x.id === deRecebido).notes).toBe('anotação interna');
    expect((await p.admin.pedir('GET', '/vpn-networks')).body).toHaveLength(3);
  });

  it('a anotação some da VPN dividida e da que cita alguém de fora, mesmo na que ele cadastrou', async () => {
    const dela = (await ana.pedir('POST', '/vpn-networks', { label: 'vpn-da-ana', type: 'fortinet-ssl', gateway: 'vpn.exemplo.com:443', username: 'u', password: 's', notes: 'da ana' })).body.id;
    const nota = async (q = ana) => (await q.pedir('GET', '/vpn-networks')).body.find((x: any) => x.id === dela).notes;
    expect(await nota()).toBe('da ana');
    const comum = await p.cliente(ana, { vpnNetworkId: dela });
    const esp = await p.cliente(p.admin, { name: 'Oculta SA', vpnNetworkId: dela, especial: true });
    await p.admin.pedir('PATCH', `/vpn-networks/${dela}`, { notes: 'também liga o servidor novo' });
    expect(await nota()).toBeUndefined();
    await p.admin.pedir('PATCH', `/vpn-networks/${dela}`, { notes: 'era também da OCULTA SA' });
    expect((await p.editar(p.admin, esp, { vpnNetworkId: '' })).status).toBe(200);
    expect(await nota()).toBeUndefined();
    // e a edição dele, sem mexer na anotação, não a apaga
    const editada = await ana.pedir('PATCH', `/vpn-networks/${dela}`, { label: 'vpn-da-ana-2' });
    expect([editada.status, editada.body.label, editada.body.notes, await nota(p.admin)]).toEqual([200, 'vpn-da-ana-2', undefined, 'era também da OCULTA SA']);
    for (const c of [comum, esp]) await p.admin.pedir('DELETE', `/clients/${c}`);
    await p.admin.pedir('DELETE', `/vpn-networks/${dela}`);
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

  it('edita e exclui a cadastrada pelo Master que não é de especial; a dividida e "desconectar todas", não', async () => {
    for (const [m, r, c] of [['PATCH', `/vpn-networks/${dividida}`, { label: 'x' }], ['DELETE', `/vpn-networks/${dividida}`], ['POST', '/vpn-networks/disconnect']] as [string, string, unknown?][]) {
      expect([m, r, (await ana.pedir(m, r, c)).status]).toEqual([m, r, 403]);
    }
    const outra = await rede('vpn-comum');
    const c = await p.cliente(p.admin, { vpnNetworkId: outra });
    expect((await ana.pedir('PATCH', `/vpn-networks/${outra}`, { label: 'novo nome' })).body.label).toBe('novo nome');
    await p.admin.pedir('DELETE', `/clients/${c}`);
  });

  it('a que o Master cadastrou e ainda não ligou a cliente nenhum não aparece; a de um Administrador, sim', async () => {
    const solta = await rede('vpn-a-caminho');
    const deBeto = (await (await p.pessoa('gerente')).pedir('POST', '/vpn-networks', { label: 'vpn-do-beto', type: 'fortinet-ssl', gateway: 'vpn.exemplo.com:443', username: 'u', password: 's' })).body.id;
    const ids = (await ana.pedir('GET', '/vpn-networks')).body.map((x: any) => x.id);
    expect([ids.includes(solta), ids.includes(deBeto)]).toEqual([false, true]);
    expect((await ana.pedir('PATCH', `/vpn-networks/${solta}`, { label: 'x' })).texto).toBe((await ana.pedir('PATCH', `/vpn-networks/${randomUUID()}`, { label: 'x' })).texto);
  });

  it('a VPN sem cliente segue quem a cadastrou na hora, mesmo que o perfil da pessoa mude depois', async () => {
    const criar = async (q: Pessoa, label: string) => (await q.pedir('POST', '/vpn-networks', { label, type: 'fortinet-ssl', gateway: 'vpn.exemplo.com:443', username: 'u', password: 's' })).body.id;
    const [exMaster, novoMaster] = [await p.pessoa('admin'), await p.pessoa('gerente')];
    const [deMaster, deAdministrador] = [await criar(exMaster, 'vpn-de-master'), await criar(novoMaster, 'vpn-de-administrador')];
    await p.users.setRole(exMaster.id, 'gerente', p.admin.id);
    await p.users.setRole(novoMaster.id, 'admin', p.admin.id);
    for (const q of [ana, await p.entrarComo(exMaster.id)]) {
      const r = await q.pedir('GET', '/vpn-networks');
      const ids = r.body.map((x: any) => x.id);
      expect([ids.includes(deMaster), ids.includes(deAdministrador), r.texto.includes('deAdministrador')]).toEqual([false, true, false]);
      for (const m of ['PATCH', 'DELETE']) expect((await q.pedir(m, `/vpn-networks/${deMaster}`, m === 'PATCH' ? { label: 'x' } : undefined)).status).toBe(404);
    }
  });

  it('a anotação que cita o nome completo de um Master não aparece', async () => {
    const m = await p.usuario(p.admin, { role: 'admin', name: 'Fulano de Tal', username: 'login-diferente' });
    const id = await rede('vpn-com-nota');
    const c = await p.cliente(p.admin, { vpnNetworkId: id });
    const nota = async (notes: string) => { await p.admin.pedir('PATCH', `/vpn-networks/${id}`, { notes }); return (await ana.pedir('GET', '/vpn-networks')).body.find((x: any) => x.id === id).notes; };
    expect([await nota('ligar para fulano de tal'), await nota('falar com o administrador da rede')]).toEqual([undefined, 'falar com o administrador da rede']);
    await p.admin.pedir('DELETE', `/clients/${c}`); await p.admin.pedir('DELETE', `/vpn-networks/${id}`); await p.admin.pedir('DELETE', `/users/${m}`);
  });

  it('auditoria: tudo, menos o de Master e o de cliente de fora, inclusive nos totais', async () => {
    await p.store.mutate<any, true>('audit', () => ({ rows: [], result: true }));
    const ev = (actorUserId: string | null, clientId: string | null, action: string) => p.store.append('audit', { id: randomUUID(), at: new Date().toISOString(), actorUserId, tokenId: null, clientId, action, result: 'ok', detail: `detalhe-de-${action}` });
    await ev(maria, null, 'cita vpn-secreta');
    await ev(ana.id, meu, 'dela'); await ev(maria, recebido, 'de-maria'); await ev(maria, null, 'maria-sem-cliente');
    await ev(maria, antigo, 'maria-fora'); await ev(p.admin.id, recebido, 'do-chefe'); await ev(null, recebido, 'sem-autor'); await ev(p.admin.id, null, 'chefe-sem-cliente');
    const r = await ana.pedir('GET', '/audit/events');
    expect(r.body.map((e: any) => e.action).sort()).toEqual(['cita vpn-secreta', 'de-maria', 'dela', 'maria-sem-cliente', 'sem-autor']);
    expect(r.texto).toContain('detalhe-de-maria-sem-cliente');
    expect(r.texto).not.toContain('detalhe-de-cita');
    expect(r.texto).not.toContain(p.admin.id);
    expect(r.texto).not.toContain(antigo);
    expect((await ana.pedir('GET', '/audit/events?limit=1')).body).toHaveLength(1);
    expect((await ana.pedir('GET', '/audit/retention')).body.counts.audit).toBe(5);
    expect((await p.admin.pedir('GET', '/audit/events')).body).toHaveLength(8);
    // nem o movimento de outras empresas, nem o da equipe em cliente que ele não alcança mais, esconde o que ele pode ver
    await p.store.mutate<any, true>('audit', (rows) => ({ rows: [...rows, ...Array.from({ length: 12000 }, (_, i) => ({ id: `r${i}`, at: new Date(Date.now() + 1000 + i).toISOString(), actorUserId: i % 2 ? p.admin.id : maria, tokenId: null, clientId: antigo, action: 'ruido', result: 'ok' }))], result: true }));
    expect((await ana.pedir('GET', '/audit/events')).body).toHaveLength(5);
    expect((await ana.pedir('GET', '/audit/retention')).body.counts.audit).toBe(5);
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
