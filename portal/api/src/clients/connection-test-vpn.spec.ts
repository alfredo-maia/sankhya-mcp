import net from 'node:net';
import { testClientConnection, vpnInactiveMessage } from './connection-test';
import { ClientRecord } from './client.types';

// Preflight de VPN do teste de conexão (uma VPN por vez, issue #117).
describe('testClientConnection — VPN do cliente', () => {
  let server: net.Server;
  let port: number;
  let accepted = 0;

  beforeAll(async () => {
    server = net.createServer((s) => {
      accepted++;
      s.destroy();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    port = (server.address() as net.AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const rec = () =>
    ({
      id: 'c1',
      name: 'Cliente LAN',
      apiType: 'legacy',
      baseUrl: `http://127.0.0.1:${port}/mge`,
    }) as unknown as ClientRecord;

  it('VPN do cliente inativa: não abre conexão nem tenta login', async () => {
    accepted = 0;
    const res = await testClientConnection(rec(), { erpUser: 'SUP', erpPassword: 'x' }, {
      label: 'vpn-nova',
      status: 'inactive',
    });
    expect(res.ok).toBe(false);
    expect(res.steps).toHaveLength(1);
    expect(res.steps[0].name).toBe('VPN do cliente');
    expect(res.steps[0].detail).toBe(vpnInactiveMessage('vpn-nova'));
    expect(accepted).toBe(0);
  });
});
