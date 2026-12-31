import { randomUUID } from 'crypto';
import { AccessRiskService } from '../access-risk/access-risk.service';
import { Pessoa, Portal } from './gerente-apoio';

/** #213: o cliente especial só existe para o administrador, mesmo para quem já tinha acesso. */
describe('cliente especial', () => {
  let p: Portal; let gerente: Pessoa; let operador: Pessoa; let leitor: Pessoa; let nova: string; let comum: string;
  const numero = '62991230001';
  const whatsapp = { whatsapp: { enabled: true } };
  beforeAll(async () => {
    p = await Portal.subir();
    [gerente, operador, leitor] = [await p.pessoa('gerente'), await p.pessoa('operador'), await p.pessoa('leitor')];
    nova = await p.cliente(p.admin, { name: 'Segredo SA', whatsappNumber: numero, features: whatsapp });
    comum = await p.cliente(p.admin, { name: 'Comum SA', whatsappNumber: numero, features: whatsapp });
    for (const [q, a] of [[operador, 'write'], [leitor, 'read']] as const) for (const c of [nova, comum]) await p.conceder(p.admin, q.id, c, a);
  }, 60000);
  afterEach(() => p.marcar(nova, false));
  afterAll(() => p.descer());

  const token = async (q: Pessoa) => (await q.pedir('POST', '/me/tokens', { name: 't' })).body.plaintext as string;
  const noMcp = async (agentToken: string) => ({
    lista: (await p.interno('/internal/my-clients', { agentToken })).body.clients.map((c: any) => c.clientId).sort(),
    abrir: (await p.interno('/internal/resolve', { agentToken, clientId: nova })),
    aberta: (await p.interno('/internal/check', { agentToken, clientId: nova })),
  });

  it('some na hora do portal e do MCP para gerente, operador e leitor, e volta ao desmarcar', async () => {
    for (const q of [gerente, operador, leitor]) {
      const t = await token(q);
      const antes = await noMcp(t);
      expect([antes.lista, antes.abrir.status < 300, antes.aberta.status < 300]).toEqual([[nova, comum].sort(), true, true]);
      await p.marcar(nova);
      const depois = await noMcp(t);
      expect([depois.lista, depois.abrir.status, depois.aberta.status]).toEqual([[comum], 403, 403]);
      expect(depois.abrir.texto + depois.aberta.texto).not.toMatch(/Segredo|especial/);
      const meus = await q.pedir('GET', '/me/clients');
      expect([meus.body.map((c: any) => c.id), /Segredo|especial/.test(meus.texto)]).toEqual([[comum], false]);
      await p.marcar(nova, false);
      expect((await noMcp(t)).lista).toEqual(antes.lista);
    }
  });

  it('o administrador continua vendo, usando e sabendo que é especial', async () => {
    await p.marcar(nova);
    const t = await token(p.admin);
    const r = await noMcp(t);
    expect([r.lista.includes(nova), r.abrir.status < 300, r.aberta.status < 300]).toEqual([true, true, true]);
    expect((await p.admin.pedir('GET', '/clients')).body.find((c: any) => c.id === nova).especial).toBe(true);
  });

  it('só o administrador marca; para o gerente a marca responde como campo inventado', async () => {
    for (const especial of [true, false]) {
      for (const [m, rota, corpo] of [['PATCH', `/clients/${comum}`, {}], ['POST', '/clients', p.novoCliente()]] as [string, string, object][]) {
        const real = await gerente.pedir(m, rota, { ...corpo, especial });
        const falso = await gerente.pedir(m, rota, { ...corpo, inventado: especial });
        expect([m, real.status, real.texto]).toEqual([m, 400, falso.texto.replace('inventado', 'especial')]);
      }
    }
    expect((await p.admin.pedir('GET', `/clients/${comum}`)).body.especial).toBeFalsy();
    expect((await gerente.pedir('PATCH', `/clients/${comum}`, { name: 'Comum SA' })).texto).not.toContain('especial');
  });

  it('nem o "não" da marca chega ao gerente depois de desmarcar', async () => {
    await p.marcar(comum); await p.marcar(comum, false);
    for (const rota of ['/clients', `/clients/${comum}`, '/me/clients']) expect([rota, (await gerente.pedir('GET', rota)).texto.includes('especial')]).toEqual([rota, false]);
  });

  it('editar outra coisa não tira a marca, e marcar fica na auditoria', async () => {
    await p.marcar(nova);
    expect((await p.admin.pedir('PATCH', `/clients/${nova}`, { name: 'Segredo SA' })).body.especial).toBe(true);
    const eventos = (await p.admin.pedir('GET', '/audit/events')).body.filter((e: any) => e.action === 'cliente.especial' && e.clientId === nova);
    expect(eventos[0]).toMatchObject({ actorUserId: p.admin.id, detail: 'marcado' });
  });

  it('a marca não muda sem registro, e a falha no meio não apaga o rastro', async () => {
    const eventos = async () => (await p.store.readAll<any>('audit')).filter((e) => e.action === 'cliente.especial' && e.clientId === nova).map((e) => `${e.result} ${e.detail}`);
    const marcado = async () => !!(await p.store.readAll<any>('clients')).find((c) => c.id === nova).especial;
    const trocar = (especial: boolean, mais = {}) => p.admin.pedir('PATCH', `/clients/${nova}`, { especial, ...mais });
    const falhar = (metodo: 'append' | 'mutate', colecao: string) => {
      const original = (p.store[metodo] as any).bind(p.store);
      return jest.spyOn(p.store, metodo).mockImplementation((async (c: string, x: any) => { if (c === colecao) throw new Error('queda'); return original(c, x); }) as any);
    };
    await p.marcar(nova);
    // auditoria fora do ar: não desmarca nem mexe na credencial, mesmo trocando o endereço junto
    const credencial = async () => (await p.store.readAll<any>('client_secrets')).find((s) => s.clientId === nova);
    const guardada = await credencial();
    const v = (await p.admin.pedir('GET', `/clients/${nova}`)).body.updatedAt;
    let queda = falhar('append', 'audit');
    expect((await trocar(false)).status).toBe(500);
    expect((await trocar(false, { baseUrl: 'http://203.0.113.9:8180', erpUser: 'u2', erpPassword: 'outra', versao: v })).status).toBe(500);
    queda.mockRestore();
    expect([await marcado(), await credencial()]).toEqual([true, guardada]);
    // cadastro não grava: continua marcado, e a tentativa fica registrada
    let antes = (await eventos()).length;
    queda = falhar('mutate', 'clients');
    expect((await trocar(false)).status).toBe(500);
    queda.mockRestore();
    expect([await marcado(), (await eventos()).slice(antes)]).toEqual([true, ['ok desmarcado', 'error desmarcado: não gravado']]);
    // cai depois do cadastro, ao gravar a credencial: desmarcou, e está registrado
    antes = (await eventos()).length;
    const versao = (await p.admin.pedir('GET', `/clients/${nova}`)).body.updatedAt;
    queda = falhar('mutate', 'client_secrets');
    expect((await trocar(false, { erpPassword: 'outra', versao })).status).toBe(500);
    queda.mockRestore();
    expect([await marcado(), (await eventos()).slice(antes)]).toEqual([false, ['ok desmarcado']]);
  });

  it('o token do login pelo WhatsApp, feito antes, não mostra mais o nome da empresa', async () => {
    const criado = (await operador.pedir('POST', '/me/tokens', { name: 'x', clientIds: [nova] })).body.token.id;
    // como o login pelo WhatsApp grava (wa-login.service.ts)
    await p.store.mutate<any, true>('agent_tokens', (rows) => ({ rows: rows.map((r) => (r.id === criado ? { ...r, purpose: 'whatsapp', name: 'WhatsApp da empresa · Segredo SA' } : r)), result: true }));
    const nome = async () => (await operador.pedir('GET', '/me/tokens')).body.find((x: any) => x.id === criado).name;
    expect(await nome()).toBe('WhatsApp da empresa · Segredo SA');
    await p.marcar(nova);
    expect(await nome()).toBe('WhatsApp');
    await p.marcar(nova, false);
    expect(await nome()).toBe('WhatsApp da empresa · Segredo SA');
  });

  it('não aceita liberação nova enquanto for especial', async () => {
    await p.marcar(nova);
    expect((await p.admin.pedir('POST', '/grants', { userId: leitor.id, clientId: nova, access: 'write' })).status).toBe(400);
  });

  it('nome de token não diz o cliente especial: lista, auditoria e confirmação de acesso', async () => {
    const [ger, dono, master] = [await p.pessoa('gerente'), await p.pessoa('leitor'), p.admin];
    const [x, y] = [await p.cliente(master, { name: 'Sigilo Ltda' }), await p.cliente(master, { name: 'Aberta SA' })];
    for (const c of [x, y]) await p.conceder(master, dono.id, c, 'read');
    const casos: [string, string[] | null, string | null, string, string[] | null][] = [ // nome, clientes, uso → nome e clientes depois
      ['WhatsApp da empresa · Nome Antigo', [x], 'whatsapp', 'WhatsApp', []], // guarda o nome da época
      ['robô da Sigilo Ltda', null, null, 'token', null],
      ['SIGILO LTDA e outra', [y], null, 'token', [y]],
      ['nome antigo', [x, y], null, 'token', [y]],
      ['meu robô', [y], null, 'meu robô', [y]],
    ];
    const ids: string[] = [];
    for (const [name, clientIds, purpose] of casos) {
      const id = (await dono.pedir('POST', '/me/tokens', { name, ...(clientIds ? { clientIds } : {}) })).body.token.id;
      if (purpose) await p.store.mutate<any, true>('agent_tokens', (rows) => ({ rows: rows.map((r) => (r.id === id ? { ...r, purpose } : r)), result: true }));
      await p.store.append('audit', { id: randomUUID(), at: new Date().toISOString(), actorUserId: dono.id, tokenId: id, clientId: null, action: 'my-clients', result: 'ok', detail: 'itens=1' });
      ids.push(id);
    }
    // confirmação de rede nova gerada de verdade: a 1ª rede é aceita, a 2ª pede confirmação
    const risco = p.app.get(AccessRiskService);
    const links: Record<string, string> = {};
    for (const [i, id] of ids.entries()) {
      const token = (await p.store.readAll<any>('agent_tokens')).find((t) => t.id === id);
      await risco.evaluate({ token, clientIp: '177.20.30.40', userAgent: 'x' } as any);
      const v: any = await risco.evaluate({ token, clientIp: '200.1.2.3', userAgent: 'x' } as any);
      if (v.status === 'step_up') links[i] = new URL(v.confirmUrl).searchParams.get('confirmar_acesso')!;
    }
    expect(Object.keys(links)).toEqual(['1', '2', '3', '4']); // o do WhatsApp não passa por aqui
    const auditoria = async (q: Pessoa) => { const ev = (await q.pedir('GET', '/audit/events')).body; return ids.map((id) => ev.find((e: any) => e.tokenId === id && e.action === 'my-clients').token.name); };
    const lista = async () => { const r = (await dono.pedir('GET', '/me/tokens')).body; return ids.map((id) => r.find((t: any) => t.id === id)).map((t: any) => [t.name, t.clientIds]); };
    const confirmacao = async () => Promise.all(Object.values(links).map(async (l) => (await dono.pedir('GET', `/me/access/challenges/${l}`)).body.tokenName));
    const [reais, depois] = [casos.map((c) => c[0]), casos.map((c) => c[3])];
    expect([await auditoria(ger), await confirmacao(), await lista()]).toEqual([reais, reais.slice(1), casos.map((c) => [c[0], c[1]])]);
    await p.marcar(x);
    expect([await auditoria(ger), await confirmacao(), await lista()]).toEqual([depois, depois.slice(1), casos.map((c) => [c[3], c[4]])]);
    expect(await auditoria(master)).toEqual(reais);
    await master.pedir('DELETE', `/clients/${x}`);
    expect([(await auditoria(ger))[0], (await lista())[3]]).toEqual(['WhatsApp', ['token', [y]]]);
  });

  it('o nome não escapa pelo número de WhatsApp compartilhado', async () => {
    const compartilha = async (q: Pessoa) => (await q.pedir('GET', `/clients/${comum}/whatsapp-number`)).body.sharedWith.join();
    expect(await compartilha(gerente)).toContain('Segredo SA');
    await p.marcar(nova);
    expect(await compartilha(gerente)).toBe('');
    expect(await compartilha(p.admin)).toContain('Segredo SA');
  });

  it('token e WhatsApp ligados só a ele, feitos antes, ficam sem cliente e sem o nome', async () => {
    const q = await p.pessoa('operador');
    for (const c of [nova, comum]) await p.conceder(p.admin, q.id, c, 'write');
    const r = await q.pedir('POST', '/me/tokens', { name: 'preso', clientIds: [nova] });
    expect(r.status).toBe(201);
    expect((await noMcp(r.body.plaintext)).lista).toEqual([nova]);
    await p.marcar(nova);
    const depois = await noMcp(r.body.plaintext);
    expect([depois.lista, depois.abrir.status, depois.aberta.status]).toEqual([[], 403, 403]);
    for (const rota of ['/me/tokens', '/me/whatsapp', '/me/sankhya', '/me/clients', '/me/consultas', '/me/consultas/equipe', '/auth/me']) {
      const x = await q.pedir('GET', rota);
      expect([rota, x.status, /Segredo|especial/.test(x.texto)]).toEqual([rota, 200, false]);
    }
  });

  it('o que a pessoa já consultou nele também some do histórico', async () => {
    const at = new Date().toISOString();
    for (const [q, c] of [[operador, nova], [operador, comum], [p.admin, nova]] as const) {
      await p.store.append('tool_calls', { id: randomUUID(), at, userId: q.id, tokenId: null, channel: 'mcp', clientId: c, tool: 'mge_crud_find', outcome: 'ok', detail: null, rows: 1, ms: 1 } as any);
    }
    const ver = async (q: Pessoa) => (await q.pedir('GET', '/me/consultas')).body.rows.map((r: any) => r.clientId);
    expect((await ver(operador)).sort()).toEqual([nova, comum].sort());
    await p.marcar(nova);
    expect(await ver(operador)).toEqual([comum]);
    expect((await operador.pedir('GET', '/me/consultas')).texto).not.toContain('Segredo');
    expect(await ver(p.admin)).toContain(nova);
  });
});
