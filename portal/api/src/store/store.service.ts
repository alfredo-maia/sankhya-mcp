import {
  Injectable,
  OnModuleInit,
  OnApplicationShutdown,
  Logger,
} from '@nestjs/common';
import { Mudanca, StoreBackend, StoreQuery } from './store-backend';
import { JsonStore } from './json-store';
import { PgStore } from './pg-store';

/**
 * Fachada de persistência. Escolhe o backend em tempo de construção:
 *   - PORTAL_DATABASE_URL definido  -> Postgres (PgStore)
 *   - caso contrário                -> arquivos JSON (JsonStore), só em desenvolvimento e teste
 *
 * Em produção, sem o banco o portal não sobe: os arquivos ficariam no contêiner e sumiriam na próxima publicação.
 *
 * A interface (readAll / mutate) é idêntica à original, então os serviços de
 * domínio não mudam ao trocar de backend.
 */
@Injectable()
export class StoreService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('StoreService');
  private readonly backend: StoreBackend;

  constructor() {
    const url = process.env.PORTAL_DATABASE_URL?.trim();
    if (!url && process.env.NODE_ENV === 'production') {
      throw new Error('PORTAL_DATABASE_URL não definido: em produção os dados do portal ficam no Postgres.');
    }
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
    fn: (rows: T[]) => Mudanca<T, R> | Promise<Mudanca<T, R>>,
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
