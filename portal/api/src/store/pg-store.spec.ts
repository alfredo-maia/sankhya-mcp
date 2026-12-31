import { PgStore } from './pg-store';
import { matchesQuery } from './store-backend';

/**
 * Backend Postgres de verdade (produção). Só roda com PORTAL_TEST_PG_URL apontando para
 * um banco descartável: append não regrava a coleção, mutate concorrente não apaga o
 * que foi acrescentado, query filtra e ordena, deleteBefore poda por data.
 */
const url = process.env.PORTAL_TEST_PG_URL;
const maybe = url ? describe : describe.skip;

maybe('PgStore (Postgres real)', () => {
  let store: PgStore;
  const col = `teste_${Date.now()}`;

  beforeAll(async () => {
    store = new PgStore(url!);
    await store.init();
  });
  afterAll(async () => {
    await store.mutate(col, () => ({ rows: [], result: true }));
    await store.close();
  });

  it('append + query: filtro por campo, faixa de data, mais novo primeiro, limite', async () => {
    await store.append(col, { id: 'a', userId: 'u1', clientId: 'c1', at: '2026-12-01T10:00:00Z' });
    await store.append(col, { id: 'b', userId: 'u2', clientId: 'c1', at: '2026-12-02T10:00:00Z' });
    await store.append(col, { id: 'c', userId: 'u1', clientId: 'c2', at: '2026-12-03T10:00:00Z' });
    const u1 = await store.query<{ id: string }>(col, { in: { userId: ['u1'] }, limit: 10 });
    expect(u1.map((r) => r.id)).toEqual(['c', 'a']);
    const range = await store.query<{ id: string }>(col, { range: { field: 'at', from: '2026-12-02T00:00:00Z' }, limit: 10 });
    expect(range.map((r) => r.id)).toEqual(['c', 'b']);
    expect(await store.query(col, { limit: 1 })).toHaveLength(1);
    // filtro com nome de campo malicioso é recusado (não vira SQL)
    await expect(store.query(col, { in: { "userId' OR '1'='1": ['x'] }, limit: 10 })).rejects.toThrow(/campo inválido/);
  });

  it('mutate concorrente não apaga o que foi acrescentado (mesmo lock)', async () => {
    const slow = store.mutate<Record<string, unknown>, true>(col, async (rows) => {
      await new Promise((r) => setTimeout(r, 300));
      return { rows, result: true };
    });
    await new Promise((r) => setTimeout(r, 50));
    const appended = store.append(col, { id: 'durante', userId: 'u9', at: '2026-12-04T00:00:00Z' });
    await Promise.all([slow, appended]);
    const all = await store.readAll<{ id: string }>(col);
    expect(all.map((r) => r.id)).toContain('durante');
  });

  it('acréscimos em paralelo com vários mutate: nenhum acréscimo some', async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `par${i}`);
    const ops: Promise<unknown>[] = [];
    ids.forEach((id, i) => {
      ops.push(store.append(col, { id, userId: 'u8', at: '2026-12-05T00:00:00Z' }));
      if (i % 30 === 0) {
        // regrava a coleção inteira no meio dos acréscimos (como faria um mutate de outra rotina)
        ops.push(store.mutate<Record<string, unknown>, true>(col, async (rows) => {
          await new Promise((r) => setTimeout(r, 20));
          return { rows, result: true };
        }));
      }
    });
    await Promise.all(ops);
    const all = new Set((await store.readAll<{ id: string }>(col)).map((r) => r.id));
    expect(ids.filter((id) => !all.has(id))).toEqual([]);
  });

  it('mutate com `junto`: as duas gravações entram, ou nenhuma', async () => {
    const [a, b] = [`${col}_a`, `${col}_b`];
    const ruim = { v: '\u0000' }; // o jsonb recusa: a gravação falha no meio da transação
    const grava = (v: object, doc: object) => store.mutate<object, true>(a, () => ({ rows: [v], result: true, junto: { collection: b, doc } }));
    const tudo = async () => [await store.readAll(a), await store.readAll(b)];
    try {
      await grava({ v: 1 }, { n: 1 });
      expect(await tudo()).toEqual([[{ v: 1 }], [{ n: 1 }]]);
      await expect(grava({ v: 2 }, ruim)).rejects.toThrow();
      await expect(grava(ruim, { n: 2 })).rejects.toThrow();
      expect(await tudo()).toEqual([[{ v: 1 }], [{ n: 1 }]]);
      // gravações ao mesmo tempo nas duas coleções não travam uma à outra
      await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? store.append(b, { n: i }) : grava({ v: i }, { n: i }))));
      expect((await store.readAll(b)).length).toBe(21);
    } finally {
      for (const c of [a, b]) await store.mutate(c, () => ({ rows: [], result: true }));
    }
  });

  it('deleteBefore poda só o que é mais antigo que o corte', async () => {
    const n = await store.deleteBefore(col, 'at', '2026-12-02T00:00:00Z');
    expect(n).toBe(1);
    expect((await store.readAll<{ id: string }>(col)).map((r) => r.id)).not.toContain('a');
  });

  it('count conta sem ler o conteúdo e só da coleção pedida', async () => {
    expect(await store.count(col)).toBe((await store.readAll(col)).length);
    expect(await store.count('colecao_que_nao_existe')).toBe(0);
  });
});

