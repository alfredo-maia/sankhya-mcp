import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AuditService, AuditEntry, AUDIT, auditRetentionDays } from './audit.service';
import { RetentionService } from './retention.service';
import { StoreService } from '../store/store.service';
import { JsonStore } from '../store/json-store';
import { PgStore } from '../store/pg-store';
import { StoreQuery } from '../store/store-backend';
import { Global, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { StoreModule } from '../store/store.module';

const DIA = 24 * 60 * 60 * 1000;
const HORA = 60 * 60 * 1000;

const evento = (o: Partial<AuditEntry> = {}): Omit<AuditEntry, 'id' | 'at'> => ({
  actorUserId: 'u1',
  tokenId: 't1',
  clientId: 'c1',
  action: 'auth.login',
  result: 'ok',
  ...o,
});

/** Store em memória que registra cada operação (para provar que nada regrava a coleção). */
function storeFalso(inicial: AuditEntry[] = []) {
  const rows: AuditEntry[] = [...inicial];
  const ops: string[] = [];
  const store = {
    append: async (col: string, doc: AuditEntry) => { ops.push(`append:${col}`); rows.push(doc); },
    mutate: async () => { ops.push('mutate'); throw new Error('não deveria regravar a coleção'); },
    readAll: async () => { ops.push('readAll'); return [...rows]; },
    query: async (col: string, q: StoreQuery) => {
      ops.push(`query:${col}:${q.limit}`);
      return [...rows].reverse().slice(0, q.limit);
    },
    deleteBefore: async (col: string, field: string, before: string) => {
      ops.push(`deleteBefore:${col}:${field}`);
      const antes = rows.length;
      for (let i = rows.length - 1; i >= 0; i--) if ((rows[i] as any)[field] < before) rows.splice(i, 1);
      return antes - rows.length;
    },
  };
  return { store: store as unknown as StoreService, rows, ops };
}

describe('AuditService: gravação', () => {
  afterEach(() => jest.useRealTimers());

  it('grava só a linha nova (append) e nunca regrava a coleção', async () => {
    const { store, ops, rows } = storeFalso();
    const svc = new AuditService(store);
    await svc.log(evento({ action: 'wa.memoria.gravar', detail: 'itens=1' }));
    expect(ops).toEqual([`append:${AUDIT}`]);
    expect(rows[0]).toMatchObject({ action: 'wa.memoria.gravar', id: expect.any(String), at: expect.any(String) });
  });

  it('sem teto de linhas: a 5001ª linha não empurra a mais antiga para fora', async () => {
    const antigas = Array.from({ length: 5000 }, (_, i) => ({
      ...evento(), id: `s${i}`, at: new Date(Date.now() - DIA).toISOString(),
    })) as AuditEntry[];
    const { store, rows } = storeFalso(antigas);
    await new AuditService(store).log(evento({ action: 'receita.criar' }));
    expect(rows).toHaveLength(5001);
    expect(rows[0].id).toBe('s0');
  });

  it('falha do banco não derruba a operação', async () => {
    const store = { append: async () => { throw new Error('pool esgotado'); } } as unknown as StoreService;
    await expect(new AuditService(store).log(evento())).resolves.toBeUndefined();
  });
});

describe('AuditService: agregação de my-clients/resolve', () => {
  afterEach(() => jest.useRealTimers());

  it('my-clients ok na mesma hora vira 1 linha com n=<contagem>, gravada quando a hora vira', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-18T10:05:00Z') });
    const { store, rows } = storeFalso();
    const svc = new AuditService(store);
    for (let i = 0; i < 7; i++) {
      jest.setSystemTime(new Date(`2026-12-18T10:${String(5 + i).padStart(2, '0')}:00Z`));
      await svc.log(evento({ action: 'my-clients', clientId: null, detail: `itens=${i} modo=multi via=oauth` }));
    }
    expect(rows).toHaveLength(0); // ainda na mesma hora: nada gravado
    jest.setSystemTime(new Date('2026-12-18T11:00:01Z'));
    await svc.flushPending();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'my-clients', result: 'ok', actorUserId: 'u1', tokenId: 't1', clientId: null });
    expect(rows[0].detail).toMatch(/^n=7\b/);
    // a linha guarda o último detalhe (a quantidade de itens, o modo, a via)
    expect(rows[0].detail).toContain('itens=6');
    expect(rows[0].at).toBe('2026-12-18T10:11:00.000Z');
    expect(rows[0].firstAt).toBe('2026-12-18T10:05:00.000Z');
    svc.onModuleDestroy();
  });

  it('chaves diferentes (ator, token, cliente, ação) e horas diferentes não se misturam', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-18T10:00:00Z') });
    const { store, rows } = storeFalso();
    const svc = new AuditService(store);
    await svc.log(evento({ action: 'resolve', clientId: 'c1' }));
    await svc.log(evento({ action: 'resolve', clientId: 'c1' }));
    await svc.log(evento({ action: 'resolve', clientId: 'c2' }));
    await svc.log(evento({ action: 'resolve', clientId: 'c1', tokenId: 't2' }));
    await svc.log(evento({ action: 'resolve', clientId: 'c1', actorUserId: 'u2' }));
    await svc.log(evento({ action: 'my-clients', clientId: 'c1' }));
    jest.setSystemTime(new Date('2026-12-18T11:10:00Z'));
    // a primeira chamada da hora nova descarrega a hora anterior
    await svc.log(evento({ action: 'resolve', clientId: 'c1' }));
    const porChave = rows.map((r) => `${r.action}|${r.actorUserId}|${r.tokenId}|${r.clientId}|${r.detail}`).sort();
    expect(porChave).toEqual([
      'my-clients|u1|t1|c1|n=1',
      'resolve|u1|t1|c1|n=2',
      'resolve|u1|t1|c2|n=1',
      'resolve|u1|t2|c1|n=1',
      'resolve|u2|t1|c1|n=1',
    ]);
    // a hora nova continua pendente
    await svc.onModuleDestroy();
    expect(rows).toHaveLength(6);
    expect(rows[5].at).toBe('2026-12-18T11:10:00.000Z');
  });

  it('denied e error continuam linha a linha, na hora', async () => {
    const { store, rows } = storeFalso();
    const svc = new AuditService(store);
    await svc.log(evento({ action: 'resolve', result: 'denied', detail: 'token inválido/expirado' }));
    await svc.log(evento({ action: 'resolve', result: 'denied', detail: 'token inválido/expirado' }));
    await svc.log(evento({ action: 'my-clients', result: 'error', detail: 'x' }));
    expect(rows.map((r) => `${r.action}:${r.result}:${r.detail}`)).toEqual([
      'resolve:denied:token inválido/expirado',
      'resolve:denied:token inválido/expirado',
      'my-clients:error:x',
    ]);
    svc.onModuleDestroy();
  });

  it('o timer descarrega a hora anterior mesmo sem novas chamadas', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-18T10:58:00Z') });
    const { store, rows } = storeFalso();
    const svc = new AuditService(store);
    await svc.log(evento({ action: 'my-clients' }));
    await jest.advanceTimersByTimeAsync(HORA);
    expect(rows).toHaveLength(1);
    expect(rows[0].detail).toMatch(/^n=1/);
    svc.onModuleDestroy();
  });

  it('desligar o serviço grava o que estava pendente (deploy não perde a contagem)', async () => {
    const { store, rows } = storeFalso();
    const svc = new AuditService(store);
    await svc.log(evento({ action: 'my-clients' }));
    await svc.log(evento({ action: 'my-clients' }));
    await svc.onModuleDestroy();
    expect(rows).toHaveLength(1);
    expect(rows[0].detail).toMatch(/^n=2/);
  });
});

