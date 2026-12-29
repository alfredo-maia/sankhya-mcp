import { Pool, PoolClient } from 'pg';
import { Mudanca, StoreBackend, StoreQuery, assertCollection, assertField, assertOutra } from './store-backend';

/** Acrescenta um documento, com a trava compartilhada da coleção (ver append). */
const ACRESCENTAR = `WITH trava AS (SELECT pg_advisory_xact_lock_shared(hashtext($1)))
  INSERT INTO store_docs (collection, doc) SELECT $1, $2::jsonb FROM trava`;

/** Erro do pg-pool quando a espera por uma conexão livre estoura (nada chegou ao banco). */
function isConnectTimeout(e: unknown): boolean {
  return /timeout exceeded when trying to connect/i.test(String((e as Error)?.message ?? ''));
}

/**
 * Persistência em Postgres. Modelo genérico document-store que preserva a
 * semântica do JsonStore: cada coleção é um conjunto de documentos (jsonb)
 * com ordem de inserção estável.
 *
 *   store_docs(id bigserial pk, collection text, doc jsonb)
 *
 * readAll  -> SELECT doc WHERE collection ORDER BY id
 * mutate   -> transação com advisory lock por coleção (serializa entre
 *             processos), lê, aplica fn e re-grava a coleção inteira
 *             (DELETE + bulk INSERT numa só ida). Coleções do portal são
 *             pequenas; correção vem antes de micro-otimização.
 */
export class PgStore implements StoreBackend {
  private pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      max: Number(process.env.PORTAL_PG_POOL_MAX || 10),
      connectionTimeoutMillis: Number(process.env.PORTAL_PG_CONNECT_TIMEOUT_MS || 10000),
      idleTimeoutMillis: 30000,
    });
  }

  async init(): Promise<void> {
    // CREATE ... IF NOT EXISTS não é seguro com dois processos ao mesmo tempo num banco
    // novo (um deles falha com "duplicate key ... pg_type_typname_nsp_index"): o lock
    // serializa a criação (ex.: dois arquivos de teste do jest num Postgres zerado do CI).
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtext('store_docs:init'))");
      await client.query(`
        CREATE TABLE IF NOT EXISTS store_docs (
          id         BIGSERIAL PRIMARY KEY,
          collection TEXT  NOT NULL,
          doc        JSONB NOT NULL
        );
        CREATE INDEX IF NOT EXISTS store_docs_collection_idx
          ON store_docs (collection, id);
      `);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async readAll<T>(collection: string): Promise<T[]> {
    assertCollection(collection);
    const r = await this.pool.query(
      'SELECT doc FROM store_docs WHERE collection = $1 ORDER BY id ASC',
      [collection],
    );
    return r.rows.map((row) => row.doc as T);
  }

  async mutate<T, R>(
    collection: string,
    fn: (rows: T[]) => Mudanca<T, R> | Promise<Mudanca<T, R>>,
  ): Promise<R> {
    assertCollection(collection);
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // serializa mutações concorrentes na MESMA coleção (inclusive entre processos)
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [collection]);

      const cur = await client.query(
        'SELECT doc FROM store_docs WHERE collection = $1 ORDER BY id ASC',
        [collection],
      );
      const rows = cur.rows.map((row) => row.doc as T);

      const { rows: next, result, junto } = await fn(rows);

      await client.query('DELETE FROM store_docs WHERE collection = $1', [collection]);
      if (next.length > 0) {
        // bulk insert preservando a ordem do array (jsonb_array_elements com ordinality)
        await client.query(
          `INSERT INTO store_docs (collection, doc)
             SELECT $1, elem
             FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS t(elem, ord)
             ORDER BY ord`,
          [collection, JSON.stringify(next)],
        );
      }
      if (junto) {
        assertOutra(collection, junto);
        await client.query(ACRESCENTAR, [junto.collection, JSON.stringify(junto.doc)]);
      }

      await client.query('COMMIT');
      return result;
    } catch (e) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* ignora erro de rollback */
      }
      throw e;
    } finally {
      client.release();
    }
  }

  async append<T>(collection: string, doc: T): Promise<void> {
    assertCollection(collection);
    // Mesmo lock do mutate, em modo compartilhado: acréscimos rodam em paralelo entre si,
    // mas esperam um mutate em curso (exclusivo) e o mutate espera por eles — assim um
    // mutate concorrente não apaga o que foi acrescentado. Lock e INSERT vão num único
    // comando (transação implícita, o lock vale até o fim dele): uma ida ao banco em vez
    // de quatro (BEGIN, lock, INSERT, COMMIT). Com quatro idas a conexão ficava presa 4x
    // mais tempo e, sob rajada (300 gravações, pool de 10), parte das gravações estourava
    // a espera por conexão e se perdia — era a causa do teste instável do api_log
    // (24105/24300 no CI).
    // Se nem a conexão saiu (pool cheio além da espera), nada foi gravado: tentar de novo é
    // seguro e evita perder a linha numa rajada. Outros erros sobem na hora.
    for (let tentativa = 1; ; tentativa++) {
      try {
        await this.pool.query(ACRESCENTAR, [collection, JSON.stringify(doc)]);
        return;
      } catch (e) {
        if (tentativa >= 3 || !isConnectTimeout(e)) throw e;
      }
    }
  }

  async query<T>(collection: string, q: StoreQuery): Promise<T[]> {
    assertCollection(collection);
    const params: unknown[] = [collection];
    const where = ['collection = $1'];
    for (const [field, values] of Object.entries(q.in ?? {})) {
      assertField(field);
      params.push(values);
      // '' vale para nulo ou ausente, como em matchesQuery; sem '', mantém a forma que usa o índice
      const valor = values.includes('') ? `coalesce(doc->>'${field}', '')` : `doc->>'${field}'`;
      where.push(`${valor} = ANY($${params.length}::text[])`);
    }
    if (q.range) {
      assertField(q.range.field);
      if (q.range.from) { params.push(q.range.from); where.push(`doc->>'${q.range.field}' >= $${params.length}`); }
      if (q.range.to) { params.push(q.range.to); where.push(`doc->>'${q.range.field}' <= $${params.length}`); }
    }
    params.push(Math.min(Math.max(q.limit, 1), 5000));
    const r = await this.pool.query(
      `SELECT doc FROM store_docs WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT $${params.length}`,
      params,
    );
    return r.rows.map((row) => row.doc as T);
  }

  async count(collection: string): Promise<number> {
    assertCollection(collection);
    const r = await this.pool.query('SELECT count(*)::int AS n FROM store_docs WHERE collection = $1', [collection]);
    return Number(r.rows[0]?.n ?? 0);
  }

  async deleteBefore(collection: string, field: string, before: string): Promise<number> {
    assertCollection(collection);
    assertField(field);
    const r = await this.pool.query(
      `DELETE FROM store_docs WHERE collection = $1 AND doc->>'${field}' < $2`,
      [collection, before],
    );
    return r.rowCount ?? 0;
  }

  describe(): string {
    return 'postgres';
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