/** Unidade (sem banco): o append usa uma ida só e tenta de novo quando a conexão não saiu. */
maybe('PgStore.query com campo vazio', () => {
  it("'' no filtro acha o campo nulo ou ausente, igual ao armazenamento em arquivos", async () => {
    const s = new PgStore(url!);
    await s.init();
    const docs = [{ id: '1', c: 'a' }, { id: '2', c: null }, { id: '3' }, { id: '4', c: 'b' }];
    await s.mutate<any, true>('teste_vazio', () => ({ rows: docs, result: true }));
    const ids = async (c: string[]) => (await s.query<any>('teste_vazio', { in: { c }, limit: 10 })).map((d) => d.id).sort();
    expect([await ids(['a', '']), await ids(['a'])]).toEqual([['1', '2', '3'], ['1']]);
    for (const c of [['a', ''], ['a']]) expect(docs.filter((d) => matchesQuery(d, { in: { c }, limit: 10 })).map((d) => d.id)).toEqual(await ids(c));
    await s.close();
  });
});

describe('PgStore.append sem banco', () => {
  function comPoolFalso(falhas: string[]) {
    const store = new PgStore('postgres://ninguem@127.0.0.1:1/x');
    const chamadas: string[] = [];
    (store as any).pool = {
      query: async (sql: string) => {
        chamadas.push(sql);
        const erro = falhas.shift();
        if (erro) throw new Error(erro);
        return { rows: [], rowCount: 1 };
      },
      connect: async () => { throw new Error('append não deveria segurar conexão própria'); },
      end: async () => undefined,
    };
    return { store, chamadas };
  }

  it('grava com um único comando (lock compartilhado + INSERT), sem BEGIN/COMMIT', async () => {
    const { store, chamadas } = comPoolFalso([]);
    await store.append('audit', { id: 'x' });
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]).toMatch(/pg_advisory_xact_lock_shared/);
    expect(chamadas[0]).toMatch(/INSERT INTO store_docs/);
  });

  it('espera estourada por conexão: tenta de novo e não perde a linha', async () => {
    const t = 'timeout exceeded when trying to connect';
    const { store, chamadas } = comPoolFalso([t, t]);
    await expect(store.append('audit', { id: 'x' })).resolves.toBeUndefined();
    expect(chamadas).toHaveLength(3);
  });

  it('outros erros sobem na hora (sem repetir uma gravação que pode ter ido)', async () => {
    const { store, chamadas } = comPoolFalso(['deadlock detected']);
    await expect(store.append('audit', { id: 'x' })).rejects.toThrow(/deadlock/);
    expect(chamadas).toHaveLength(1);
  });
});

/**
 * Banco zerado (como o Postgres do CI): vários processos iniciando juntos não podem falhar
 * no CREATE TABLE IF NOT EXISTS (causa de falha intermitente quando dois arquivos de teste
 * sobem o store ao mesmo tempo).
 */
maybe('PgStore.init concorrente num banco novo (Postgres real)', () => {
  const nome = `init_${Date.now()}`;
  const admin = () => new PgStore(url!);

  afterAll(async () => {
    const a = admin();
    await (a as any).pool.query(`DROP DATABASE IF EXISTS ${nome}`);
    await a.close();
  });

  it('três init simultâneos: todos ok', async () => {
    const a = admin();
    await (a as any).pool.query(`CREATE DATABASE ${nome}`);
    await a.close();
    const alvo = url!.replace(/\/[^/?]*(\?.*)?$/, `/${nome}$1`);
    const stores = [new PgStore(alvo), new PgStore(alvo), new PgStore(alvo)];
    const r = await Promise.allSettled(stores.map((s) => s.init()));
    await Promise.all(stores.map((s) => s.close()));
    expect(r.map((x) => (x.status === 'rejected' ? String(x.reason?.message) : 'ok'))).toEqual(['ok', 'ok', 'ok']);
  });
});