describe('AuditService.recent', () => {
  afterEach(() => jest.useRealTimers());

  it('lê só os N mais novos (query com limite, sem readAll) e devolve do mais novo ao mais antigo', async () => {
    const base = Date.parse('2026-12-01T00:00:00Z');
    const linhas = Array.from({ length: 50 }, (_, i) => ({
      ...evento(), id: `r${i}`, at: new Date(base + i * 1000).toISOString(),
    })) as AuditEntry[];
    const { store, ops } = storeFalso(linhas);
    const r = await new AuditService(store).recent(5);
    expect(ops).toEqual([`query:${AUDIT}:5`]);
    expect(r.map((x) => x.id)).toEqual(['r49', 'r48', 'r47', 'r46', 'r45']);
  });

  it('inclui a contagem da hora em curso (ainda não gravada), na ordem certa', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-18T10:00:00Z') });
    const { store } = storeFalso();
    const svc = new AuditService(store);
    await svc.log(evento({ action: 'auth.login' }));
    jest.setSystemTime(new Date('2026-12-18T10:01:00Z'));
    await svc.log(evento({ action: 'my-clients' }));
    jest.setSystemTime(new Date('2026-12-18T10:02:00Z'));
    await svc.log(evento({ action: 'my-clients' }));
    const r = await svc.recent(10);
    expect(r.map((x) => `${x.action}:${x.detail ?? ''}`)).toEqual(['my-clients:n=2', 'auth.login:']);
    expect((await svc.recent(1)).map((x) => x.action)).toEqual(['my-clients']);
    svc.onModuleDestroy();
  });
});

