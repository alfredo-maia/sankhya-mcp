import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import { AddressInfo } from 'net';
import { fetchNoMesmoServidor } from './mesmo-servidor';

/** AC-03 da #206 (VPN): o ERP não leva a senha para outro servidor. */
describe('redirecionamento do ERP', () => {
  const abertos: Server[] = [];
  const subir = (fn: (req: IncomingMessage, res: ServerResponse, corpo: string) => void) => new Promise<number>((ok) => {
    const s = createServer(async (req, res) => { let c = ''; for await (const p of req) c += p; fn(req, res, c); });
    abertos.push(s);
    s.listen(0, '0.0.0.0', () => ok((s.address() as AddressInfo).port));
  });
  afterAll(() => abertos.forEach((s) => s.close()));

  it('no mesmo servidor reenvia; para outro, e sem fim, para', async () => {
    const visto: string[] = [];
    const destino = await subir((_q, r, c) => { visto.push(c); r.end('ok'); });
    let para = '';
    let voltas = 0;
    const erp = await subir((q, r) => { voltas++; r.writeHead(Number(q.url!.slice(1)), { location: para }); r.end(); });
    const chamar = (status: number) => fetchNoMesmoServidor(`http://127.0.0.1:${erp}/${status}`, { method: 'POST', body: 'segredo' });
    para = `http://localhost:${destino}/`;
    for (const s of [301, 302, 303, 307, 308]) expect((await chamar(s)).status).toBe(s);
    expect(visto).toEqual([]);
    para = `http://127.0.0.1:${destino}/`;
    for (const s of [307, 308]) expect(await (await chamar(s)).text()).toBe('ok');
    expect(visto).toEqual(['segredo', 'segredo']);
    para = '/308';
    voltas = 0;
    expect([(await chamar(308)).status, voltas]).toEqual([308, 6]);
  });
});
