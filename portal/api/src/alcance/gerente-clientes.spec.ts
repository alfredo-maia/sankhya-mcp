import { randomUUID } from 'crypto';
import { Pessoa, Portal } from './gerente-apoio';

/** AC-01 da #206: cliente fora do alcance não existe para o gerente. */
describe('gerente: clientes', () => {
  let p: Portal; let ana: Pessoa; let beto: Pessoa;
  let antigo: string; let daAna: string; let recebido: string; let soLeitura: string;
  beforeAll(async () => {
    p = await Portal.subir();
    antigo = await p.cliente(p.admin, { name: 'Segredo SA' });
    [ana, beto] = [await p.pessoa('gerente'), await p.pessoa('gerente')];
    daAna = await p.cliente(ana);
    recebido = await p.cliente(p.admin);
    soLeitura = await p.cliente(p.admin);
    await p.conceder(p.admin, ana.id, recebido, 'write');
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
    const depois = await p.cliente(p.admin);
    const inventado = randomUUID();
    for (const id of [antigo, outroGerente, depois]) {
      for (let i = 0; i < rotas(id).length; i++) {
        const [m, r, c] = rotas(id)[i];
        const [real, falso] = [await ana.pedir(m, r, c), await ana.pedir(...(rotas(inventado)[i] as [string, string, unknown]))];
        expect([m, r, real.status, real.texto]).toEqual([m, r, 404, falso.texto]);
      }
    }
    expect((await p.admin.pedir('GET', `/clients/${antigo}`)).body.name).toBe('Segredo SA');
  });

  it('lista só os próprios e os recebidos, sem dizer quem cadastrou', async () => {
    for (const rota of ['/clients', '/me/clients']) {
      const r = await ana.pedir('GET', rota);
      expect(r.body.map((c: any) => c.id).sort()).toEqual([daAna, recebido, soLeitura].sort());
      expect(r.texto).not.toMatch(/Segredo|createdBy/);
      expect(r.texto).not.toContain(p.admin.id);
    }
    const lista = (await ana.pedir('GET', '/clients')).body;
    const por = Object.fromEntries(lista.map((c: any) => [c.id, [c.proprio, c.access]]));
    expect(por).toEqual({ [daAna]: [true, 'write'], [recebido]: [false, 'write'], [soLeitura]: [false, 'read'] });
    const todos = (await p.admin.pedir('GET', '/clients')).body;
    expect(todos.find((c: any) => c.id === daAna).createdBy).toBe(ana.id);
    expect(todos.map((c: any) => c.id)).toContain(antigo);
  });

  it('edita próprio e recebido com escrita; não edita o de leitura; exclui só o próprio', async () => {
    for (const id of [daAna, recebido]) expect((await ana.pedir('PATCH', `/clients/${id}`, { name: 'Novo nome' })).body.name).toBe('Novo nome');
    expect((await ana.pedir('GET', `/clients/${soLeitura}`)).status).toBe(200);
    expect((await ana.pedir('PATCH', `/clients/${soLeitura}`, { name: 'x' })).status).toBe(403);
    expect((await ana.pedir('POST', `/clients/${soLeitura}/whatsapp-number/pair`)).status).toBe(403);
    expect((await ana.pedir('DELETE', `/clients/${recebido}`)).status).toBe(403);
    expect((await p.admin.pedir('GET', `/clients/${recebido}`)).status).toBe(200);
    const meu = await p.cliente(ana);
    expect((await ana.pedir('DELETE', `/clients/${meu}`)).status).toBe(204);
  });

  it('retirado o acesso, o cliente some na hora, mesmo sendo dele', async () => {
    const meu = await p.cliente(ana);
    const g = (await p.admin.pedir('GET', `/grants/client/${meu}`)).body.find((x: any) => x.userId === ana.id);
    expect((await p.admin.pedir('DELETE', `/grants/${g.id}`)).status).toBe(204);
    expect((await ana.pedir('GET', `/clients/${meu}`)).status).toBe(404);
    expect((await ana.pedir('DELETE', `/clients/${meu}`)).status).toBe(404);
  });

  it('operador e leitor continuam fora da administração', async () => {
    for (const papel of ['operador', 'leitor'] as const) {
      const x = await p.pessoa(papel);
      for (const r of ['/clients', '/users', '/grants', `/clients/${antigo}`]) expect((await x.pedir('GET', r)).status).toBe(403);
      expect((await x.pedir('POST', '/clients', p.novoCliente())).status).toBe(403);
    }
  });
});