describe('Retenção da auditoria por tempo', () => {
  const antigo = { ...process.env };
  afterEach(() => { process.env = { ...antigo }; });

  it('padrão de 180 dias, configurável por PORTAL_AUDIT_RETENTION_DAYS', () => {
    delete process.env.PORTAL_AUDIT_RETENTION_DAYS;
    expect(auditRetentionDays()).toBe(180);
    process.env.PORTAL_AUDIT_RETENTION_DAYS = '365';
    expect(auditRetentionDays()).toBe(365);
    process.env.PORTAL_AUDIT_RETENTION_DAYS = 'lixo';
    expect(auditRetentionDays()).toBe(180);
  });

  it('a varredura apaga da auditoria só o que passou de 180 dias, sem regravar (e o log de API segue em 30, também sem regravar)', async () => {
    delete process.env.PORTAL_AUDIT_RETENTION_DAYS;
    delete process.env.PORTAL_LOG_RETENTION_DAYS;
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'audit-ret-'));
    const json = new JsonStore(dir);
    await json.init();
    const em = (dias: number) => new Date(Date.now() - dias * DIA).toISOString();
    for (const [id, dias] of [['d200', 200], ['d181', 181], ['d60', 60], ['d1', 1]] as const) {
      await json.append(AUDIT, { ...evento(), id, at: em(dias) });
    }
    await json.append('api_log', { id: 'a60', at: em(60) });
    await json.append('api_log', { id: 'a1', at: em(1) });
    const mutadas: string[] = [];
    const store = {
      mutate: (c: string, fn: any) => { mutadas.push(c); return json.mutate(c, fn); },
      deleteBefore: (c: string, f: string, b: string) => json.deleteBefore(c, f, b),
      readAll: (c: string) => json.readAll(c),
      count: (c: string) => json.count(c),
    } as unknown as StoreService;
    const restantes = await new RetentionService(store).sweep();
    expect(restantes).toMatchObject({ api_log: 1 });
    expect((await json.readAll<AuditEntry>(AUDIT)).map((r) => r.id)).toEqual(['d60', 'd1']);
    expect((await json.readAll<{ id: string }>('api_log')).map((r) => r.id)).toEqual(['a1']);
    // nenhuma coleção é lida e regravada inteira: tudo sai por DELETE do que venceu
    expect(mutadas).toEqual([]);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('info() informa os dias da auditoria', () => {
    process.env.PORTAL_AUDIT_RETENTION_DAYS = '90';
    expect(new RetentionService({} as StoreService).info()).toMatchObject({ auditDays: 90 });
  });
});

/**
 * Carga real no Postgres (só com PORTAL_TEST_PG_URL, banco descartável), no estilo do
 * api-log.service.spec: coleção com as 5000 linhas de hoje e uma rajada de eventos
 * importantes misturados com o ruído do gateway. Nada pode sumir.
 */
const url = process.env.PORTAL_TEST_PG_URL;
const maybe = url ? describe : describe.skip;

