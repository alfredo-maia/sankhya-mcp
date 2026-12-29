import { Pessoa, Portal } from './gerente-apoio';
import { redeLocal } from '../clients/destino';

/** AC-03 da #206 (VPN): o cliente do gerente não aponta para o servidor do portal nem para a rede de outra empresa. */
describe('gerente: endereço do cliente', () => {
  let p: Portal; let ana: Pessoa; let vpn: string; let agente: string;
  const cred = { erpUser: 'A', erpPassword: 'digitada-agora' };
  /** Nomes que "existem" no teste. */
  const nomes: Record<string, string[]> = { 'erp.exemplo.com': ['203.0.113.10'], 'dentro.exemplo.com': ['203.0.113.10', '172.31.0.5'], 'lan.exemplo.com': ['10.20.0.9'], 'mcp': ['172.31.0.7'], 'portal.exemplo.com': ['198.51.100.7'] };
  const estado = (id: string, state: string, routes: string[]) => p.store.mutate<any, true>('vpn_state', (rows) => {
    const s = rows[0] ?? { id: 'singleton', active: {}, agents: {} };
    const at = new Date().toISOString();
    return { rows: [{ ...s, active: { ...s.active, [id]: at }, agents: { ...s.agents, [id]: { networkId: id, state, lastError: null, routes, connectedAt: at, reportedAt: at } } }], result: true };
  });
  const criar = (extra: object, quem = ana) => quem.pedir('POST', '/clients', p.novoCliente(extra));
  beforeAll(async () => {
    p = await Portal.subir();
    process.env.PORTAL_ENDERECOS_LIBERADOS = '';
    process.env.PORTAL_PUBLIC_URL = 'https://portal.exemplo.com';
    jest.spyOn(redeLocal, 'faixas').mockReturnValue(['172.31.0.0/16']);
    jest.spyOn(redeLocal, 'resolver').mockImplementation(async (n: string) => { if (!nomes[n]) throw new Error('ENOTFOUND'); return nomes[n]; });
    ana = await p.pessoa('gerente');
    vpn = (await p.admin.pedir('POST', '/vpn-networks', { label: 'lan', type: 'fortinet-ssl', gateway: 'vpn.exemplo.com:443', username: 'u', password: 's' })).body.id;
    await p.conceder(p.admin, ana.id, await p.cliente(p.admin, { vpnNetworkId: vpn }), 'write');
    agente = (await ana.pedir('POST', '/me/tokens', { name: 'agente' })).body.plaintext;
  }, 60000);
  afterAll(async () => { jest.restoreAllMocks(); delete process.env.PORTAL_PUBLIC_URL; await p.descer(); });

  it('recusa o próprio servidor, por número ou por nome, mesmo que a VPN alcance', async () => {
    await estado(vpn, 'up', ['0.0.0.0/0']);
    for (const alvo of ['127.0.0.1:3400', '2130706433', '0x7f.1', '0.0.0.0', '169.254.169.254', '[::1]', '[::ffff:127.0.0.1]', '[::ffff:172.31.0.7]', '[fd00::1]', '172.31.0.7:3400', 'mcp:3107', 'dentro.exemplo.com', '198.51.100.7', 'portal.exemplo.com']) {
      const r = await criar({ baseUrl: `http://${alvo}`, vpnNetworkId: vpn });
      expect([alvo, r.status]).toEqual([alvo, 400]);
    }
    for (const alvo of ['ftp://203.0.113.10', 'nao-e-url', 'http://inventado.exemplo.com']) expect([alvo, (await criar({ baseUrl: alvo })).status]).toEqual([alvo, 400]);
  });

  it('sem conseguir conferir o endereço do próprio portal, recusa em vez de deixar passar', async () => {
    const guardado = nomes['portal.exemplo.com'];
    try {
      delete nomes['portal.exemplo.com'];
      for (const alvo of ['198.51.100.7', '203.0.113.10', 'erp.exemplo.com']) expect([alvo, (await criar({ baseUrl: `http://${alvo}` })).status]).toEqual([alvo, 503]);
      nomes['portal.exemplo.com'] = [];
      expect((await criar({ baseUrl: 'http://198.51.100.7' })).status).toBe(503);
      for (const url of ['', 'sem-protocolo']) {
        process.env.PORTAL_PUBLIC_URL = url;
        expect([url, (await criar({ baseUrl: 'http://198.51.100.7' })).status]).toEqual([url, 503]);
      }
      expect((await criar({ baseUrl: 'http://198.51.100.7' }, p.admin)).status).toBe(201);
    } finally { nomes['portal.exemplo.com'] = guardado; process.env.PORTAL_PUBLIC_URL = 'https://portal.exemplo.com'; }
    expect((await criar({ baseUrl: 'http://203.0.113.10' })).status).toBe(201);
  });

  it('IPv6 não é aceito: o portal não sabe quais são os do servidor; o nome que também tem IPv4 vale por ele', async () => {
    Object.assign(nomes, {
      'so6.exemplo.com': ['2606:4700::10'], 'duplo.exemplo.com': ['203.0.113.10', '2606:4700::10'], 'duplo-dentro.exemplo.com': ['172.31.0.7', '2606:4700::10'],
      'disfarcado.exemplo.com': ['203.0.113.10', '::ffff:172.31.0.7'], 'local6.exemplo.com': ['203.0.113.10', 'fd00::7'],
    });
    const situacao = async (alvo: string) => (await criar({ baseUrl: `http://${alvo}` })).status;
    const faixas = jest.spyOn(redeLocal, 'faixas');
    try {
      for (const alvo of ['[2606:4700::10]', '[2a02:4780::1]', 'so6.exemplo.com', 'duplo-dentro.exemplo.com', 'disfarcado.exemplo.com', 'local6.exemplo.com']) expect([alvo, await situacao(alvo)]).toEqual([alvo, 400]);
      faixas.mockReturnValue(['172.31.0.0/16', 'fe80::1/64']);
      expect(await situacao('duplo.exemplo.com')).toBe(201);
      // com IPv6 no servidor, a conexão poderia sair por ele
      faixas.mockReturnValue(['172.31.0.0/16', '2a02:4780::1/48']);
      for (const alvo of ['duplo.exemplo.com', '[2a02:4780::1]']) expect([alvo, await situacao(alvo)]).toEqual([alvo, 400]);
      expect(await situacao('203.0.113.10')).toBe(201);
    } finally { faixas.mockReturnValue(['172.31.0.0/16']); }
  });

  it('endereço público é aceito', async () => {
    for (const alvo of ['https://203.0.113.10:8443', 'http://erp.exemplo.com/mge']) expect([alvo, (await criar({ baseUrl: alvo })).status]).toEqual([alvo, 201]);
  });

  it('rede interna só com a VPN do cliente conectada e alcançando o endereço', async () => {
    const tentar = async (baseUrl: string, vpnNetworkId?: string) => (await criar({ baseUrl, vpnNetworkId })).status;
    await estado(vpn, 'up', ['10.20.0.0/24', '100.64.1.0/24']);
    expect([await tentar('http://10.20.0.9:8180'), await tentar('http://10.20.1.9', vpn), await tentar('http://192.168.0.5', vpn)]).toEqual([400, 400, 400]);
    expect([await tentar('http://10.20.0.9:8180', vpn), await tentar('http://lan.exemplo.com', vpn), await tentar('http://100.64.1.2', vpn)]).toEqual([201, 201, 201]);
    await estado(vpn, 'connecting', ['10.20.0.0/24']);
    expect(await tentar('http://10.20.0.9:8180', vpn)).toBe(400);
  });

  it('vale ao editar o recebido, nos nós do ativador e ao localizar botão', async () => {
    await estado(vpn, 'up', ['10.20.0.0/24']);
    const id = (await criar({ baseUrl: 'http://203.0.113.10' })).body.id;
    const recebido = await p.cliente(p.admin, { baseUrl: 'http://203.0.113.11' });
    await p.conceder(p.admin, ana.id, recebido, 'write');
    const nos = (expectedNodes: string[]) => ({ activator: { actionId: '1', moduleId: '1', cluster: true, enabled: true, expectedNodes } });
    for (const alvo of [id, recebido]) {
      for (const m of [{ baseUrl: 'http://172.31.0.7' }, { baseUrl: 'http://10.20.0.9' }, nos(['203.0.113.12', '172.31.0.7'])]) expect([m, (await p.editar(ana, alvo, { ...m, ...cred })).status]).toEqual([m, 400]);
      expect((await p.editar(ana, alvo, { ...nos(['203.0.113.12']), ...cred })).status).toBe(200);
    }
    expect((await criar({ baseUrl: 'http://203.0.113.10', ...nos(['172.31.0.7']) })).status).toBe(400);
    p.recebido = [];
    expect((await ana.pedir('POST', '/clients/locate-button', { baseUrl: p.urlErp, ...cred, className: 'McpRelayAction' })).status).toBe(400);
    expect(p.recebido).toEqual([]);
  });

  it('confere de novo ao entregar a senha: o nome que passa a apontar para dentro para de funcionar', async () => {
    nomes['muda.exemplo.com'] = ['203.0.113.10'];
    const id = (await criar({ baseUrl: 'http://muda.exemplo.com' })).body.id;
    const abrir = () => p.interno('/internal/resolve', { agentToken: agente, clientId: id });
    expect((await abrir()).status).toBe(200);
    nomes['muda.exemplo.com'] = ['172.31.0.7'];
    const r = await abrir();
    expect(r.status).toBe(400);
    expect(r.texto).not.toContain('senha-guardada');
    expect((await ana.pedir('POST', `/clients/${id}/test`)).status).toBe(400);
    // o administrador assume o endereço: a responsabilidade passa a ser dele
    expect((await p.editar(p.admin, id, { baseUrl: 'http://172.31.0.7', ...cred })).status).toBe(200);
    expect((await abrir()).status).toBe(200);
  });

  it('o vínculo do usuário também confere de novo, antes de mandar qualquer senha', async () => {
    nomes['vinculo.exemplo.com'] = ['203.0.113.10'];
    const id = (await criar({ baseUrl: 'http://vinculo.exemplo.com' })).body.id;
    const enviado = jest.fn(async () => { throw new Error('sem rede no teste'); });
    const original = (p.vinculos as any).post;
    (p.vinculos as any).post = enviado;
    const vincular = () => p.vinculos.link({ sub: ana.id, role: 'gerente' } as any, { clientId: id, login: 'ANA', password: 'senha-da-ana' }, { whatsapp: false });
    try {
      await expect(vincular()).rejects.toThrow();
      expect(enviado).toHaveBeenCalled();
      enviado.mockClear();
      nomes['vinculo.exemplo.com'] = ['172.31.0.7'];
      await expect(vincular()).rejects.toThrow(/próprio servidor/);
      expect(enviado).not.toHaveBeenCalled();
    } finally { (p.vinculos as any).post = original; }
  });

  it('nós gravados pelo próprio ERP: um que aponta para dentro não chega ao MCP', async () => {
    const id = (await criar({ baseUrl: 'http://203.0.113.10', activator: { actionId: '1', moduleId: '1', cluster: true, enabled: true } })).body.id;
    const gravar = (nodes: string[]) => p.interno(`/internal/clients/${id}/activator-nodes`, { nodes });
    const nos = async () => (await p.interno('/internal/resolve', { agentToken: agente, clientId: id })).body.activator.expectedNodes;
    await gravar(['203.0.113.12']);
    expect(await nos()).toEqual(['203.0.113.12']);
    await gravar(['203.0.113.12', '172.31.0.7']);
    expect(await nos()).toEqual([]);
  });

  it('o administrador só assume o endereço quando troca o endereço', async () => {
    const abrir = (id: string) => p.interno('/internal/resolve', { agentToken: agente, clientId: id });
    const outra = (await p.admin.pedir('POST', '/vpn-networks', { label: 'outra', type: 'fortinet-ssl', gateway: 'vpn2.exemplo.com:443', username: 'u', password: 's' })).body.id;
    await estado(vpn, 'up', ['10.20.0.0/24']);
    const ativador = (expectedNodes: string[]) => ({ activator: { actionId: '1', moduleId: '1', cluster: true, enabled: true, expectedNodes } });
    const novo = async () => (await criar({ baseUrl: 'http://10.20.0.9:8180', vpnNetworkId: vpn, ...ativador(['10.20.0.10']) })).body.id as string;
    // tirar ou trocar a VPN, os nós, o modo ou o nome não aprova o endereço que o gerente escreveu
    for (const m of [{ vpnNetworkId: '' }, { vpnNetworkId: outra }, { baseUrl: 'http://10.20.0.9:8180/', vpnNetworkId: '' }, { ...ativador(['10.20.0.11']), vpnNetworkId: '' }, { name: 'Renomeado', vpnNetworkId: '' }]) {
      const id = await novo();
      expect((await abrir(id)).status).toBe(200);
      expect([m, (await p.editar(p.admin, id, { ...m, ...cred })).status]).toEqual([m, 200]);
      const r = await abrir(id);
      expect([m, r.status]).toEqual([m, 400]);
      expect(r.texto).not.toContain('digitada-agora');
    }
    // trocando o endereço, assume; os nós do servidor anterior não vão junto, os que ele informar sim
    const id = await novo();
    expect((await p.editar(p.admin, id, { baseUrl: 'http://172.31.0.7', ...cred })).status).toBe(200);
    expect([(await abrir(id)).status, (await abrir(id)).body.activator.expectedNodes]).toEqual([200, []]);
    const com = await novo();
    await p.editar(p.admin, com, { baseUrl: 'http://172.31.0.7', ...ativador(['172.31.0.8']), ...cred });
    expect((await abrir(com)).body.activator.expectedNodes).toEqual(['172.31.0.8']);
  });

  it('para o administrador nada muda', async () => {
    const id = (await criar({ baseUrl: 'http://172.31.0.7' }, p.admin)).body.id;
    await p.conceder(p.admin, ana.id, id, 'write');
    expect((await p.interno('/internal/resolve', { agentToken: agente, clientId: id })).status).toBe(200);
    // o gerente muda só o nome: o endereço continua sendo o do administrador
    expect((await p.editar(ana, id, { name: 'Outro nome' })).status).toBe(200);
    expect((await p.interno('/internal/resolve', { agentToken: agente, clientId: id })).status).toBe(200);
    expect(JSON.stringify((await ana.pedir('GET', '/clients')).body)).not.toContain('destinoDoGerente');
  });
});
