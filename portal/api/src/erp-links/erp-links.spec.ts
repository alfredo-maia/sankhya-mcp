import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { randomBytes } from 'crypto';
import { BadRequestException, ConflictException, ForbiddenException, HttpException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { ErpLinksService, ERP_LINKS } from './erp-links.service';
import { parseSankhyaDate, verifyErpUser } from './erp-verify';

const ZAPI = 'b077254d-243a-49ab-b7dd-c0df2709e3f0';
const SEM_RECURSO = '605487a8-2bf6-4c55-9988-addec1a6f540';
const NAO_CONCEDIDA = '8e0dffc3-cb56-4f55-ae94-acf1ba796ea8';

const SENHA = `certa-${randomBytes(6).toString('hex')}`;
const SENHA_SVC = `svc-${randomBytes(6).toString('hex')}`;

/**
 * Sankhya falso, por HTTP de verdade (o serviço usa o fetch real). Só aceita a consulta a TSIUSU
 * pela sessão da conta de serviço, registra cada corpo recebido e as sessões abertas.
 */
interface UsuarioFalso { cod: number; senha: string; dtlim: string | null }
function sankhyaFalso() {
  const usuarios: Record<string, UsuarioFalso> = {
    MARIA: { cod: 12, senha: SENHA, dtlim: null },
    VENCIDO: { cod: 11, senha: SENHA, dtlim: '2020-01-01 00:00:00.0' },
    FUTURO: { cod: 13, senha: SENHA, dtlim: '2099-12-31 00:00:00.0' },
    SERVICO: { cod: 99, senha: SENHA_SVC, dtlim: null },
  };
  const sessoes = new Map<string, string>(); // jsessionid → usuário
  const corpos: { servico: string; corpo: string }[] = [];
  const opcoes = { idusu: 'certo' as 'certo' | 'ausente' | 'errado' };
  const server: Server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const servico = url.searchParams.get('serviceName') ?? '';
      corpos.push({ servico, corpo: raw });
      const body = JSON.parse(raw || '{}');
      const json = (o: unknown) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
      const sess = url.searchParams.get('mgeSession') ?? '';
      if (servico === 'MobileLoginSP.login') {
        const nome = String(body?.requestBody?.NOMUSU?.$ ?? '').toUpperCase();
        const u = usuarios[nome];
        if (!u || u.senha !== body?.requestBody?.INTERNO?.$) {
          return json({ status: '0', statusMessage: Buffer.from('Usuário/Senha inválido.').toString('base64') });
        }
        const id = randomBytes(8).toString('hex');
        sessoes.set(id, nome);
        const cod = opcoes.idusu === 'errado' ? u.cod + 1 : u.cod;
        const rb: Record<string, unknown> = { jsessionid: { $: id } };
        if (opcoes.idusu !== 'ausente') rb.idusu = { $: Buffer.from(String(cod)).toString('base64') };
        return json({ status: '1', responseBody: rb });
      }
      if (servico === 'MobileLoginSP.logout') { sessoes.delete(sess); return json({ status: '1' }); }
      if (servico === 'DbExplorerSP.executeQuery') {
        if (sessoes.get(sess) !== 'SERVICO') return json({ status: '0', statusMessage: 'sem permissão' });
        const m = /UPPER\(NOMEUSU\) = '([A-Z0-9._@-]+)'$/.exec(body?.requestBody?.sql ?? '');
        if (!m) return json({ status: '0', statusMessage: 'SQL inesperado' });
        const u = usuarios[m[1]];
        return json({ status: '1', responseBody: { rows: u ? [[u.cod, m[1], u.dtlim]] : [] } });
      }
      res.statusCode = 404;
      res.end('nao');
    });
  });
  return { server, usuarios, sessoes, corpos, opcoes };
}