maybe('AuditService sob carga (Postgres real)', () => {
  let pg: PgStore;
  const antigo = process.env.PORTAL_PG_CONNECT_TIMEOUT_MS;

  beforeAll(async () => {
    process.env.PORTAL_PG_CONNECT_TIMEOUT_MS = '1000';
    pg = new PgStore(url!);
    await pg.init();
    const semente = Array.from({ length: 5000 }, (_, i) => ({
      ...evento({ action: i % 2 ? 'my-clients' : 'resolve' }), id: `s${i}`,
      at: new Date(Date.now() - 5 * DIA + i).toISOString(),
    }));
    await pg.mutate(AUDIT, () => ({ rows: semente, result: true }));
  }, 60_000);

  afterAll(async () => {
    await pg.mutate(AUDIT, () => ({ rows: [], result: true }));
    await pg.close();
    if (antigo === undefined) delete process.env.PORTAL_PG_CONNECT_TIMEOUT_MS;
    else process.env.PORTAL_PG_CONNECT_TIMEOUT_MS = antigo;
  });

  it('300 eventos importantes + 3000 de ruído simultâneos: nenhum importante perdido, ruído agregado', async () => {
    const svc = new AuditService(pg as unknown as StoreService);
    const ini = Date.now();
    await Promise.all([
      ...Array.from({ length: 300 }, (_, i) => svc.log(evento({ action: 'wa.memoria.gravar', detail: `carga=${i}` }))),
      ...Array.from({ length: 3000 }, (_, i) => svc.log(evento({ action: i % 2 ? 'my-clients' : 'resolve', clientId: `c${i % 3}` }))),
    ]);
    await svc.onModuleDestroy();
    const ms = Date.now() - ini;
    const linhas = await pg.readAll<AuditEntry>(AUDIT);
    const carga = new Set(linhas.filter((l) => l.detail?.startsWith('carga=')).map((l) => l.detail));
    expect(carga.size).toBe(300);
    expect(linhas.filter((l) => l.id.startsWith('s'))).toHaveLength(5000);
    // ruído: no máximo 1 linha por (ação, ator, token, cliente) na hora — aqui 6 chaves
    // (pode virar 12 se a rajada cruzar a virada da hora)
    const ruido = linhas.filter((l) => !l.id.startsWith('s') && !l.detail?.startsWith('carga='));
    expect(ruido.length).toBeGreaterThanOrEqual(6);
    expect(ruido.length).toBeLessThanOrEqual(12);
    expect(ruido.reduce((s, l) => s + Number(/^n=(\d+)/.exec(l.detail ?? '')?.[1] ?? 0), 0)).toBe(3000);
    const recentes = await svc.recent(50);
    expect(recentes).toHaveLength(50);
    expect([...recentes].sort((a, b) => b.at.localeCompare(a.at))).toEqual(recentes);
    // eslint-disable-next-line no-console
    console.log(`audit: 3300 eventos simultâneos sobre 5000 linhas em ${ms} ms`);
  }, 60_000);
});

/**
 * Desligamento de verdade (deploy) com o Postgres: a contagem da hora em curso é gravada
 * antes de o store fechar as conexões (o fechamento fica para o fim do desligamento).
 */
@Global()
@Module({ imports: [StoreModule], providers: [AuditService], exports: [AuditService] })
class AuditoriaTesteModule {}

maybe('AuditService no desligamento do app (Postgres real)', () => {
  const antigo = process.env.PORTAL_DATABASE_URL;
  afterAll(() => {
    if (antigo === undefined) delete process.env.PORTAL_DATABASE_URL;
    else process.env.PORTAL_DATABASE_URL = antigo;
  });

  it('app.close() grava a contagem pendente de my-clients', async () => {
    process.env.PORTAL_DATABASE_URL = url!;
    const app = await NestFactory.createApplicationContext(AuditoriaTesteModule, { logger: false });
    const ator = `desliga-${Date.now()}`;
    await app.get(AuditService).log(evento({ action: 'my-clients', actorUserId: ator }));
    await app.get(AuditService).log(evento({ action: 'my-clients', actorUserId: ator }));
    await app.close();
    const pg = new PgStore(url!);
    const linhas = await pg.query<AuditEntry>(AUDIT, { in: { actorUserId: [ator] }, limit: 10 });
    await pg.mutate<AuditEntry, true>(AUDIT, (rows) => ({ rows: rows.filter((r) => r.actorUserId !== ator), result: true }));
    await pg.close();
    expect(linhas.map((l) => l.detail)).toEqual(['n=2']);
  }, 30_000);
});
