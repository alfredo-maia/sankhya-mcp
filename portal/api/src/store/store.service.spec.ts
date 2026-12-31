import { StoreService } from './store.service';

/** Em produção os dados ficam no banco: em arquivos, sumiriam na próxima publicação. */
describe('onde o portal guarda os dados', () => {
  const antes = { ...process.env };
  afterEach(() => { process.env = { ...antes }; });
  const subir = (ambiente: string, url: string | undefined) => {
    process.env.NODE_ENV = ambiente;
    if (url === undefined) delete process.env.PORTAL_DATABASE_URL;
    else process.env.PORTAL_DATABASE_URL = url;
    return new StoreService().dataDir();
  };

  it('em produção, sem o banco configurado, o portal não sobe', () => {
    for (const url of [undefined, '', '  ']) expect(() => subir('production', url)).toThrow(/PORTAL_DATABASE_URL/);
  });

  it('com o banco configurado, usa o banco; em teste, sem ele, usa arquivos', () => {
    expect(subir('production', 'postgres://u:s@127.0.0.1:1/x')).toBe('postgres');
    expect(subir('test', undefined)).toMatch(/^json:/);
  });
});
