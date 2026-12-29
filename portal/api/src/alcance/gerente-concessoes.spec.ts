import { randomUUID } from 'crypto';
import { Pessoa, Portal } from './gerente-apoio';

/** AC-04 da #206: concede só no que é dele, a quem criou; tokens seguem a concessão. */
describe('gerente: concessões e tokens', () => {
  let p: Portal; let ana: Pessoa; let beto: Pessoa; let maria: string; let meu: string; let recebido: string; let antigo: string;
  beforeAll(async () => {
    p = await Portal.subir();
    antigo = await p.cliente(p.admin);
    [ana, beto] = [await p.pessoa('gerente'), await p.pessoa('gerente')];
    maria = await p.usuario(ana);
    meu = await p.cliente(ana);
    recebido = await p.cliente(p.admin);
    await p.conceder(p.admin, ana.id, recebido, 'write');
  }, 60000);
  afterAll(() => p.descer());
  const dar = (de: Pessoa, userId: string, clientId: string, access = 'read') => de.pedir('POST', '/grants', { userId, clientId, access });

  it('concede e retira no cliente próprio, a quem criou', async () => {
    const r = await dar(ana, maria, meu, 'write');
    expect(r.status).toBe(201);
    expect((await (await p.entrarComo(maria)).pedir('GET', '/me/clients')).body.map((c: any) => c.id)).toEqual([meu]);
    expect((await ana.pedir('DELETE', `/grants/${r.body.id}`)).status).toBe(204);
    expect((await (await p.entrarComo(maria)).pedir('GET', '/me/clients')).body).toEqual([]);
  });

  it('não repassa o recebido, não alcança o de fora e não concede a quem não criou', async () => {
    expect((await dar(ana, maria, recebido)).status).toBe(403);
    const falso = await dar(ana, maria, randomUUID());
    expect([(await dar(ana, maria, antigo)).texto, falso.status]).toEqual([falso.texto, 404]);
    const ninguem = await dar(ana, randomUUID(), meu);
    for (const id of [beto.id, p.admin.id, ana.id, await p.usuario(p.admin)]) expect((await dar(ana, id, meu)).texto).toBe(ninguem.texto);
    // nem dá a si mesmo um cliente de fora
    expect((await dar(ana, ana.id, antigo, 'write')).status).toBe(404);
  });

  it('rebaixado para leitura no próprio cliente, não concede mais', async () => {
    const c = await p.cliente(ana);
    await p.conceder(p.admin, ana.id, c, 'read');
    expect((await dar(ana, maria, c, 'write')).status).toBe(403);
  });

  it('não muda nem retira a concessão do administrador, e não vê a de quem não criou', async () => {
    const g = await p.conceder(p.admin, maria, meu, 'read');
    expect((await dar(ana, maria, meu, 'write')).status).toBe(403);
    expect((await ana.pedir('DELETE', `/grants/${g}`)).status).toBe(403);
    const minha = (await p.admin.pedir('GET', `/grants/user/${ana.id}`)).body[0].id;
    const deOutro = await p.conceder(p.admin, beto.id, meu, 'read');
    const falso = await ana.pedir('DELETE', `/grants/${randomUUID()}`);
    for (const id of [minha, deOutro]) expect((await ana.pedir('DELETE', `/grants/${id}`)).texto).toBe(falso.texto);
    for (const r of ['/grants', `/grants/client/${meu}`]) {
      const v = await ana.pedir('GET', r);
      expect(v.body.map((x: any) => x.userId)).toEqual([maria]);
      expect(v.texto).not.toContain(beto.id);
    }
    expect((await p.admin.pedir('GET', '/grants')).body.length).toBeGreaterThan(3);
  });

  it('gera token só com clientes do alcance', async () => {
    expect((await ana.pedir('POST', '/me/tokens', { name: 'a', clientIds: [antigo] })).status).toBe(400);
    expect((await ana.pedir('POST', '/me/tokens', { name: 'a', clientIds: [meu, recebido] })).status).toBe(201);
  });

  it('o token aberto perde o cliente quando o acesso é retirado', async () => {
    const dez = await p.pessoa('gerente');
    const g = await p.conceder(p.admin, dez.id, recebido, 'write');
    const proprio = await p.cliente(dez);
    const { plaintext: token } = (await dez.pedir('POST', '/me/tokens', { name: 'amplo' })).body;
    const vistos = async () => (await p.interno('/internal/my-clients', { agentToken: token })).body.clients.map((c: any) => c.clientId).sort();
    expect(await vistos()).toEqual([proprio, recebido].sort());
    await p.admin.pedir('DELETE', `/grants/${g}`);
    expect(await vistos()).toEqual([proprio]);
  });
});
