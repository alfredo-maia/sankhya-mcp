import { PgStore } from './pg-store';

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

  it('deleteBefore poda só o que é mais antigo que o corte', async () => {
    const n = await store.deleteBefore(col, 'at', '2026-12-02T00:00:00Z');
    expect(n).toBe(1);
    expect((await store.readAll<{ id: string }>(col)).map((r) => r.id)).not.toContain('a');
  });
});
