import { randomUUID } from 'crypto';
import { Pessoa, Portal } from './gerente-apoio';

/**
 * AC-03 da #206 (rede): toda rota do portal tem regra declarada para o gerente. Uma rota nova reprova
 * este teste até alguém dizer aqui o que o gerente pode nela.
 */
const linhas = (t: string) => t.trim().split('\n').map((l) => l.trim());

/** Só o administrador: 403 para o gerente. */
const ADMIN = linhas(`
  GET /audit/api-log
  POST /vpn-networks/:id/aprovar
  POST /vpn-networks/disconnect
`);
/** O código na rota é conferido pelo alcance: o de fora responde igual a um inventado. */
const POR_CODIGO = linhas(`
  GET /clients/:id
  PATCH /clients/:id
  DELETE /clients/:id
  POST /clients/:id/test
  GET /clients/:id/tests
  POST /clients/:id/branding/suggest
  GET /clients/:id/whatsapp-number
  POST /clients/:id/whatsapp-number/pair
  POST /clients/:id/whatsapp-number/qr
  GET /clients/:clientId/receitas
  DELETE /clients/:clientId/receitas/:id
  GET /clients/:clientId/caderno
  DELETE /clients/:clientId/caderno/:id
  GET /grants/client/:clientId
  GET /grants/user/:userId
  GET /grants/user/:userId/dados
  PUT /grants/user/:userId/dados/:clientId
  DELETE /grants/:id
  PATCH /users/:id/active
  PATCH /users/:id/password
  PATCH /users/:id/role
  PATCH /users/:id/profile
  POST /users/:id/mfa/reset
  DELETE /users/:id
  GET /vpn-networks/:id/status
  PATCH /vpn-networks/:id
  DELETE /vpn-networks/:id
  POST /vpn-networks/:id/test
  POST /vpn-networks/:id/disconnect
  DELETE /me/tokens/:id
  GET /me/access/tokens/:tokenId/networks
  DELETE /me/access/networks/:id
  GET /me/access/challenges/:id
  POST /me/access/challenges/:id/approve
  POST /me/access/challenges/:id/block
`);
/** Listas e páginas: respondem, sem nada de fora do alcance. */
const LISTAS = linhas(`
  GET /clients
  GET /grants
  GET /users
  GET /vpn-networks
  GET /audit/events
  GET /audit/retention
  GET /audit/tests
  GET /auth/me
  GET /me/clients
  GET /me/consultas
  GET /me/consultas/dados-pessoais
  GET /me/consultas/equipe
  GET /me/sankhya
  GET /me/tokens
  GET /me/whatsapp
  GET /activator/info
  GET /trainings/manifest
`);
/** Recebem códigos no corpo: recusam o cliente ou a pessoa de fora. */
const NO_CORPO = linhas(`
  POST /clients/locate-button
  POST /grants
  POST /me/tokens
  POST /me/sankhya/link
  POST /me/whatsapp
  POST /oauth/authorize/decision
`);
/** Sem dado de empresa: criar (coberto em gerente-clientes e gerente-usuarios), arquivos e o próprio WhatsApp. */
const SEM_ALCANCE = linhas(`
  POST /clients
  POST /users
  POST /vpn-networks
  GET /activator/download
  GET /trainings/media/:file
  DELETE /me/whatsapp
  POST /me/whatsapp/code
  POST /me/whatsapp/qr
  GET /oauth/authorize/pending
`);
/** Sem login do portal: entrada, login do MCP e páginas públicas com código de uso único. */
const PUBLICAS = linhas(`
  GET /health
  GET /.well-known/oauth-authorization-server
  GET /.well-known/openid-configuration
  GET /oauth/authorize
  POST /oauth/register
  POST /oauth/revoke
  POST /oauth/token
  POST /auth/login
  POST /auth/mfa/enable
  POST /auth/mfa/setup
  POST /auth/mfa/verify
  GET /public/wa-login/:id
  POST /public/wa-login/:id
`);

