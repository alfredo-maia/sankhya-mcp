#!/usr/bin/env node
// Migra os dados do store JSON do portal para o Postgres (tabela store_docs).
// Preserva os blobs cifrados como estão (a master key não muda, o cofre decifra).
//
// Uso:
//   PORTAL_DATABASE_URL=postgres://user:pass@host:5432/db \
//   PORTAL_DATA_DIR=/caminho/para/data \
//   node scripts/migrate-json-to-pg.mjs
//
// Idempotente por coleção: cada coleção é apagada e reinserida (não duplica).
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

const DATA_DIR = process.env.PORTAL_DATA_DIR || path.resolve(process.cwd(), 'data');
const DB_URL = process.env.PORTAL_DATABASE_URL;
if (!DB_URL) {
  console.error('PORTAL_DATABASE_URL é obrigatório.');
  process.exit(1);
}

const NAME_RE = /^[a-z0-9_-]+$/i;

async function main() {
  const pool = new pg.Pool({ connectionString: DB_URL });
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS store_docs (
        id BIGSERIAL PRIMARY KEY, collection TEXT NOT NULL, doc JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS store_docs_collection_idx ON store_docs (collection, id);
    `);

    let files;
    try {
      files = (await readdir(DATA_DIR)).filter((f) => f.endsWith('.json'));
    } catch (e) {
      console.error(`Não consegui ler ${DATA_DIR}: ${e.message}`);
      process.exit(1);
    }
    if (files.length === 0) {
      console.log(`Nenhum .json em ${DATA_DIR}; nada a migrar.`);
      return;
    }

    for (const file of files) {
      const collection = path.basename(file, '.json');
      if (!NAME_RE.test(collection)) {
        console.warn(`pulando coleção inválida: ${collection}`);
        continue;
      }
      const raw = await readFile(path.join(DATA_DIR, file), 'utf8');
      let rows;
      try {
        rows = JSON.parse(raw);
      } catch (e) {
        console.warn(`pulando ${file}: JSON inválido (${e.message})`);
        continue;
      }
      if (!Array.isArray(rows)) {
        console.warn(`pulando ${file}: conteúdo não é um array`);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query('DELETE FROM store_docs WHERE collection = $1', [collection]);
        if (rows.length > 0) {
          await client.query(
            `INSERT INTO store_docs (collection, doc)
               SELECT $1, elem
               FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS t(elem, ord)
               ORDER BY ord`,
            [collection, JSON.stringify(rows)],
          );
        }
        await client.query('COMMIT');
        console.log(`✓ ${collection}: ${rows.length} registro(s)`);
      } catch (e) {
        await client.query('ROLLBACK');
        console.error(`✗ ${collection}: ${e.message}`);
        throw e;
      }
    }
    console.log('Migração concluída.');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => {
  console.error('Falha na migração:', e.message);
  process.exit(1);
});
