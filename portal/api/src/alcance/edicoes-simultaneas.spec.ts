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
      const versao = await p.versao(ana, id);
      const muda = (baseUrl: string, erpPassword: string) => ana.pedir('PATCH', `/clients/${id}`, { baseUrl, erpUser: 'U', erpPassword, versao });
      const testa = () => ana.pedir('POST', `/clients/${id}/test`);
      await Promise.all([muda(a, 'senha-do-a'), testa(), muda(b, 'senha-do-b'), testa()]);
      await testa();
      const em = (u: string) => p.recebido.filter((r) => r.startsWith(host(u))).join();
      expect(p.recebido.length).toBeGreaterThan(0);
      expect([em(a).includes('senha-do-b'), em(b).includes('senha-do-a'), p.recebido.join().includes(SENHA_ERP)]).toEqual([false, false, false]);
    }
  });

  it('só a senha, digitada para o endereço antigo, é recusada se outra pessoa troca o endereço no mesmo instante', async () => {
    let recusadas = 0;
    for (let i = 0; i < 10; i++) {
      const velho = p.urlErp; const novo = velho.replace('127.0.0.1', 'localhost');
      const id = await p.cliente(p.admin, { baseUrl: velho });
      p.recebido = [];
      const versao = await p.versao(p.admin, id);
      const [, r] = await Promise.all([
        p.admin.pedir('PATCH', `/clients/${id}`, { baseUrl: novo, erpUser: 'U', erpPassword: 'senha-do-novo', versao }),
        p.admin.pedir('PATCH', `/clients/${id}`, { erpPassword: 'senha-do-velho', versao }),
      ]);
      if (r.status === 409) recusadas++; else expect(r.status).toBe(200);
      await p.admin.pedir('POST', `/clients/${id}/test`);
      expect(p.recebido.filter((x) => x.startsWith(new URL(novo).host)).join()).not.toContain('senha-do-velho');
    }
    expect(recusadas).toBeGreaterThan(0);
  });

  it('só o endereço, trocado no mesmo instante em que outra pessoa troca só a senha, não leva a senha nova junto', async () => {
    let recusadas = 0;
    for (let i = 0; i < 10; i++) {
      const velho = p.urlErp; const novo = velho.replace('127.0.0.1', 'localhost');
      const id = await p.cliente(p.admin, { baseUrl: velho });
      p.recebido = [];
      const versao = await p.versao(p.admin, id);
      const r = await Promise.all([{ erpPassword: 'senha-do-velho' }, { baseUrl: novo }].map((c) => p.admin.pedir('PATCH', `/clients/${id}`, { ...c, versao })));
      recusadas += r.filter((x) => x.status === 409).length;
      await p.admin.pedir('POST', `/clients/${id}/test`);
      expect(p.recebido.filter((x) => x.startsWith(new URL(novo).host)).join()).not.toContain('senha-do-velho');
    }
    expect(recusadas).toBeGreaterThan(0);
  });

  it('a tela informa a versão que abriu: quem salva depois é avisado, em vez de desfazer', async () => {
    const id = await p.cliente(p.admin);
    const versao = (await p.admin.pedir('GET', `/clients/${id}`)).body.updatedAt;
    const r = await Promise.all(['Um', 'Dois'].map((name) => p.admin.pedir('PATCH', `/clients/${id}`, { name, versao })));
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    const c = (await p.admin.pedir('GET', `/clients/${id}`)).body;
    expect(c.name).toBe(r.find((x) => x.status === 200)!.body.name);
    expect(r.find((x) => x.status === 409)!.body.message).toMatch(/abra de novo/);
    expect((await p.admin.pedir('PATCH', `/clients/${id}`, { name: 'Três', versao: c.updatedAt })).status).toBe(200);
  });

  it('administrador troca endereço e senha e o portal cai no meio: nenhuma senha fica com o servidor errado', async () => {
    const velho = p.urlErp; const novo = velho.replace('127.0.0.1', 'localhost');
    const em = (url: string) => p.recebido.filter((r) => r.startsWith(new URL(url).host)).join();
    for (const troca of [{ baseUrl: novo, erpUser: 'NOVO', erpPassword: 'digitada-agora' }, { baseUrl: novo, erpPassword: 'digitada-agora' }]) {
      let quedas = 0;
      for (const interrompida of [1, 2, 3]) {
        const id = await p.cliente(p.admin, { baseUrl: velho });
        const versao = await p.versao(p.admin, id);
        const normal = p.store.mutate; let n = 0;
        p.store.mutate = (async (c: string, fn: any) => {
          if (['clients', 'client_secrets'].includes(c) && ++n === interrompida) throw new Error('queda');
          return normal.call(p.store, c, fn);
        }) as any;
        const r = await p.admin.pedir('PATCH', `/clients/${id}`, { ...troca, versao });
        p.store.mutate = normal;
        if (r.status === 500) quedas++;
        p.recebido = [];
        await p.admin.pedir('POST', `/clients/${id}/test`);
        expect([interrompida, em(novo).includes(SENHA_ERP), em(velho).includes('digitada-agora')]).toEqual([interrompida, false, false]);
        expect((await p.editar(p.admin, id, { ...troca, erpUser: 'NOVO' })).status).toBe(200);
        p.recebido = [];
        await p.admin.pedir('POST', `/clients/${id}/test`);
        expect([em(novo).includes('digitada-agora'), em(velho)]).toEqual([true, '']);
      }
      expect(quedas).toBeGreaterThan(1);
    }
  });

  it('só a senha, chegando com o endereço novo gravado e a senha nova ainda não, é recusada', async () => {
    const velho = p.urlErp; const novo = velho.replace('127.0.0.1', 'localhost');
    const id = await p.cliente(p.admin, { baseUrl: velho });
    const versao = await p.versao(p.admin, id);
    const normal = p.store.mutate; let n = 0;
    let avisa!: () => void; let libera!: () => void;
    const parou = new Promise<void>((r) => { avisa = r; }); const segue = new Promise<void>((r) => { libera = r; });
    p.store.mutate = (async (c: string, fn: any) => {
      if (c === 'client_secrets' && ++n === 2) { avisa(); await segue; }
      return normal.call(p.store, c, fn);
    }) as any;
    try {
      const troca = p.admin.pedir('PATCH', `/clients/${id}`, { baseUrl: novo, erpUser: 'NOVO', erpPassword: 'senha-do-novo', versao });
      await parou;
      const so = p.admin.pedir('PATCH', `/clients/${id}`, { erpPassword: 'senha-do-velho', versao });
      await new Promise((r) => setTimeout(r, 200)); // o segundo pedido já chegou e está na fila
      libera();
      expect([(await troca).status, (await so).status]).toEqual([200, 409]);
    } finally { libera(); p.store.mutate = normal; }
    p.recebido = [];
    await p.admin.pedir('POST', `/clients/${id}/test`);
    expect(p.recebido.join()).toContain('senha-do-novo'); expect(p.recebido.join()).not.toContain('senha-do-velho');
  });

  it('o MCP abre o cliente no meio de uma troca: recebe endereço e senha do mesmo servidor', async () => {
    const velho = p.urlErp; const novo = velho.replace('127.0.0.1', 'localhost');
    const ana = await p.pessoa('gerente');
    const id = await p.cliente(p.admin, { baseUrl: velho });
    await p.conceder(p.admin, ana.id, id, 'write');
    const agentToken = (await ana.pedir('POST', '/me/tokens', { name: 'agente' })).body.plaintext;
    const versao = await p.versao(p.admin, id);
    const normal = p.store.readAll; let troca: Promise<{ status: number }> | null = null;
    p.store.readAll = (async (c: string) => {
      if (c === 'client_secrets' && !troca) {
        // entre a leitura do endereço e a da senha, alguém troca os dois
        troca = p.admin.pedir('PATCH', `/clients/${id}`, { baseUrl: novo, erpUser: 'NOVO', erpPassword: 'senha-do-novo', versao });
        await Promise.race([troca, new Promise((r) => setTimeout(r, 500))]);
      }
      return normal.call(p.store, c);
    }) as any;
    const r = await p.interno('/internal/resolve', { agentToken, clientId: id }).finally(() => { p.store.readAll = normal; });
    expect((await troca!).status).toBe(200);
    expect(r.status).toBe(200);
    expect([r.texto.includes(velho), r.texto.includes(SENHA_ERP), r.texto.includes('senha-do-novo')]).toEqual([true, true, false]);
  });

  it('mexer na senha ou no servidor exige a versão que a pessoa abriu; o resto não', async () => {
    const id = await p.cliente(p.admin, { baseUrl: p.urlErp });
    for (const corpo of [{ erpPassword: 'x' }, { baseUrl: 'http://127.0.0.1:9' }]) {
      const r = await p.admin.pedir('PATCH', `/clients/${id}`, corpo);
      expect([r.status, r.body.message]).toEqual([409, expect.stringMatching(/Atualize a página/)]);
    }
    expect((await p.admin.pedir('PATCH', `/clients/${id}`, { name: 'Outro', baseUrl: p.urlErp })).status).toBe(200);
  });

  it('gerente lento: a senha dele só chega à fila depois que o administrador trocou o servidor, e é recusada', async () => {
    const velho = p.urlErp; const novo = velho.replace('127.0.0.1', 'localhost');
    const ana = await p.pessoa('gerente');
    const id = await p.cliente(p.admin, { baseUrl: velho });
    await p.conceder(p.admin, ana.id, id, 'write');
    const versao = await p.versao(ana, id);
    const normal = p.store.readAll; let parou!: () => void; let libera!: () => void; let armado = true;
    const chegou = new Promise<void>((r) => { parou = r; }); const segue = new Promise<void>((r) => { libera = r; });
    p.store.readAll = (async (c: string) => {
      if (c === 'grants' && armado) { armado = false; parou(); await segue; } // ainda na conferência de permissão
      return normal.call(p.store, c);
    }) as any;
    try {
      const dela = ana.pedir('PATCH', `/clients/${id}`, { erpPassword: 'senha-do-velho', versao });
      await chegou;
      expect((await p.editar(p.admin, id, { baseUrl: novo, erpUser: 'NOVO', erpPassword: 'senha-do-novo' })).status).toBe(200);
      libera();
      expect((await dela).status).toBe(409);
    } finally { libera(); p.store.readAll = normal; }
    p.recebido = [];
    await p.admin.pedir('POST', `/clients/${id}/test`);
    expect([p.recebido.join().includes('senha-do-novo'), p.recebido.join().includes('senha-do-velho')]).toEqual([true, false]);
  });

  it('excluir junto com editar não deixa resto do cliente', async () => {
    for (let i = 0; i < 5; i++) {
      const id = await p.cliente(p.admin);
      await Promise.all([p.editar(p.admin, id, { erpPassword: 'outra' }), p.admin.pedir('DELETE', `/clients/${id}`), p.admin.pedir('PATCH', `/clients/${id}`, { erpPassword: 'mais-uma' })]);
      expect((await p.store.readAll<any>('client_secrets')).filter((s) => s.clientId === id)).toEqual([]);
    }
  });
});
