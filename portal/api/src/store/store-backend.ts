/**
 * Contrato estreito de persistência. Dois backends o implementam:
 * JsonStore (arquivos, default/dev/CI) e PgStore (Postgres, produção em Docker).
 * Trocar de um para o outro não toca nos serviços de domínio.
 */
export interface StoreBackend {
  init(): Promise<void>;
  readAll<T>(collection: string): Promise<T[]>;
  mutate<T, R>(
    collection: string,
    fn: (rows: T[]) => { rows: T[]; result: R } | Promise<{ rows: T[]; result: R }>,
  ): Promise<R>;
  /** Rótulo para diagnóstico (diretório ou "postgres"). */
  describe(): string;
  /** Encerra conexões (no-op no JSON). */
  close(): Promise<void>;
}

const NAME_RE = /^[a-z0-9_-]+$/i;

/**
 * Coleções do portal (document-store schemaless). A validação é por formato
 * (NAME_RE), não por lista fechada, então novas coleções não exigem migração.
 * Conhecidas: users, agent_tokens, oauth_tokens, grants, clients,
 * client_secrets, vpn_networks, trainings, audit, `aim_credentials` (memória:
 * doc por usuário com a chave `aim_` cifrada).
 */
export function assertCollection(collection: string): void {
  if (!NAME_RE.test(collection)) {
    throw new Error(`nome de coleção inválido: ${collection}`);
  }
}
