import { promises as fs } from 'fs';
import * as path from 'path';
import { Mudanca, StoreBackend, StoreQuery, assertCollection, assertField, assertOutra, matchesQuery } from './store-backend';

/**
 * Persistência em arquivos JSON (um por coleção) com escrita atômica
 * (tmp + rename) e mutações serializadas por coleção neste processo.
 * Default para dev/CI e para quem não configura Postgres.
 */
export class JsonStore implements StoreBackend {
  private readonly dir: string;
  private chains = new Map<string, Promise<unknown>>();

  constructor(dir?: string) {
    this.dir = dir
      ? path.resolve(dir)
      : process.env.PORTAL_DATA_DIR
        ? path.resolve(process.env.PORTAL_DATA_DIR)
        : path.resolve(process.cwd(), 'data');
  }

  async init(): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
  }

  private file(collection: string): string {
    assertCollection(collection);
    return path.join(this.dir, `${collection}.json`);
  }

  async readAll<T>(collection: string): Promise<T[]> {
    try {
      const raw = await fs.readFile(this.file(collection), 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch (e: any) {
      if (e && e.code === 'ENOENT') return [];
      throw e;
    }
  }

  private async writeAll<T>(collection: string, rows: T[]): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
    const target = this.file(collection);
    const tmp = path.join(
      this.dir,
      `.${collection}.${process.pid}.${Date.now()}.${Math.random()
        .toString(36)
        .slice(2)}.tmp`,
    );
    await fs.writeFile(tmp, JSON.stringify(rows, null, 2), { mode: 0o600 });
    await fs.rename(tmp, target);
  }

  async mutate<T, R>(
    collection: string,
    fn: (rows: T[]) => Mudanca<T, R> | Promise<Mudanca<T, R>>,
  ): Promise<R> {
    return this.naFila(collection, async () => {
      const rows = await this.readAll<T>(collection);
      const { rows: next, result, junto } = await fn(rows);
      if (!junto) await this.writeAll(collection, next);
      else {
        assertOutra(collection, junto);
        await this.naFila(junto.collection, () => this.gravarJunto(collection, next, junto));
      }
      return result;
    });
  }

  /**
   * Dois arquivos, sem transação (só o Postgres tem): o documento vai antes e sai se a mudança falhar.
   * Resta a queda do processo entre os dois, que deixa o documento sem a mudança, nunca o contrário.
   */
  private async gravarJunto<T>(collection: string, next: T[], junto: { collection: string; doc: unknown }): Promise<void> {
    const outras = await this.readAll<unknown>(junto.collection);
    await this.writeAll(junto.collection, [...outras, junto.doc]);
    try {
      await this.writeAll(collection, next);
    } catch (e) {
      await this.writeAll(junto.collection, outras);
      throw e;
    }
  }

  /** Uma gravação por vez em cada coleção, neste processo. */
  private naFila<R>(collection: string, fn: () => Promise<R>): Promise<R> {
    const run = (this.chains.get(collection) ?? Promise.resolve()).then(fn);
    this.chains.set(
      collection,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  async append<T>(collection: string, doc: T): Promise<void> {
    await this.mutate<T, true>(collection, (rows) => ({ rows: [...rows, doc], result: true }));
  }

  async query<T>(collection: string, q: StoreQuery): Promise<T[]> {
    for (const f of Object.keys(q.in ?? {})) assertField(f);
    if (q.range) assertField(q.range.field);
    const rows = await this.readAll<Record<string, unknown>>(collection);
    const out: T[] = [];
    for (let i = rows.length - 1; i >= 0 && out.length < q.limit; i--) {
      if (matchesQuery(rows[i], q)) out.push(rows[i] as T);
    }
    return out;
  }

  async count(collection: string): Promise<number> {
    return (await this.readAll<unknown>(collection)).length;
  }

  async deleteBefore(collection: string, field: string, before: string): Promise<number> {
    assertField(field);
    return this.mutate<Record<string, unknown>, number>(collection, (rows) => {
      // como no Postgres (doc->>'campo' nulo não entra no corte): sem data, a linha fica
      const next = rows.filter((r) => !(typeof r[field] === 'string' && (r[field] as string) < before));
      return { rows: next, result: rows.length - next.length };
    });
  }

  describe(): string {
    return `json:${this.dir}`;
  }

  async close(): Promise<void> {
    /* nada a fechar */
  }
}
