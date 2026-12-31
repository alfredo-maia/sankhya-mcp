import { randomUUID } from 'crypto';
import { Pessoa, Portal } from './gerente-apoio';

/** AC-04 da #206: concede em qualquer cliente não especial, a qualquer pessoa que não é Master (#215); tokens seguem a concessão. */
describe('gerente: concessões e tokens', () => {
  let p: Portal; let ana: Pessoa; let beto: Pessoa; let maria: string; let meu: string; let recebido: string; let antigo: string;
  beforeAll(async () => {
    p = await Portal.subir();
    antigo = await p.cliente(p.admin, { especial: true });
    [ana, beto] = [await p.pessoa('gerente'), await p.pessoa('gerente')];
    maria = await p.usuario(ana);
    meu = await p.cliente(ana);
    recebido = await p.cliente(p.admin);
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

  it('concede no cadastrado pelo administrador; não alcança o especial nem o Master', async () => {
    const dado = await dar(ana, maria, recebido);
    expect(dado.status).toBe(201);
    expect((await ana.pedir('DELETE', `/grants/${dado.body.id}`)).status).toBe(204);
    const falso = await dar(ana, maria, randomUUID());
    expect([(await dar(ana, maria, antigo)).texto, falso.status]).toEqual([falso.texto, 404]);
    const ninguem = await dar(ana, randomUUID(), meu);
    expect((await dar(ana, p.admin.id, meu)).texto).toBe(ninguem.texto);
    const deOutro = await dar(ana, await p.usuario(p.admin), meu);
    expect(deOutro.status).toBe(201);
    expect((await ana.pedir('DELETE', `/grants/${deOutro.body.id}`)).status).toBe(204);
    // nem dá a si mesmo um cliente de fora
    expect((await dar(ana, ana.id, antigo, 'write')).status).toBe(404);
  });

  it('muda e retira a concessão que o Master deu, sem saber quem deu; a de um Master não existe', async () => {
    await p.conceder(p.admin, maria, meu, 'read');
    const vista = (await ana.pedir('GET', `/grants/user/${maria}`)).body[0];
    expect([vista.access, vista.grantedBy]).toEqual(['read', null]);
    expect((await dar(ana, maria, meu, 'write')).status).toBe(201);
    const doMaster = await p.conceder(p.admin, p.admin.id, meu, 'read');
    expect((await ana.pedir('DELETE', `/grants/${doMaster}`)).texto).toBe((await ana.pedir('DELETE', `/grants/${randomUUID()}`)).texto);
    for (const r of ['/grants', `/grants/client/${meu}`]) {
      const v = await ana.pedir('GET', r);
      expect(v.body.map((x: any) => x.userId)).toContain(maria);
      expect(v.texto).not.toContain(p.admin.id);
    }
    expect((await ana.pedir('DELETE', `/grants/${vista.id}`)).status).toBe(204);
  });

  it('gera token só com clientes do alcance', async () => {
    expect((await ana.pedir('POST', '/me/tokens', { name: 'a', clientIds: [antigo] })).status).toBe(400);
    expect((await ana.pedir('POST', '/me/tokens', { name: 'a', clientIds: [meu, recebido] })).status).toBe(201);
  });

  it('o token aberto perde o cliente quando ele vira especial', async () => {
    const dez = await p.pessoa('gerente');
    const proprio = await p.cliente(dez);
    const { plaintext: token } = (await dez.pedir('POST', '/me/tokens', { name: 'amplo' })).body;
    const vistos = async () => (await p.interno('/internal/my-clients', { agentToken: token })).body.clients.map((c: any) => c.clientId).sort();
    expect(await vistos()).toEqual([meu, proprio, recebido].sort());
    await p.marcar(recebido);
    expect(await vistos()).toEqual([meu, proprio].sort());
  });
});