describe('Vínculo com o usuário do Sankhya', () => {
  let dir: string;
  let store: StoreService;
  let svc: ErpLinksService;
  let fake: ReturnType<typeof sankhyaFalso>;
  let baseUrl: string;
  let audit: { log: jest.Mock };
  let clientsList: any[];
  let records: Record<string, any>;
  const grantsByUser: Record<string, string[]> = { u1: [ZAPI, SEM_RECURSO], u2: [ZAPI] };

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-erp-'));
    process.env.PORTAL_DATA_DIR = dir;
    store = new StoreService();
    await store.onModuleInit();
    fake = sankhyaFalso();
    await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', () => r()));
    baseUrl = `http://127.0.0.1:${(fake.server.address() as AddressInfo).port}/mge`;
    clientsList = [
      { id: ZAPI, name: 'Zapi', environment: 'producao', active: true, features: { whatsapp: { enabled: true } } },
      { id: SEM_RECURSO, name: 'Social', environment: 'homologacao', active: true, features: null },
      { id: NAO_CONCEDIDA, name: 'Social', environment: 'producao', active: true, features: { whatsapp: { enabled: true } } },
    ];
    records = Object.fromEntries(clientsList.map((c) => [c.id, { ...c, apiType: 'legacy', baseUrl }]));
    audit = { log: jest.fn().mockResolvedValue(undefined) };
    svc = new ErpLinksService(
      store,
      {
        list: async () => clientsList,
        findRecord: async (id: string) => records[id],
        resolveSecrets: async () => ({ erpUser: 'SERVICO', erpPassword: SENHA_SVC }),
      } as any,
      { listByUser: async (id: string) => (grantsByUser[id] ?? []).map((clientId) => ({ clientId })) } as any,
      audit as any,
    );
  });

  afterEach(async () => {
    await new Promise((r) => fake.server.close(r));
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
  });

  const ana = { sub: 'u1', role: 'operador' };
  const bia = { sub: 'u2', role: 'operador' };
  const logins = () => fake.corpos.filter((c) => c.servico === 'MobileLoginSP.login').length;
  /** Tudo que o portal gravou em disco (store JSON) e na auditoria. */
  const rastros = () => {
    const disco = readdirSync(dir).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
    return `${disco}\n${JSON.stringify(audit.log.mock.calls)}`;
  };

  it('login certo: guarda só CODUSU e nome; senha em nenhum lugar; sessões encerradas', async () => {
    const out = await svc.link(ana, { clientId: ZAPI, login: 'maria', password: SENHA });
    expect(out.link).toMatchObject({ codUsu: 12, nomeUsu: 'MARIA' });
    const [rec] = await store.readAll<Record<string, unknown>>(ERP_LINKS);
    expect(Object.keys(rec).sort()).toEqual(['clientId', 'codUsu', 'nomeUsu', 'userId', 'verifiedAt']);
    expect(await svc.codUsuFor('u1', ZAPI)).toBe(12);
    expect(rastros()).not.toContain(SENHA);
    expect(rastros()).not.toContain(SENHA_SVC);
    // a senha da pessoa só foi ao serviço de login
    expect(fake.corpos.filter((c) => c.corpo.includes(SENHA)).map((c) => c.servico)).toEqual(['MobileLoginSP.login']);
    expect(fake.sessoes.size).toBe(0);
    expect(audit.log).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'erp.link', result: 'ok' }));
  });

  it('senha errada: recusa, não grava nada e não registra a senha', async () => {
    const errada = `errada-${randomBytes(4).toString('hex')}`;
    await expect(svc.link(ana, { clientId: ZAPI, login: 'maria', password: errada })).rejects.toThrow(BadRequestException);
    expect(await store.readAll(ERP_LINKS)).toEqual([]);
    expect(rastros()).not.toContain(errada);
    expect(audit.log).toHaveBeenLastCalledWith(expect.objectContaining({ result: 'denied', detail: 'login=maria motivo=credenciais' }));
  });

  it('3 senhas erradas bloqueiam a 4ª tentativa sem nem chamar o Sankhya (protege a conta no ERP)', async () => {
    for (let i = 0; i < 3; i++) {
      await expect(svc.link(ana, { clientId: ZAPI, login: 'maria', password: 'x' })).rejects.toThrow(BadRequestException);
    }
    const antes = logins();
    const e = await svc.link(ana, { clientId: ZAPI, login: 'maria', password: SENHA }).catch((x) => x);
    expect(e).toBeInstanceOf(HttpException);
    expect((e as HttpException).getStatus()).toBe(429);
    expect(logins()).toBe(antes);
    // o limite é por pessoa: outra pessoa do portal não é afetada
    await expect(svc.link(bia, { clientId: ZAPI, login: 'maria', password: SENHA })).resolves.toBeDefined();
  });

  it('Sankhya fora do ar não conta como senha errada', async () => {
    records[ZAPI] = { ...records[ZAPI], baseUrl: 'http://127.0.0.1:1/mge' };
    for (let i = 0; i < 4; i++) {
      await expect(svc.link(ana, { clientId: ZAPI, login: 'maria', password: SENHA })).rejects.toThrow(/Não foi possível falar com o Sankhya/);
    }
    records[ZAPI] = { ...records[ZAPI], baseUrl };
    await expect(svc.link(ana, { clientId: ZAPI, login: 'maria', password: SENHA })).resolves.toBeDefined();
  });

  it('acesso vencido no Sankhya é recusado; data futura passa', async () => {
    await expect(svc.link(ana, { clientId: ZAPI, login: 'vencido', password: SENHA })).rejects.toThrow(/vencido/);
    await expect(svc.link(ana, { clientId: ZAPI, login: 'futuro', password: SENHA })).resolves.toMatchObject({ link: { codUsu: 13 } });
  });

  it('código do login diferente do cadastro: recusa; sem código no login: confia no cadastro', async () => {
    fake.opcoes.idusu = 'errado';
    await expect(svc.link(ana, { clientId: ZAPI, login: 'maria', password: SENHA })).rejects.toThrow(/não confere/);
    expect(await store.readAll(ERP_LINKS)).toEqual([]);
    fake.opcoes.idusu = 'ausente';
    await expect(svc.link(ana, { clientId: ZAPI, login: 'maria', password: SENHA })).resolves.toMatchObject({ link: { codUsu: 12 } });
  });

  it('empresa não concedida ou sem o assistente: recusa sem chamar o Sankhya', async () => {
    await expect(svc.link(ana, { clientId: NAO_CONCEDIDA, login: 'maria', password: SENHA })).rejects.toThrow(ForbiddenException);
    await expect(svc.link(ana, { clientId: SEM_RECURSO, login: 'maria', password: SENHA })).rejects.toThrow(ForbiddenException);
    expect(fake.corpos).toEqual([]);
    expect((await svc.mine(ana)).map((c) => c.id)).toEqual([ZAPI]);
  });

  it('login com aspas ou SQL é recusado antes de qualquer chamada', async () => {
    for (const login of ["maria' OR '1'='1", 'maria;--', 'a b', '']) {
      await expect(svc.link(ana, { clientId: ZAPI, login, password: SENHA })).rejects.toThrow(/Login inválido/);
    }
    expect(fake.corpos).toEqual([]);
  });

  it('a consulta ao cadastro usa a conta de serviço, não a sessão da pessoa', async () => {
    await svc.link(ana, { clientId: ZAPI, login: 'maria', password: SENHA });
    const q = fake.corpos.filter((c) => c.servico === 'DbExplorerSP.executeQuery');
    expect(q).toHaveLength(1);
    // o fake só responde à sessão SERVICO; se o portal usasse a sessão da pessoa, o vínculo falharia
  });

  it('um usuário do Sankhya fica com uma só pessoa do portal por empresa', async () => {
    await svc.link(ana, { clientId: ZAPI, login: 'maria', password: SENHA });
    await expect(svc.link(bia, { clientId: ZAPI, login: 'maria', password: SENHA })).rejects.toThrow(ConflictException);
    expect(await svc.codUsuFor('u2', ZAPI)).toBeNull();
    expect(await svc.codUsuFor('u1', ZAPI)).toBe(12);
  });

  it('refazer troca o vínculo (sem duplicar); desvincular só remove o da própria pessoa', async () => {
    await svc.link(ana, { clientId: ZAPI, login: 'maria', password: SENHA });
    await svc.link(ana, { clientId: ZAPI, login: 'futuro', password: SENHA });
    await svc.link(bia, { clientId: ZAPI, login: 'maria', password: SENHA });
    expect(await store.readAll(ERP_LINKS)).toHaveLength(2);
    await svc.unlink(ana, ZAPI);
    expect(await svc.codUsuFor('u1', ZAPI)).toBeNull();
    expect(await svc.codUsuFor('u2', ZAPI)).toBe(12);
  });

  it('empresa que não fala direto com o ERP não aceita o vínculo', async () => {
    records[ZAPI] = { ...records[ZAPI], apiType: 'gateway' };
    await expect(svc.link(ana, { clientId: ZAPI, login: 'maria', password: SENHA })).rejects.toThrow(/não permite/);
    expect(fake.corpos).toEqual([]);
  });
});

