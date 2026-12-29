/** @jest-environment <rootDir>/../test/ambiente-postgres.js */
import type { PGlite } from '@electric-sql/pglite';
import { PgStore } from '../store/pg-store';
import { StoreService } from '../store/store.service';
import { UserRecord } from './user.types';
import { UsersService } from './users.service';

declare const criarPostgres: () => Promise<PGlite>;

/**
 * AC-02 da #206 (telas): no banco, a troca de perfil e o registro dela entram juntos ou não entram.
 * O PgStore de produção roda aqui sobre um Postgres embutido no processo, sem servidor nem rede.
 */
describe('trocar o perfil, no Postgres', () => {
  let pg: PGlite; let users: UsersService; let store: StoreService;
  let antesDoCommit: (() => void) | null = null;
  const consulta = async (sql: string, valores?: unknown[]) => {
    if (sql === 'COMMIT') antesDoCommit?.();
    if (!valores) { const r = await pg.exec(sql); return { rows: r.at(-1)?.rows ?? [] }; }
    const r = await pg.query(sql, valores);
    return { rows: r.rows, rowCount: r.affectedRows };
  };
  /** Faz o próprio banco recusar a gravação de uma coleção. */
  const recusar = (colecao: string) => pg.exec(`
    CREATE OR REPLACE FUNCTION recusa() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'queda ao gravar %', NEW.collection; END $$;
    CREATE TRIGGER recusa BEFORE INSERT ON store_docs FOR EACH ROW WHEN (NEW.collection = '${colecao}') EXECUTE FUNCTION recusa();`);
  const aceitar = () => pg.exec('DROP TRIGGER recusa ON store_docs');
  const estado = async () => {
    const r = await pg.query<{ perfil: string; registros: number }>(`SELECT
      (SELECT doc->>'role' FROM store_docs WHERE collection = 'users' AND doc->>'id' = 'rui') AS perfil,
      (SELECT count(*)::int FROM store_docs WHERE collection = 'audit' AND doc->>'action' = 'user.role') AS registros`);
    return [r.rows[0].perfil, r.rows[0].registros];
  };

  beforeAll(async () => {
    pg = await criarPostgres();
    const banco = new PgStore('postgres://sem-uso');
    (banco as any).pool = { query: consulta, connect: async () => ({ query: consulta, release: () => undefined }) };
    await banco.init();
    store = new StoreService();
    (store as any).backend = banco;
    users = new UsersService(store);
  }, 60000);
  afterAll(() => pg.close());
  beforeEach(async () => {
    await pg.exec('DELETE FROM store_docs');
    const pessoa = (id: string, role: string) => ({ id, username: id, name: id, role, active: true, passwordHash: 'x', createdAt: '', updatedAt: '' }) as UserRecord;
    await store.mutate<UserRecord, true>('users', () => ({ rows: [pessoa('chefe', 'admin'), pessoa('rui', 'leitor')], result: true }));
  });

  it('dando certo, entram os dois', async () => {
    await users.setRole('rui', 'admin', 'chefe');
    expect(await estado()).toEqual(['admin', 1]);
  });

  it.each(['audit', 'users'])('se o banco recusa a gravação de %s, não entra nenhum', async (colecao) => {
    await recusar(colecao);
    await expect(users.setRole('rui', 'admin', 'chefe')).rejects.toThrow(/queda ao gravar/);
    await aceitar();
    expect(await estado()).toEqual(['leitor', 0]);
  });

  it('se tudo foi gravado mas a conexão cai antes de confirmar, não entra nenhum', async () => {
    antesDoCommit = () => { throw new Error('conexão perdida'); };
    await expect(users.setRole('rui', 'admin', 'chefe')).rejects.toThrow('conexão perdida');
    antesDoCommit = null;
    expect(await estado()).toEqual(['leitor', 0]);
    await users.setRole('rui', 'admin', 'chefe');
    expect(await estado()).toEqual(['admin', 1]);
  });
});
