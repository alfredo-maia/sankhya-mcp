/** O que um mutate grava. `junto`: um documento em OUTRA coleção, que entra só se a mudança entrar (ex.: a auditoria dela). */
export interface Mudanca<T, R> {
  rows: T[];
  result: R;
  junto?: { collection: string; doc: unknown };
}

/** Na mesma coleção, a regravação apagaria o documento. */
export function assertOutra(collection: string, junto: { collection: string }): void {
  assertCollection(junto.collection);
  if (junto.collection === collection) throw new Error(`junto precisa ser de outra coleção: ${collection}`);
}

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
    fn: (rows: T[]) => Mudanca<T, R> | Promise<Mudanca<T, R>>,
  ): Promise<R>;
  /**
   * Acrescenta um documento sem regravar a coleção (coleções grandes e só de
   * acréscimo, como a auditoria por chamada de ferramenta).
   */
  append<T>(collection: string, doc: T): Promise<void>;
  /** Consulta filtrada, do mais novo para o mais antigo, com limite. */
  query<T>(collection: string, q: StoreQuery): Promise<T[]>;
  /** Apaga os documentos com `field` (texto ISO) anterior a `before`. Devolve quantos. */
  deleteBefore(collection: string, field: string, before: string): Promise<number>;
  /** Quantos documentos a coleção tem (sem ler o conteúdo, quando o backend permite). */
  count(collection: string): Promise<number>;
  /** Rótulo para diagnóstico (diretório ou "postgres"). */
  describe(): string;
  /** Encerra conexões (no-op no JSON). */
  close(): Promise<void>;
}

/** Filtro simples: igualdade (ou "um destes") por campo de 1º nível e faixa de data. */
export interface StoreQuery {
  in?: Record<string, string[]>;
  /** Campo de data (texto ISO) e limites, inclusivos. */
  range?: { field: string; from?: string; to?: string };
  limit: number;
}

const FIELD_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/;
export function assertField(field: string): void {
  if (!FIELD_RE.test(field)) throw new Error(`campo inválido: ${field}`);
}

/** Aplica o filtro em memória (JSON e testes). */
export function matchesQuery(doc: Record<string, unknown>, q: StoreQuery): boolean {
  for (const [f, values] of Object.entries(q.in ?? {})) {
    if (!values.includes(String(doc[f] ?? ''))) return false;
  }
  if (q.range) {
    const v = String(doc[q.range.field] ?? '');
    if (q.range.from && v < q.range.from) return false;
    if (q.range.to && v > q.range.to) return false;
  }
  return true;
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
