import { Injectable, OnModuleInit } from '@nestjs/common';
import { promises as fs } from 'fs';
import * as path from 'path';

/**
 * Persistência mínima e portável: um arquivo JSON por "coleção", com escrita
 * atômica (tmp + rename). Sem dependência nativa (nada de SQLite/bcrypt para
 * compilar). A interface é estreita de propósito para ser trocada por
 * SQLite/Postgres mais tarde sem tocar nos serviços de domínio.
 */
@Injectable()
export class StoreService implements OnModuleInit {
  private readonly dir: string;
  private chains = new Map<string, Promise<unknown>>();

  constructor() {
    this.dir = process.env.PORTAL_DATA_DIR
      ? path.resolve(process.env.PORTAL_DATA_DIR)
      : path.resolve(process.cwd(), 'data');
  }

  async onModuleInit(): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
  }

  private file(collection: string): string {
    if (!/^[a-z0-9_-]+$/i.test(collection)) {
      throw new Error(`nome de coleção inválido: ${collection}`);
    }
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

  /**
   * Serializa mutações por coleção (neste processo) para evitar
   * read-modify-write concorrente perdendo gravações. Encadeia cada mutação
   * no fim da anterior da mesma coleção.
   */
  async mutate<T, R>(
    collection: string,
    fn: (rows: T[]) => { rows: T[]; result: R } | Promise<{ rows: T[]; result: R }>,
  ): Promise<R> {
    const prev = this.chains.get(collection) ?? Promise.resolve();
    const run = prev.then(async () => {
      const rows = await this.readAll<T>(collection);
      const { rows: next, result } = await fn(rows);
      await this.writeAll(collection, next);
      return result;
    });
    // mantém a cadeia viva mesmo que esta mutação rejeite
    this.chains.set(
      collection,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  dataDir(): string {
    return this.dir;
  }
}
