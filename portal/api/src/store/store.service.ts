import {
  Injectable,
  OnModuleInit,
  OnApplicationShutdown,
  Logger,
} from '@nestjs/common';
import { StoreBackend, StoreQuery } from './store-backend';
import { JsonStore } from './json-store';
import { PgStore } from './pg-store';

/**
 * Fachada de persistência. Escolhe o backend em tempo de construção:
 *   - PORTAL_DATABASE_URL definido  -> Postgres (PgStore)
 *   - caso contrário                -> arquivos JSON (JsonStore)  [default/dev/CI]
 *
 * A interface (readAll / mutate) é idêntica à original, então os serviços de
 * domínio não mudam ao trocar de backend.
 */
@Injectable()
export class StoreService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('StoreService');
  private readonly backend: StoreBackend;

  constructor() {
    const url = process.env.PORTAL_DATABASE_URL;
    this.backend = url ? new PgStore(url) : new JsonStore();
  }

  async onModuleInit(): Promise<void> {
    await this.backend.init();
    this.log.log(`store pronto (${this.backend.describe()})`);
  }

  /**
   * Fecha as conexões só no fim do desligamento (depois de todos os onModuleDestroy), para
   * quem ainda grava ao desligar — ex.: a auditoria descarrega as contagens da hora em curso.
   */
  async onApplicationShutdown(): Promise<void> {
    await this.backend.close();
  }

  readAll<T>(collection: string): Promise<T[]> {
    return this.backend.readAll<T>(collection);
  }

  mutate<T, R>(
    collection: string,
    fn: (rows: T[]) => { rows: T[]; result: R } | Promise<{ rows: T[]; result: R }>,
  ): Promise<R> {
    return this.backend.mutate<T, R>(collection, fn);
  }

  append<T>(collection: string, doc: T): Promise<void> {
    return this.backend.append<T>(collection, doc);
  }

  query<T>(collection: string, q: StoreQuery): Promise<T[]> {
    return this.backend.query<T>(collection, q);
  }

  count(collection: string): Promise<number> {
    return this.backend.count(collection);
  }

  deleteBefore(collection: string, field: string, before: string): Promise<number> {
    return this.backend.deleteBefore(collection, field, before);
  }

  /** Compat: rótulo do backend (antes era o diretório JSON). */
  dataDir(): string {
    return this.backend.describe();
  }
}