describe('gerente: todas as rotas do portal', () => {
  let p: Portal; let ana: Pessoa; let beto: Pessoa;
  /** Tudo o que existe fora do alcance da ana. */
  const fora = { cliente: '', pessoa: '', rede: '', concessao: '', token: '' };
  beforeAll(async () => {
    p = await Portal.subir();
    [ana, beto] = [await p.pessoa('gerente'), await p.pessoa('gerente')];
    await p.cliente(ana);
    await p.admin.pedir('PATCH', `/users/${ana.id}/profile`, { reportsTo: p.admin.id });
    fora.rede = (await p.admin.pedir('POST', '/vpn-networks', { label: 'segredo-vpn', type: 'fortinet-ssl', gateway: 'vpn.exemplo.com:443' })).body.id;
    fora.cliente = await p.cliente(p.admin, { name: 'Segredo SA', vpnNetworkId: fora.rede });
    fora.pessoa = await p.usuario(p.admin, { name: 'Segredo Silva', username: 'segredo-pessoa', role: 'admin' });
    await p.conceder(p.admin, beto.id, fora.cliente, 'write');
    fora.concessao = await p.conceder(p.admin, fora.pessoa, fora.cliente, 'read');
    fora.token = (await beto.pedir('POST', '/me/tokens', { name: 'segredo-token' })).body.token.id;
    await p.admin.pedir('POST', `/clients/${fora.cliente}/test`);
    await p.marcar(fora.cliente);
  }, 60000);
  afterAll(() => p.descer());

  it('nenhuma rota sem regra declarada, e nenhuma regra sobrando', () => {
    const internas = p.rotas.filter((r) => r.includes(' /internal/'));
    expect([...ADMIN, ...POR_CODIGO, ...LISTAS, ...NO_CORPO, ...SEM_ALCANCE, ...PUBLICAS, ...internas].sort()).toEqual(p.rotas);
  });

  it('as do administrador recusam o gerente', async () => {
    for (const r of ADMIN) {
      const [m, rota] = r.split(' ');
      expect([r, (await ana.pedir(m, rota.replace(':id', fora.rede), m === 'GET' ? undefined : {})).status]).toEqual([r, 403]);
    }
  });

  it('as internas do MCP recusam qualquer login do portal', async () => {
    for (const r of p.rotas.filter((x) => x.includes(' /internal/'))) {
      const [m, rota] = r.split(' ');
      const s = (await ana.pedir(m, rota.replace(/:\w+/g, fora.cliente), m === 'GET' ? undefined : {})).status;
      expect([r, [401, 403].includes(s)]).toEqual([r, true]);
    }
  });

  it('código de fora do alcance responde igual a um inventado', async () => {
    const corpos: Record<string, unknown> = {
      'PATCH /clients/:id': { name: 'x' }, 'POST /clients/:id/branding/suggest': { website: 'https://exemplo.com' },
      'PATCH /users/:id/active': { active: false }, 'PATCH /users/:id/role': { role: 'leitor' }, 'PATCH /users/:id/password': { password: 'trocada-por-ana' }, 'PATCH /users/:id/profile': { name: 'x' },
    };
    const alvo = (rota: string) => rota.startsWith('/users') || rota.includes('/user/') ? fora.pessoa
      : rota.startsWith('/vpn') ? fora.rede : rota === '/grants/:id' ? fora.concessao : rota.includes('oken') ? fora.token : fora.cliente;
    for (const r of POR_CODIGO) {
      const [m, rota] = r.split(' ');
      const corpo = corpos[r] ?? (m === 'GET' || m === 'DELETE' ? undefined : {});
      const pedir = (id: string) => ana.pedir(m, rota.replace(/:(id|clientId|userId|tokenId)/, id).replace(/:\w+/g, randomUUID()), corpo);
      const [real, falso] = [await pedir(alvo(rota)), await pedir(randomUUID())];
      expect([r, real.status, real.texto]).toEqual([r, falso.status, falso.texto]);
      expect([r, real.status >= 400 && real.status < 500 || real.texto === '[]']).toEqual([r, true]);
    }
    expect((await p.admin.pedir('GET', `/clients/${fora.cliente}`)).body.name).toBe('Segredo SA');
    expect((await p.admin.pedir('GET', '/grants')).texto).toContain(fora.concessao);
    expect((await beto.pedir('GET', '/me/tokens')).texto).toContain(fora.token);
  });

  it('listas respondem sem nada de fora do alcance', async () => {
    for (const r of LISTAS) {
      const x = await ana.pedir('GET', r.slice(4));
      expect([r, x.status]).toEqual([r, r === 'GET /activator/info' || r === 'GET /trainings/manifest' ? x.status : 200]);
      for (const s of [...Object.values(fora), 'Segredo', 'segredo', p.admin.id, 'chefe']) expect([r, s, x.texto.includes(s)]).toEqual([r, s, false]);
    }
    // o teste não passa no vazio: o administrador vê
    expect((await p.admin.pedir('GET', '/clients')).texto).toContain('Segredo SA');
    expect((await p.admin.pedir('GET', '/audit/tests')).texto).toContain(fora.cliente);
  });

  it('cliente ou pessoa de fora no corpo é recusado', async () => {
    const pendente = async () => {
      const app = (await ana.pedir('POST', '/oauth/register', { client_name: 'teste', redirect_uris: ['https://exemplo.com/volta'] })).body.client_id;
      const q = new URLSearchParams({ response_type: 'code', client_id: app, redirect_uri: 'https://exemplo.com/volta', code_challenge: 'x'.repeat(43), code_challenge_method: 'S256', state: 's' });
      return new URL((await ana.pedir('GET', `/oauth/authorize?${q}`)).destino!).searchParams.get('oauth_authorize');
    };
    const casos: [string, unknown][] = [
      ['POST /clients/locate-button', { clientId: fora.cliente, className: 'McpRelayAction' }],
      ['POST /grants', { userId: fora.pessoa, clientId: fora.cliente, access: 'read' }],
      ['POST /me/tokens', { name: 'x', clientIds: [fora.cliente] }],
      ['POST /me/sankhya/link', { clientIds: [fora.cliente] }],
      ['POST /me/whatsapp', { phone: '62991230001', clientIds: [fora.cliente] }],
      ['POST /oauth/authorize/decision', { requestId: await pendente(), clientId: fora.cliente, approve: true }],
    ];
    expect(casos.map((c) => c[0])).toEqual(NO_CORPO);
    for (const [r, corpo] of casos) {
      const x = await ana.pedir('POST', r.slice(5), corpo);
      expect([r, x.status >= 400 && x.status < 500, /Segredo/.test(x.texto)]).toEqual([r, true, false]);
    }
  });
});
