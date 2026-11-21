import { Pool, PoolClient } from 'pg';
import { StoreBackend, assertCollection } from './store-backend';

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
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS store_docs (
        id         BIGSERIAL PRIMARY KEY,
        collection TEXT  NOT NULL,
        doc        JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS store_docs_collection_idx
        ON store_docs (collection, id);
    `);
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
    fn: (rows: T[]) => { rows: T[]; result: R } | Promise<{ rows: T[]; result: R }>,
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

      const { rows: next, result } = await fn(rows);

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

  describe(): string {
    return 'postgres';
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
