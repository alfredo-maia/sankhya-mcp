import { randomUUID } from 'crypto';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { Pessoa, Portal } from './gerente-apoio';

/** Todas as rotas GET do portal, lidas do código: rota nova entra sozinha na varredura. */
function rotasDeLeitura(): string[] {
  const raiz = join(__dirname, '..');
  const arquivos = (readdirSync(raiz, { recursive: true }) as string[]).filter((f) => f.endsWith('.controller.ts'));
  const rotas = arquivos.flatMap((f) => readFileSync(join(raiz, f), 'utf8').split('@Controller(').slice(1).flatMap((bloco) => {
    const base = /^'([^']*)'/.exec(bloco)?.[1] ?? '';
    return [...bloco.matchAll(/@Get\((?:'([^']*)')?\)/g)].map((g) => '/' + [base, g[1]].filter(Boolean).join('/'));
  }));
  return [...new Set(rotas)].filter((r) => !r.startsWith('/internal'));
}

/** AC-01 da #215: quem já usava o cliente, depois da marca, não recebe nada dele em rota nenhuma. */
describe('cliente especial: varredura das rotas de leitura', () => {
  let p: Portal;
  afterAll(() => p?.descer());

  it('nome, código, VPN e login guardados antes somem de todas as rotas, menos para o Master', async () => {
    p = await Portal.subir();
    const [ger, op] = [await p.pessoa('gerente'), await p.pessoa('operador')];
    const vpn = (await p.admin.pedir('POST', '/vpn-networks', { label: 'zzvpn', type: 'fortinet-ssl', gateway: 'zz.exemplo.com:443', username: 'u', password: 's' })).body.id;
    const comum = await p.cliente(ger, { name: 'Comum' });
    const x = await p.cliente(p.admin, { name: 'Zzsecreto', vpnNetworkId: vpn });
    for (const c of [comum, x]) await p.conceder(p.admin, op.id, c, 'write');
    const at = new Date().toISOString();
    for (const q of [ger, op]) {
      for (const [name, clientIds] of [['Zzsecreto 1', [x]], ['dois', [x, comum]]]) expect((await q.pedir('POST', '/me/tokens', { name, clientIds })).status).toBe(201);
      await p.store.append('whatsapp_links', { id: randomUUID(), userId: q.id, phone: '5562999990000', clientIds: [x, comum], tokenId: null, status: 'connected', createdAt: at, connectedAt: at } as any);
      await p.store.append('erp_links', { id: randomUUID(), userId: q.id, clientId: x, login: 'zzlogin', createdAt: at, updatedAt: at } as any);
      await p.store.append('tool_calls', { id: randomUUID(), at, userId: q.id, tokenId: null, channel: 'mcp', clientId: x, tool: 't', outcome: 'ok', detail: 'Zzsecreto', rows: 1, ms: 1 } as any);
      await p.store.append('audit', { id: randomUUID(), at, actorUserId: q.id, tokenId: null, clientId: null, action: 'a', result: 'ok', detail: `x=${x} Zzsecreto` } as any);
    }
    await p.admin.pedir('POST', `/clients/${x}/test`);
    await p.marcar(x);
    const varrer = async (q: Pessoa) => {
      const achados: string[] = [];
      for (const r of rotasDeLeitura()) {
        const url = r.replace(/clients\/:\w+/, `clients/${comum}`).replace(/user\/:\w+/, `user/${op.id}`).replace(/client\/:\w+/, `client/${comum}`).replace(/:\w+/g, randomUUID());
        const texto = (await q.pedir('GET', url)).texto.toLowerCase();
        if (['zzsecreto', 'zzvpn', 'zz.exemplo', 'zzlogin', x, vpn].some((s) => texto.includes(s))) achados.push(r);
      }
      return achados;
    };
    expect(rotasDeLeitura().length).toBeGreaterThan(30);
    expect([await varrer(ger), await varrer(op)]).toEqual([[], []]);
    // controle: a mesma varredura encontra o cliente onde o Master o vê
    expect(await varrer(p.admin)).toEqual(expect.arrayContaining(['/clients', '/me/clients', '/vpn-networks', '/audit/events', '/audit/tests', '/grants', '/me/consultas']));
  }, 60000);
});
