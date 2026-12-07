import { ApiLogService, API_LOG } from './api-log.service';
import { StoreService } from '../store/store.service';
import { PgStore } from '../store/pg-store';

const entrada = {
  method: 'GET',
  path: '/api/x',
  status: 200,
  durationMs: 3,
  userId: 'u1',
  role: 'admin',
  ip: '10.0.0.1',
};

describe('ApiLogService.log', () => {
  it('grava só a linha nova (append) e nunca regrava a coleção (mutate)', async () => {
    const chamadas: string[] = [];
    const docs: unknown[] = [];
    const store = {
      append: async (col: string, doc: unknown) => { chamadas.push(`append:${col}`); docs.push(doc); },
      mutate: async () => { chamadas.push('mutate'); throw new Error('não deveria regravar'); },
    } as unknown as StoreService;
    await new ApiLogService(store).log(entrada);
    expect(chamadas).toEqual([`append:${API_LOG}`]);
    expect(docs[0]).toMatchObject({ ...entrada, id: expect.any(String), at: expect.any(String) });
  });

  it('falha do banco não derruba a requisição', async () => {
    const store = { append: async () => { throw new Error('pool esgotado'); } } as unknown as StoreService;
    await expect(new ApiLogService(store).log(entrada)).resolves.toBeUndefined();
  });
});

/**
 * Carga real no Postgres (só com PORTAL_TEST_PG_URL, banco descartável). Reproduz o
 * incidente de 07/12/2026: coleção com ~24 mil linhas e muitas requisições ao mesmo
 * tempo, com o pool padrão (10) e espera curta por conexão. Como o log engole erros,
 * uma linha que faltar no fim é uma requisição que não conseguiu conexão.
 */
const url = process.env.PORTAL_TEST_PG_URL;
const maybe = url ? describe : describe.skip;

maybe('ApiLogService sob carga (Postgres real)', () => {
  let pg: PgStore;
  const antigo = process.env.PORTAL_PG_CONNECT_TIMEOUT_MS;

  beforeAll(async () => {
    process.env.PORTAL_PG_CONNECT_TIMEOUT_MS = '1000';
    pg = new PgStore(url!);
    await pg.init();
    const semente = Array.from({ length: 24000 }, (_, i) => ({
      ...entrada, id: `s${i}`, at: new Date(Date.now() - 60_000).toISOString(),
    }));
    await pg.mutate(API_LOG, () => ({ rows: semente, result: true }));
  }, 60_000);

  afterAll(async () => {
    await pg.mutate(API_LOG, () => ({ rows: [], result: true }));
    await pg.close();
    if (antigo === undefined) delete process.env.PORTAL_PG_CONNECT_TIMEOUT_MS;
    else process.env.PORTAL_PG_CONNECT_TIMEOUT_MS = antigo;
  });

  it('300 requisições simultâneas: nenhuma linha perdida, nenhuma regravação', async () => {
    const service = new ApiLogService(pg as unknown as StoreService);
    const ini = Date.now();
    await Promise.all(
      Array.from({ length: 300 }, (_, i) => service.log({ ...entrada, path: `/api/carga/${i}` })),
    );
    const ms = Date.now() - ini;
    const linhas = await pg.readAll<{ id: string; path: string }>(API_LOG);
    expect(linhas).toHaveLength(24300);
    const carga = new Set(linhas.filter((l) => l.path.startsWith('/api/carga/')).map((l) => l.path));
    expect(carga.size).toBe(300);
    // a semente continua intacta (append não apaga nada)
    expect(linhas.filter((l) => l.id.startsWith('s'))).toHaveLength(24000);
    // registro em tela para o PR: tempo total das 300 gravações
    // eslint-disable-next-line no-console
    console.log(`api_log: 300 gravações simultâneas sobre 24000 linhas em ${ms} ms`);
  }, 60_000);
});
