import { randomUUID } from 'crypto';
import { Pessoa, Portal } from './gerente-apoio';

/** AC-07 da #221: quem liga "Pode ver dados pessoais" e "Pode ver valores da folha", para quem e em qual cliente. */
describe('permissão de dados na conversa', () => {
  let p: Portal; let ana: Pessoa; let maria: string; let comum: string; let outro: string; let especial: string;
  const TUDO = { dadosPessoais: true, folha: true }; const NADA = { dadosPessoais: false, folha: false };
  beforeAll(async () => {
    p = await Portal.subir();
    ana = await p.pessoa('gerente');
    maria = await p.usuario(ana);
    [comum, outro, especial] = [await p.cliente(p.admin), await p.cliente(p.admin), await p.cliente(p.admin, { especial: true })];
    await p.conceder(p.admin, maria, comum, 'read');
  }, 60000);
  afterAll(() => p.descer());
  const ligar = (de: Pessoa, user: string, cliente: string, corpo: unknown = TUDO) => de.pedir('PUT', `/grants/user/${user}/dados/${cliente}`, corpo);
  const ver = async (de: Pessoa, user: string) => (await de.pedir('GET', `/grants/user/${user}/dados`)).body;
  const tokenDe = async (q: Pessoa) => (await q.pedir('POST', '/me/tokens', { name: 't' })).body.plaintext;
  const noMcp = async (token: string, cliente: string) => {
    const [abre, reconfere] = [await p.interno('/internal/resolve', { agentToken: token, clientId: cliente }), await p.interno('/internal/check', { agentToken: token, clientId: cliente })];
    return [abre.body.permissaoDados, reconfere.body.permissaoDados];
  };

  it('começa desligada para todos, inclusive Master e Administrador; ligada, chega ao MCP e vale na sessão aberta', async () => {
    const pessoas = [p.admin, ana, await p.entrarComo(maria)];
    for (const q of pessoas) {
      const t = await tokenDe(q);
      expect(await noMcp(t, comum)).toEqual([NADA, NADA]);
      expect((await ligar(p.admin, q.id, comum, { dadosPessoais: true, folha: false })).status).toBe(200);
      expect(await noMcp(t, comum)).toEqual([{ dadosPessoais: true, folha: false }, { dadosPessoais: true, folha: false }]);
      expect((await ligar(p.admin, q.id, comum, NADA)).status).toBe(200);
      expect(await noMcp(t, comum)).toEqual([NADA, NADA]);
    }
  });

  it('o Administrador liga no próprio alcance; especial, Master e quem não existe respondem igual', async () => {
    expect((await ligar(ana, maria, comum)).status).toBe(200);
    expect((await ligar(ana, maria, especial)).texto).toBe((await ligar(ana, maria, randomUUID())).texto);
    expect((await ligar(ana, p.admin.id, comum)).texto).toBe((await ligar(ana, randomUUID(), comum)).texto);
    expect((await ana.pedir('GET', `/grants/user/${p.admin.id}/dados`)).status).toBe(404);
    await ligar(p.admin, maria, comum);
    const visto = await ver(ana, maria);
    expect([visto.length, visto[0].porUserId]).toEqual([1, '']); // não revela o Master
    expect((await ligar(p.admin, p.admin.id, especial)).status).toBe(200);
  });

  it('operador e leitor não ligam, nem para si; corpo incompleto é recusado', async () => {
    for (const q of [await p.entrarComo(maria), await p.pessoa('operador')]) {
      expect((await ligar(q, q.id, comum)).status).toBe(403);
      expect((await q.pedir('GET', `/grants/user/${q.id}/dados`)).status).toBe(403);
    }
    for (const corpo of [{}, { dadosPessoais: true }, { dadosPessoais: 'true', folha: true }, { ...TUDO, access: 'write' }]) expect((await ligar(p.admin, maria, comum, corpo)).status).toBe(400);
  });

  it('exige acesso ao cliente, e retirar o acesso apaga a permissão', async () => {
    expect((await ligar(p.admin, maria, outro)).status).toBe(400);
    const g = await p.conceder(p.admin, maria, outro, 'read');
    expect((await ligar(p.admin, maria, outro)).status).toBe(200);
    expect((await p.admin.pedir('DELETE', `/grants/${g}`)).status).toBe(204);
    await p.conceder(p.admin, maria, outro, 'read');
    expect((await ver(p.admin, maria)).filter((x: any) => x.clientId === outro)).toEqual([]);
  });

  it('se a retirada parar no meio, a permissão antiga não vale na concessão nova', async () => {
    const g = await p.conceder(p.admin, maria, outro, 'read');
    expect((await ligar(p.admin, maria, outro)).status).toBe(200);
    const t = await tokenDe(await p.entrarComo(maria));
    expect(await noMcp(t, outro)).toEqual([TUDO, TUDO]);
    // só a concessão sai do banco: a limpeza da permissão não chegou a rodar
    await p.store.mutate<any, true>('grants', (rows) => ({ rows: rows.filter((r) => r.id !== g), result: true }));
    expect(((await p.store.readAll<any>('permissoes_dados')).filter((x) => x.clientId === outro)).length).toBe(1);
    await p.conceder(p.admin, maria, outro, 'read');
    expect([await ver(p.admin, maria).then((l: any[]) => l.filter((x) => x.clientId === outro)), await noMcp(t, outro)]).toEqual([[], [NADA, NADA]]);
  });

  it('cada mudança fica na auditoria', async () => {
    await ligar(p.admin, maria, comum, { dadosPessoais: true, folha: false });
    const r = await p.admin.pedir('GET', '/audit/events');
    expect(r.texto).toMatch(/permissao-dados/);
    expect(r.texto).toMatch(/dados pessoais=sim folha=não/);
  });

  it('sem conseguir registrar na auditoria, a permissão não muda', async () => {
    const valores = async () => (await ver(p.admin, maria)).filter((x: any) => x.clientId === comum).map((x: any) => [x.dadosPessoais, x.folha]);
    await ligar(p.admin, maria, comum, { dadosPessoais: false, folha: false });
    const original = p.store.append.bind(p.store);
    const falha = jest.spyOn(p.store, 'append').mockImplementation(async (c: string, d: any) => {
      if (c === 'audit' || d?.action === 'permissao-dados') throw new Error('banco fora');
      return original(c, d);
    });
    try {
      expect((await ligar(p.admin, maria, comum, { dadosPessoais: true, folha: true })).status).toBe(500);
    } finally { falha.mockRestore(); }
    expect(await valores()).toEqual([[false, false]]);
  });
});
