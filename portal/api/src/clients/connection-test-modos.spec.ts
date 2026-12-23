import net from 'node:net';
import { ClientRecord } from './client.types';
import { testClientConnection } from './connection-test';

// Teste de conexão nos três modos, com a rede simulada (nenhuma chamada real).
describe('testClientConnection por modo de API', () => {
  let server: net.Server;
  let port: number;
  const original = global.fetch;
  type Chamada = { url: string; headers: Record<string, string>; body: string };
  let chamadas: Chamada[];
  type R = { status?: number; body: unknown };
  let responder: (c: Chamada) => R | Error;

  beforeAll(async () => {
    server = net.createServer((s) => s.destroy());
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    port = (server.address() as net.AddressInfo).port;
  });
  afterAll(async () => {
    global.fetch = original;
    await new Promise<void>((r) => server.close(() => r()));
  });
  beforeEach(() => {
    chamadas = [];
    global.fetch = (async (url: string, init: any) => {
      const c = { url: String(url), headers: init.headers, body: String(init.body) };
      chamadas.push(c);
      const r = responder(c);
      if (r instanceof Error) throw r;
      return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status ?? 200 });
    }) as any;
  });

  const rec = (apiType: string, extra = {}) =>
    ({ id: 'c', name: 'C', apiType, baseUrl: `http://127.0.0.1:${port}/mge`, databaseType: 'oracle', ...extra }) as unknown as ClientRecord;
  const erp = { erpUser: 'MCP', erpPassword: 'senha' };
  const gw = { gwClientId: 'cid', gwClientSecret: 'csec', gwToken: 'xtok' };
  const passo = (r: any, nome: RegExp) => r.steps.find((s: any) => nome.test(s.name));
  const tool = (r: any, nome: string) => r.tools.find((t: any) => t.name === nome);

  // ── legado: tudo igual a antes do #145 ──
  describe('modos legados (não podem mudar)', () => {
    const legado = (c: Chamada): R => {
      if (/MobileLoginSP/.test(c.url)) return { body: { status: '1', responseBody: { jsessionid: { $: 'SESS' } } } };
      if (/executeQuery/.test(c.url)) return { body: { status: '1', responseBody: { rows: [[0]] } } };
      if (/loadRecords/.test(c.url)) return { body: '<serviceResponse status="1"/>' };
      return { body: { access_token: 'jwt', expires_in: 300 } };
    };
    // endereço, cabeçalhos, corpo e resultado completos, sem o que varia por execução
    const retrato = (r: any) =>
      JSON.stringify({ chamadas, r: { ...r, startedAt: '', finishedAt: '', durationMs: 0 } }, null, 1).replaceAll(String(port), 'PORTA');

    it.each(['legacy', 'legacy_token'])('%s: chamadas e resultado completos', async (modo) => {
      responder = legado;
      expect(retrato(await testClientConnection(rec(modo), { ...erp, ...gw }))).toMatchSnapshot();
    });
    it('legacy: login recusado não segue para as consultas', async () => {
      responder = () => ({ body: { status: '0', statusMessage: 'Senha inválida' } });
      expect(retrato(await testClientConnection(rec('legacy'), erp))).toMatchSnapshot();
      expect(chamadas).toHaveLength(1);
    });
  });

  // ── API Gateway ──
  const gateway = (c: Chamada): R => {
    if (c.url.endsWith('/authenticate')) return { body: { access_token: 'jwt', expires_in: 300 } };
    if (/STP_GET_CODUSULOGADO/.test(c.body)) return { body: { status: '1', responseBody: { rows: [[20, 'INTEGRA ']] } } };
    if (/executeQuery/.test(c.url)) return { body: { status: '1', responseBody: { rows: [[0]] } } };
    return { body: '<?xml version="1.0"?><serviceResponse serviceName="x" status="1"></serviceResponse>' };
  };

  it('gateway: valida login, SQL, usuário e cadastro; nunca usa o login legado', async () => {
    responder = gateway;
    const r = await testClientConnection(rec('gateway'), gw);
    expect(r.ok).toBe(true);
    expect(r.steps).toHaveLength(5);
    expect(passo(r, /Usuário de integração/).detail).toMatch(/^INTEGRA \(CODUSU 20\)/);
    expect(chamadas.every((c) => c.url.startsWith('https://api.sankhya.com.br/'))).toBe(true);
    expect(chamadas.some((c) => /MobileLoginSP|mgeSession/.test(c.url))).toBe(false);
    expect(chamadas[0].headers['X-Token']).toBe('xtok');
    expect(chamadas.slice(1).every((c) => c.headers.Authorization === 'Bearer jwt')).toBe(true);
    expect(chamadas.at(-1)!.body).toContain('offsetPage="0"');
    for (const n of ['mge_dbexplorer_query', 'mge_crud_load_records', 'mge_modulo_listar', 'mge_session_status', 'mge_modulo_baixar_jar', 'mge_modulo_ler_classe']) expect(tool(r, n).status).toBe('ok');
    for (const n of ['mge_mobile_login', 'mge_servidor_log', 'mge_tela_exportar_entidade']) expect(tool(r, n)).toMatchObject({ status: 'skip', access: 'read' });
    expect(r.summary.fail).toBe(0);
    expect(r.summary.ok + r.summary.skip).toBe(r.summary.total);
    expect(r.tools.filter((t) => t.access === 'write').every((t) => t.status === 'skip')).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/csec|xtok|jwt/);
  });

  it('gateway: SQL Server usa a função com o dono', async () => {
    responder = gateway;
    const r = await testClientConnection(rec('gateway', { databaseType: 'sqlserver' }), gw);
    expect(tool(r, 'mge_modulo_baixar_jar')).toMatchObject({ status: 'skip', detail: expect.stringMatching(/Oracle/) });
    expect(chamadas.some((c) => c.body.includes('sankhya.STP_GET_CODUSULOGADO()'))).toBe(true);
  });

  it.each([
    ['credencial inválida', 401, { error: 'invalid_client', error_description: 'Invalid client' }, /confira client_id, client_secret e X-Token \(HTTP 401\)/],
    ['X-Token revogado', 403, { error: { codigo: '4303', descricao: 'Token invalido ou inativado.' } }, /X-Token inválido, revogado.*Configurações Gateway/],
    ['X-Token de outro app', 403, { error: { codigo: '4405', descricao: 'x' } }, /não pertence a este aplicativo/],
    ['Gateway fora', 503, '<html>', /Gateway está indisponível/],
  ])('gateway: login com %s para ali, com mensagem clara', async (_n, status, body, msg) => {
    responder = () => ({ status: status as number, body });
    const r = await testClientConnection(rec('gateway'), gw);
    expect(r.ok).toBe(false);
    expect(chamadas).toHaveLength(1);
    expect(passo(r, /Autenticação/).detail).toMatch(msg as RegExp);
    expect(tool(r, 'mge_dbexplorer_query').status).toBe('fail');
  });

  it.each([
    ['firewall (GTW3407)', { status: 400, body: { error: { codigo: 'GTW3407', descricao: 'x' } } }, /144\.22\.228\.211 e 144\.22\.217\.141.*GTW3407/],
    ['tempo esgotado', Object.assign(new Error('t'), { name: 'TimeoutError' }), /sem resposta em 20 s.*144\.22\.228\.211/],
  ])('gateway: ERP inalcançável por %s não repete a espera', async (_n, falha, msg) => {
    responder = (c) => (c.url.endsWith('/authenticate') ? gateway(c) : (falha as any));
    const r = await testClientConnection(rec('gateway'), gw);
    expect(r.ok).toBe(false);
    expect(chamadas).toHaveLength(2);
    expect(passo(r, /Consulta SQL/).detail).toMatch(msg as RegExp);
  });

  it('gateway: usuário não identificado reprova o teste, porque o MCP recusaria as leituras', async () => {
    responder = (c) => (/STP_GET/.test(c.body) ? { body: { status: '0', statusMessage: 'ORA-06550' } } : gateway(c));
    const r = await testClientConnection(rec('gateway'), gw);
    expect(r.ok).toBe(false);
    expect(passo(r, /Usuário/).detail).toMatch(/não identificado.*ORA-06550/);
  });
});
