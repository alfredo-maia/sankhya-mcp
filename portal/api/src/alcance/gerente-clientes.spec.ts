import { randomUUID } from 'crypto';
import { Pessoa, Portal } from './gerente-apoio';

/** AC-01 e AC-02 da #213: o gerente alcança todo cliente que não é especial; o especial não existe para ele. */
describe('gerente: clientes', () => {
  let p: Portal; let ana: Pessoa; let beto: Pessoa;
  let antigo: string; let daAna: string; let doChefe: string; let soLeitura: string;
  beforeAll(async () => {
    p = await Portal.subir();
    antigo = await p.cliente(p.admin, { name: 'Segredo SA', especial: true });
    [ana, beto] = [await p.pessoa('gerente'), await p.pessoa('gerente')];
    daAna = await p.cliente(ana);
    doChefe = await p.cliente(p.admin);
    soLeitura = await p.cliente(p.admin);
    await p.conceder(p.admin, ana.id, soLeitura, 'read');
  }, 60000);
  afterAll(() => p.descer());

  const rotas = (id: string): [string, string, unknown?][] => [
    ['GET', `/clients/${id}`], ['PATCH', `/clients/${id}`, { name: 'x' }], ['DELETE', `/clients/${id}`],
    ['POST', `/clients/${id}/test`], ['GET', `/clients/${id}/tests`], ['POST', `/clients/${id}/branding/suggest`, { website: 'https://exemplo.com' }],
    ['GET', `/clients/${id}/receitas`], ['DELETE', `/clients/${id}/receitas/${randomUUID()}`],
    ['GET', `/clients/${id}/caderno`], ['DELETE', `/clients/${id}/caderno/${randomUUID()}`],
    ['GET', `/clients/${id}/whatsapp-number`], ['POST', `/clients/${id}/whatsapp-number/pair`], ['POST', `/clients/${id}/whatsapp-number/qr`],
    ['GET', `/grants/client/${id}`], ['POST', '/clients/locate-button', { clientId: id, className: 'McpRelayAction' }],
  ];

  it('responde igual a um código inventado, em todas as rotas do cliente', async () => {
    const outroGerente = await p.cliente(beto);
    const daPropria = await p.cliente(ana);
    for (const id of [outroGerente, daPropria]) await p.marcar(id);
    const inventado = randomUUID();
    for (const id of [antigo, outroGerente, daPropria]) {
      for (let i = 0; i < rotas(id).length; i++) {
        const [m, r, c] = rotas(id)[i];
        const [real, falso] = [await ana.pedir(m, r, c), await ana.pedir(...(rotas(inventado)[i] as [string, string, unknown]))];
        expect([m, r, real.status, real.texto]).toEqual([m, r, 404, falso.texto]);
      }
    }
    expect((await p.admin.pedir('GET', `/clients/${antigo}`)).body.name).toBe('Segredo SA');
  });

  it('lista todos os que não são especiais, com escrita, sem dizer quem cadastrou nem que existe a marca', async () => {
    for (const rota of ['/clients', '/me/clients']) {
      const r = await ana.pedir('GET', rota);
      expect(r.body.map((c: any) => c.id).sort()).toEqual([daAna, doChefe, soLeitura].sort());
      expect(r.texto).not.toMatch(/Segredo|createdBy|especial/);
      expect(r.texto).not.toContain(p.admin.id);
    }
    const lista = (await ana.pedir('GET', '/clients')).body;
    const por = Object.fromEntries(lista.map((c: any) => [c.id, [c.proprio, c.access]]));
    expect(por).toEqual({ [daAna]: [true, 'write'], [doChefe]: [false, 'write'], [soLeitura]: [false, 'write'] });
    const todos = (await p.admin.pedir('GET', '/clients')).body;
    expect(todos.find((c: any) => c.id === daAna).createdBy).toBe(ana.id);
    expect(todos.map((c: any) => c.id)).toContain(antigo);
  });

  it('edita qualquer um; exclui só o que cadastrou', async () => {
    for (const id of [daAna, doChefe, soLeitura]) expect((await ana.pedir('PATCH', `/clients/${id}`, { name: 'Novo nome' })).body.name).toBe('Novo nome');
    expect((await ana.pedir('DELETE', `/clients/${doChefe}`)).status).toBe(403);
    expect((await p.admin.pedir('GET', `/clients/${doChefe}`)).status).toBe(200);
    const meu = await p.cliente(ana);
    expect((await ana.pedir('DELETE', `/clients/${meu}`)).status).toBe(204);
  });

  it('operador e leitor continuam fora da administração', async () => {
    for (const papel of ['operador', 'leitor'] as const) {
      const x = await p.pessoa(papel);
      for (const r of ['/clients', '/users', '/grants', `/clients/${antigo}`]) expect((await x.pedir('GET', r)).status).toBe(403);
      expect((await x.pedir('POST', '/clients', p.novoCliente())).status).toBe(403);
    }
  });
});