describe('verifyErpUser: respostas estranhas do ERP', () => {
  const ok = (rb: unknown) => ({ status: 200, data: { status: '1', responseBody: rb } });
  const base = { baseUrl: 'http://erp', login: 'maria', password: 'p', serviceUser: 's', servicePassword: 'sp' };

  it('mais de uma linha no cadastro (login ambíguo) é recusado', async () => {
    const post = jest.fn()
      .mockResolvedValueOnce(ok({ jsessionid: { $: 'a' } })).mockResolvedValueOnce(ok({}))
      .mockResolvedValueOnce(ok({ jsessionid: { $: 'b' } }))
      .mockResolvedValueOnce(ok({ rows: [[1, 'MARIA', null], [2, 'MARIA', null]] }))
      .mockResolvedValue(ok({}));
    expect(await verifyErpUser(base, post)).toMatchObject({ ok: false, reason: 'nao-encontrado' });
  });

  it('resposta HTML (não JSON) no login conta como login recusado, não como sucesso', async () => {
    const post = jest.fn().mockResolvedValue({ status: 200, data: null });
    expect(await verifyErpUser(base, post)).toMatchObject({ ok: false, reason: 'credenciais' });
  });

  it('datas do Sankhya', () => {
    expect(parseSankhyaDate('2020-01-02 03:04:05.0')?.getFullYear()).toBe(2020);
    expect(parseSankhyaDate('31/12/2099')?.getFullYear()).toBe(2099);
    expect(parseSankhyaDate(null)).toBeNull();
    expect(parseSankhyaDate('lixo')).toBeNull();
  });
});
