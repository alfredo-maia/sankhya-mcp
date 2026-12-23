import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { AddressInfo } from 'net';
import { randomBytes } from 'crypto';
import { BadRequestException, ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import { VpnService } from '../vpn/vpn.service';
import { UsersService } from '../users/users.service';
import { ClientsService } from '../clients/clients.service';
import { GrantsService } from '../grants/grants.service';
import { TokensService } from '../tokens/tokens.service';
import { AuditService } from '../audit/audit.service';
import { OauthService } from '../oauth/oauth.service';
import { InternalService } from '../internal/internal.service';
import { ErpCredentialsError, ErpLinksService } from '../erp-links/erp-links.service';
import { SENHA, SENHA_SVC, sankhyaFalso } from '../erp-links/sankhya-falso.spec-helper';
import { LINK_MAX_FAILS, WaLoginService, sankhyaHost } from './wa-login.service';
import { WA_SESSIONS } from './wa-login.types';

/**
 * Número da empresa + login pelo link (spec 0002). Serviços reais (store em disco, cofre, tokens,
 * resolve do gateway) e um Sankhya falso por HTTP. Os testes tentam quebrar: estranhos, gente sem
 * "Permite WhatsApp", outra empresa, link reusado/vencido/de outra pessoa, força bruta, validade.
 */
const NUM = '5562999990000'; // chip que atende Zapi e Social
const OUTRO_NUM = '5562988880000';
const DIA = 86_400_000;

describe('WhatsApp: número da empresa e login pelo link', () => {
  let dir: string;
  let store: StoreService;
  let users: UsersService;
  let clients: ClientsService;
  let grants: GrantsService;
  let tokens: TokensService;
  let audit: AuditService;
  let erp: ErpLinksService;
  let wa: WaLoginService;
  let internal: InternalService;
  let fake: ReturnType<typeof sankhyaFalso>;
  let baseUrl: string;
  const gateway = { pair: jest.fn(), qr: jest.fn() };
  const ids: Record<string, string> = {};
  const ph: Record<string, string> = {
    maria: '5562991230001', // cadastro com o 9; o WhatsApp manda sem
    joao: '5562991230002',
    ana: '5562991230003',
    bia: '5562991230004',
    inativo: '5562991230005',
  };
  const semNove = (p: string) => p.slice(0, 4) + p.slice(5);

  const build = () => {
    erp = new ErpLinksService(store, clients, grants, audit);
    wa = new WaLoginService(store, new VaultService(), tokens, grants, clients, users, audit, erp, gateway as any);
    internal = new InternalService(tokens, users, grants, clients, new VpnService(store, new VaultService()), audit, new OauthService(store, grants),
      undefined, undefined, erp, wa);
  };

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-walogin-'));
    process.env.PORTAL_DATA_DIR = dir;
    process.env.PORTAL_MASTER_KEY = VaultService.generateMasterKey();
    store = new StoreService();
    await store.onModuleInit();
    fake = sankhyaFalso();
    await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', () => r()));
    baseUrl = `http://127.0.0.1:${(fake.server.address() as AddressInfo).port}/mge`;
    users = new UsersService(store);
    clients = new ClientsService(store, new VaultService(), new VpnService(store, new VaultService()));
    grants = new GrantsService(store);
    tokens = new TokensService(store);
    audit = new AuditService(store);
    build();

    const mk = async (name: string, env: string, extra: Record<string, unknown>) =>
      (await clients.create({ name, environment: env, baseUrl, apiType: 'legacy', erpUser: 'SERVICO', erpPassword: SENHA_SVC, ...extra } as any)).id;
    ids.zapi = await mk('Zapi', 'producao', {
      features: { whatsapp: { enabled: true } }, whatsappNumber: NUM,
      branding: { displayName: 'Zapi Distribuidora', primaryColor: '#0b5d4b' },
    });
    ids.social = await mk('Social', 'producao', { features: { whatsapp: { enabled: true, loginValidityDays: 2 } }, whatsappNumber: semNove(NUM) });
    ids.desligada = await mk('Desligada', 'producao', { features: { whatsapp: { enabled: false } }, whatsappNumber: NUM });
    ids.outra = await mk('Outra', 'producao', { features: { whatsapp: { enabled: true } }, whatsappNumber: OUTRO_NUM });

    const mkUser = async (u: string, allowed: boolean, companies: string[], role: 'operador' | 'admin' = 'operador') => {
      const r = await users.create({ username: u, name: `${u[0].toUpperCase()}${u.slice(1)} Silva`, password: 'senhaforte1', role, phone: ph[u], whatsappAllowed: allowed });
      ids[u] = r.id;
      for (const c of companies) await grants.upsert(r.id, ids[c], 'read');
    };
    await mkUser('maria', true, ['zapi', 'desligada']);
    await mkUser('joao', false, ['zapi']);
    await mkUser('ana', true, ['outra']);
    await mkUser('bia', true, ['zapi', 'social']);
    await mkUser('inativo', true, ['zapi']);
    await users.setActive(ids.inativo, false);
  });

  afterEach(async () => {
    jest.useRealTimers();
    relogioFalso = false;
    await new Promise((r) => fake.server.close(r));
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
    delete process.env.PORTAL_MASTER_KEY;
    delete process.env.PORTAL_ERP_LINK_MAX_FAILS;
  });

  const inst = WaLoginService.instanceFor(NUM)!;
  const idOf = (url: string) => new URL(url).searchParams.get('entrar')!;
  const loginLink = async (who: string, opts: { switchCompany?: boolean } = {}) => {
    const r = await wa.sender({ instance: inst, phone: semNove(ph[who]), ...opts });
    if (r.state !== 'login') throw new Error(`esperava login, veio ${JSON.stringify(r)}`);
    return idOf(r.url);
  };
  const rastros = () => readdirSync(dir).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
  const logins = () => fake.corpos.filter((c) => c.servico === 'MobileLoginSP.login').length;
  /** Só o relógio de Date avança (servidor HTTP e timers continuam reais). */
  let relogioFalso = false;
  const avancar = (ms: number) => {
    if (!relogioFalso) {
      jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'] });
      relogioFalso = true;
    }
    jest.setSystemTime(Date.now() + ms);
  };

  it('números: um chip atende Zapi e Social (com e sem o 9); empresa com o assistente desligado fica de fora', async () => {
    const nums = await wa.numbers();
    const meu = nums.find((n) => n.instance === inst)!;
    expect(meu.empresas.map((e) => e.clientId).sort()).toEqual([ids.zapi, ids.social].sort());
    expect(nums.find((n) => n.instance === WaLoginService.instanceFor(OUTRO_NUM))!.empresas.map((e) => e.clientId)).toEqual([ids.outra]);
    expect(nums.flatMap((n) => n.empresas.map((e) => e.clientId))).not.toContain(ids.desligada);
  });

  it('ignora em silêncio: estranho, sem "Permite WhatsApp", outra empresa, inativo, número sem empresa', async () => {
    const casos: [string, string, string][] = [
      ['5562977776666', inst, 'desconhecido'],
      [ph.joao, inst, 'sem-permite-whatsapp'],
      [ph.ana, inst, 'sem-concessao'],
      [ph.inativo, inst, 'desconhecido'],
      [ph.maria, 'snkia-n-556277770000', 'numero-sem-empresa'],
      [ph.maria, 'snkia-pessoal-inexistente', 'nao-e-o-dono'],
    ];
    for (const [phone, instance, reason] of casos) {
      expect(await wa.sender({ instance, phone })).toEqual({ state: 'ignore', reason });
    }
    expect(fake.corpos).toEqual([]);
  });

  it('quem pode recebe o link (o mesmo, com ou sem o 9); o id do link não fica guardado em claro', async () => {
    const a = await wa.sender({ instance: inst, phone: ph.maria });
    const b = await wa.sender({ instance: inst, phone: semNove(ph.maria) });
    expect(a).toMatchObject({ state: 'login', minutes: 60, empresas: ['Zapi Distribuidora'] });
    expect(b).toEqual(a);
    const id = idOf((a as any).url);
    expect(id.length).toBeGreaterThanOrEqual(32);
    expect(rastros()).not.toContain(id);
  });

  it('a página do link mostra só as empresas da pessoa, com a marca; nada de outra empresa', async () => {
    const v = await wa.view(await loginLink('maria'));
    expect(v.empresas).toEqual([{ id: ids.zapi, nome: 'Zapi Distribuidora', environment: 'producao', sankhya: new URL(baseUrl).host, primaryColor: '#0b5d4b', logoDataUrl: null }]);
    expect(v.pessoa).toBe('Maria');
    expect(v.telefone).not.toContain('91230001');
    const vb = await wa.view(await loginLink('bia'));
    expect(vb.empresas.map((e) => e.id).sort()).toEqual([ids.zapi, ids.social].sort());
  });

  it('login certo: sessão só leitura daquela empresa; o gateway recebe o CODUSU; senha em lugar nenhum', async () => {
    const out = await wa.login(await loginLink('maria'), { clientId: ids.zapi, login: 'maria', password: SENHA }, '10.0.0.1');
    expect(out).toMatchObject({ codUsu: 12, nomeUsu: 'MARIA', empresa: 'Zapi Distribuidora' });
    const s = await wa.sender({ instance: inst, phone: ph.maria });
    expect(s).toMatchObject({ state: 'ok', clientId: ids.zapi, nomeUsu: 'MARIA', ownerName: 'Maria Silva' });
    const token = (s as any).token as string;
    const r = await internal.resolve(token, ids.zapi);
    expect(r.erpCodUsu).toBe(12);
    expect(r.erpPermissions).toBe(true);
    expect(r.access).toBe('read');
    // o token da sessão não abre outra empresa, nem a que a pessoa tem concessão
    await expect(internal.resolve(token, ids.desligada)).rejects.toBeInstanceOf(HttpException);
    const [sess] = await store.readAll<Record<string, unknown>>(WA_SESSIONS);
    expect(Object.keys(sess).sort()).toEqual(['clientId', 'createdAt', 'expiresAt', 'tokenEnc', 'tokenId', 'userId']);
    const tudo = rastros();
    expect(tudo).not.toContain(SENHA);
    expect(tudo).not.toContain(SENHA_SVC);
    expect(tudo).not.toContain(token);
  });

  it('sessão ok leva o glossário da empresa atendida; outra empresa, outro glossário', async () => {
    const glo = [{ termo: 'vendas', definicao: 'TOPs 55, 97, 123' }];
    await clients.update(ids.zapi, { glossario: glo } as any);
    await wa.login(await loginLink('maria'), { clientId: ids.zapi, login: 'maria', password: SENHA }, null);
    expect(await wa.sender({ instance: inst, phone: ph.maria })).toMatchObject({ state: 'ok', clientId: ids.zapi, glossario: glo });
    // Bia entra na Social (sem glossário): nada da Zapi
    await wa.login(await loginLink('bia'), { clientId: ids.social, login: 'futuro', password: SENHA }, null);
    const bia = await wa.sender({ instance: inst, phone: ph.bia });
    expect(bia).toMatchObject({ state: 'ok', clientId: ids.social, glossario: [] });
    // link de login não leva glossário (ainda não se sabe a empresa)
    expect(await wa.sender({ instance: inst, phone: ph.maria, switchCompany: true })).not.toHaveProperty('glossario');
  });

  it('link vale uma vez: depois de usado some (página e POST)', async () => {
    const id = await loginLink('maria');
    await wa.login(id, { clientId: ids.zapi, login: 'maria', password: SENHA }, null);
    await expect(wa.view(id)).rejects.toBeInstanceOf(NotFoundException);
    const antes = logins();
    await expect(wa.login(id, { clientId: ids.zapi, login: 'maria', password: SENHA }, null)).rejects.toBeInstanceOf(NotFoundException);
    expect(logins()).toBe(antes);
  });

  it('dois envios ao mesmo tempo com o mesmo link: só um cria sessão', async () => {
    const id = await loginLink('maria');
    const r = await Promise.allSettled([
      wa.login(id, { clientId: ids.zapi, login: 'maria', password: SENHA }, null),
      wa.login(id, { clientId: ids.zapi, login: 'maria', password: SENHA }, null),
    ]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const falha = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
    expect(falha.reason).toBeInstanceOf(ConflictException);
    expect((await tokens.listByUser(ids.maria)).filter((t) => t.active)).toHaveLength(1);
  });

  it('link vencido (mais de 1 h) não vale; link inventado ou adulterado também não', async () => {
    const id = await loginLink('maria');
    await expect(wa.view(`${id.slice(0, -2)}xx`)).rejects.toBeInstanceOf(NotFoundException);
    await expect(wa.view('x'.repeat(32))).rejects.toBeInstanceOf(NotFoundException);
    avancar(61 * 60_000);
    await expect(wa.view(id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(wa.login(id, { clientId: ids.zapi, login: 'maria', password: SENHA }, null)).rejects.toBeInstanceOf(NotFoundException);
    expect(fake.corpos).toEqual([]);
  });

  it('empresa fora do link é recusada antes de falar com o Sankhya', async () => {
    const id = await loginLink('maria');
    for (const c of [ids.social, ids.outra, ids.desligada]) {
      await expect(wa.login(id, { clientId: c, login: 'maria', password: SENHA }, null)).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(fake.corpos).toEqual([]);
  });

  it('link de uma pessoa nunca cria sessão para outra', async () => {
    const id = await loginLink('maria');
    await wa.login(id, { clientId: ids.zapi, login: 'futuro', password: SENHA }, null);
    // a sessão é da Maria (dona do link), mesmo com outro usuário do Sankhya
    expect((await store.readAll<{ userId: string }>(WA_SESSIONS)).map((s) => s.userId)).toEqual([ids.maria]);
    expect(await wa.sender({ instance: inst, phone: ph.bia })).toMatchObject({ state: 'login' });
  });

  it('senha errada: conta no link e no IP; 5 falhas matam o link; a senha não fica registrada', async () => {
    process.env.PORTAL_ERP_LINK_MAX_FAILS = '50'; // isola o limite do link do limite por pessoa
    build();
    const id = await loginLink('maria');
    const errada = `errada-${randomBytes(4).toString('hex')}`;
    for (let i = 0; i < LINK_MAX_FAILS; i++) {
      await expect(wa.login(id, { clientId: ids.zapi, login: 'maria', password: errada }, '10.0.0.9')).rejects.toBeInstanceOf(ErpCredentialsError);
    }
    await expect(wa.view(id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(wa.login(id, { clientId: ids.zapi, login: 'maria', password: SENHA }, '10.0.0.9')).rejects.toBeInstanceOf(NotFoundException);
    expect(await store.readAll(WA_SESSIONS)).toEqual([]);
    expect(rastros()).not.toContain(errada);
    // pedir de novo no WhatsApp gera outro link, mas a pessoa segue travada por 15 min (5 falhas/pessoa),
    // sem nem chamar o Sankhya: trocar de link não reabre a força bruta
    const novo = await loginLink('maria');
    expect(novo).not.toBe(id);
    const antes = logins();
    const e = await wa.login(novo, { clientId: ids.zapi, login: 'maria', password: SENHA }, '10.0.0.8').catch((x) => x);
    expect((e as HttpException).getStatus()).toBe(429);
    expect(logins()).toBe(antes);
    avancar(16 * 60_000);
    const depois = await loginLink('maria');
    await expect(wa.login(depois, { clientId: ids.zapi, login: 'maria', password: SENHA }, '10.0.0.8')).resolves.toMatchObject({ codUsu: 12 });
  });

  it('muitas falhas do mesmo IP bloqueiam (429) mesmo trocando de link, sem chamar o Sankhya', async () => {
    process.env.PORTAL_ERP_LINK_MAX_FAILS = '50';
    process.env.PORTAL_WA_LOGIN_IP_MAX_FAILS = '3';
    build();
    delete process.env.PORTAL_WA_LOGIN_IP_MAX_FAILS;
    const id = await loginLink('maria');
    for (let i = 0; i < 3; i++) {
      await expect(wa.login(id, { clientId: ids.zapi, login: 'maria', password: 'x' }, '10.9.9.9')).rejects.toBeInstanceOf(ErpCredentialsError);
    }
    const idBia = await loginLink('bia');
    const antes = logins();
    const e = await wa.login(idBia, { clientId: ids.zapi, login: 'futuro', password: SENHA }, '10.9.9.9').catch((x) => x);
    expect((e as HttpException).getStatus()).toBe(429);
    expect(logins()).toBe(antes);
  });

  it('login vence no prazo da empresa (7 dias padrão; Social 2): volta a pedir o link e o token morre', async () => {
    await wa.login(await loginLink('maria'), { clientId: ids.zapi, login: 'maria', password: SENHA }, null);
    const tok = ((await wa.sender({ instance: inst, phone: ph.maria })) as any).token;
    avancar(6 * DIA);
    expect(await wa.sender({ instance: inst, phone: ph.maria })).toMatchObject({ state: 'ok' });
    avancar(1.1 * DIA);
    expect(await wa.sender({ instance: inst, phone: ph.maria })).toMatchObject({ state: 'login' });
    await expect(internal.resolve(tok, ids.zapi)).rejects.toBeInstanceOf(HttpException);
  });

  it('validade configurada na empresa (Social = 2 dias)', async () => {
    await wa.login(await loginLink('bia'), { clientId: ids.social, login: 'futuro', password: SENHA }, null);
    avancar(1.5 * DIA);
    expect(await wa.sender({ instance: inst, phone: ph.bia })).toMatchObject({ state: 'ok', clientId: ids.social });
    avancar(0.6 * DIA);
    expect(await wa.sender({ instance: inst, phone: ph.bia })).toMatchObject({ state: 'login' });
  });

  it('admin diminui a validade depois do login: vale a regra nova na hora', async () => {
    await wa.login(await loginLink('maria'), { clientId: ids.zapi, login: 'maria', password: SENHA }, null);
    await clients.update(ids.zapi, { features: { whatsapp: { enabled: true, loginValidityDays: 1 } } } as any);
    avancar(1.2 * DIA);
    expect(await wa.sender({ instance: inst, phone: ph.maria })).toMatchObject({ state: 'login' });
  });

  it('admin aumenta a validade depois do login: o token já vencido não é entregue (pede o link)', async () => {
    await wa.login(await loginLink('bia'), { clientId: ids.social, login: 'futuro', password: SENHA }, null);
    await clients.update(ids.social, { features: { whatsapp: { enabled: true, loginValidityDays: 30 } } } as any);
    avancar(3 * DIA);
    expect(await wa.sender({ instance: inst, phone: ph.bia })).toMatchObject({ state: 'login' });
  });

  it('tirar "Permite WhatsApp" ou a concessão corta na hora: o número ignora e o gateway recusa o token', async () => {
    await wa.login(await loginLink('maria'), { clientId: ids.zapi, login: 'maria', password: SENHA }, null);
    const tok = ((await wa.sender({ instance: inst, phone: ph.maria })) as any).token;
    await users.setProfile(ids.maria, { whatsappAllowed: false });
    expect(await wa.sender({ instance: inst, phone: ph.maria })).toEqual({ state: 'ignore', reason: 'sem-permite-whatsapp' });
    await expect(internal.resolve(tok, ids.zapi)).rejects.toBeInstanceOf(HttpException);

    await users.setProfile(ids.maria, { whatsappAllowed: true });
    expect(await wa.sender({ instance: inst, phone: ph.maria })).toMatchObject({ state: 'ok' });
    const g = (await grants.listByUser(ids.maria)).find((x) => x.clientId === ids.zapi)!;
    await grants.remove(g.id);
    expect(await wa.sender({ instance: inst, phone: ph.maria })).toMatchObject({ state: 'ignore' });
    await expect(internal.resolve(tok, ids.zapi)).rejects.toBeInstanceOf(HttpException);
  });

  it('/empresa troca de empresa: link novo mesmo com sessão; a sessão antiga e o token antigo morrem', async () => {
    await wa.login(await loginLink('bia'), { clientId: ids.zapi, login: 'futuro', password: SENHA }, null);
    const velho = ((await wa.sender({ instance: inst, phone: ph.bia })) as any).token;
    const id = await loginLink('bia', { switchCompany: true });
    await wa.login(id, { clientId: ids.social, login: 'futuro', password: SENHA }, null);
    const s = await wa.sender({ instance: inst, phone: ph.bia });
    expect(s).toMatchObject({ state: 'ok', clientId: ids.social });
    await expect(internal.resolve(velho, ids.zapi)).rejects.toBeInstanceOf(HttpException);
    expect(await store.readAll(WA_SESSIONS)).toHaveLength(1);
  });

  it('um usuário do Sankhya fica com uma só pessoa: o link continua valendo para tentar o certo', async () => {
    await wa.login(await loginLink('maria'), { clientId: ids.zapi, login: 'maria', password: SENHA }, null);
    const id = await loginLink('bia');
    await expect(wa.login(id, { clientId: ids.zapi, login: 'maria', password: SENHA }, null)).rejects.toBeInstanceOf(ConflictException);
    await expect(wa.login(id, { clientId: ids.zapi, login: 'futuro', password: SENHA }, null)).resolves.toMatchObject({ codUsu: 13 });
  });

  it('modo pessoal (conversa consigo mesmo): só o dono; sem login pede o link; depois usa o token do vínculo', async () => {
    const vault = new VaultService();
    const pessoal = await tokens.create({ userId: ids.maria, name: 'WhatsApp pessoal', clientIds: [ids.zapi], maxAccess: 'read', expiresInDays: null, purpose: 'whatsapp' });
    await store.mutate('whatsapp_links', () => ({
      rows: [{ userId: ids.maria, clientIds: [ids.zapi], phone: ph.maria, instance: 'snkia-abc123', tokenId: pessoal.token.id,
        tokenEnc: vault.encrypt(pessoal.plaintext), status: 'connected', createdAt: '', updatedAt: '', connectedAt: null }],
      result: true,
    }));
    expect(await wa.sender({ instance: 'snkia-abc123', phone: ph.bia })).toEqual({ state: 'ignore', reason: 'nao-e-o-dono' });
    const r = await wa.sender({ instance: 'snkia-abc123', phone: semNove(ph.maria) });
    expect(r.state).toBe('login');
    await wa.login(idOf((r as any).url), { clientId: ids.zapi, login: 'maria', password: SENHA }, null);
    const ok = await wa.sender({ instance: 'snkia-abc123', phone: ph.maria });
    expect(ok).toMatchObject({ state: 'ok', token: pessoal.plaintext, nomeUsu: 'MARIA', glossario: [] });
    // modo pessoal também recebe o glossário da empresa atendida
    await clients.update(ids.zapi, { glossario: [{ termo: 'PJs', definicao: "parceiros com TIPPESSOA='J'" }] } as any);
    expect(await wa.sender({ instance: 'snkia-abc123', phone: ph.maria })).toMatchObject({
      state: 'ok', glossario: [{ termo: 'PJs', definicao: "parceiros com TIPPESSOA='J'" }],
    });
    expect(await store.readAll(WA_SESSIONS)).toEqual([]);
    // no modo pessoal também vence (7 dias da Zapi)
    avancar(7.1 * DIA);
    expect(await wa.sender({ instance: 'snkia-abc123', phone: ph.maria })).toMatchObject({ state: 'login' });
  });

  it('pareamento do número: exige número cadastrado e usa a instância do chip (a mesma para quem divide)', async () => {
    gateway.pair.mockResolvedValue({ pairingCode: 'ABCD-1234', qr: null });
    await expect(wa.pairNumber(ids.social, ids.maria)).resolves.toMatchObject({ pairingCode: 'ABCD-1234' });
    await wa.pairNumber(ids.zapi, ids.maria);
    expect(gateway.pair.mock.calls.map((c) => c[0])).toEqual([inst, inst]);
    const st = await wa.numberStatus(ids.zapi);
    expect(st).toMatchObject({ status: 'pending', sharedWith: ['Social (producao)', 'Desligada (producao)'] });
    const sem = (await clients.create({ name: 'Sem', environment: 'producao', baseUrl, apiType: 'legacy', erpUser: 'a', erpPassword: 'b' } as any)).id;
    await expect(wa.pairNumber(sem, ids.maria)).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('confirmação pelo portal (MCP normal)', () => {
    const me = (who: string) => ({ sub: ids[who], role: 'operador' });

    it('lista as empresas da pessoa: pendentes e confirmadas; nada de empresa sem concessão', async () => {
      const st = await wa.portalStatus(me('maria'));
      expect(st.confirmadas).toEqual([]);
      expect(st.pendentes.map((c) => c.id).sort()).toEqual([ids.zapi, ids.desligada].sort());
      expect(st.pendentes.find((c) => c.id === ids.zapi)!.nome).toBe('Zapi Distribuidora');
      // controle: a Ana só tem a Outra
      expect((await wa.portalStatus(me('ana'))).pendentes.map((c) => c.id)).toEqual([ids.outra]);
      // inativo: nada
      expect(await wa.portalStatus(me('inativo'))).toEqual({ pendentes: [], confirmadas: [] });
    });

    it('empresa só API Gateway não pede confirmação: não há login do Sankhya para a pessoa', async () => {
      const sv = (await clients.create({ name: 'SV', environment: 'producao', apiType: 'gateway', gwClientId: 'c', gwClientSecret: 's', gwToken: 't' } as any)).id;
      await grants.upsert(ids.maria, sv, 'read');
      const st = await wa.portalStatus(me('maria'));
      expect([...st.pendentes, ...st.confirmadas].map((c) => c.id)).not.toContain(sv);
      await expect(wa.portalLink(me('maria'), [sv])).rejects.toBeInstanceOf(BadRequestException);
    });

    it('link do portal: página com a marca, login vincula o CODUSU sem criar token nem sessão do WhatsApp', async () => {
      const { entrar } = await wa.portalLink(me('maria'), [ids.zapi]);
      const v = await wa.view(entrar);
      expect(v.modo).toBe('portal');
      expect(v.empresas.map((e) => e.id)).toEqual([ids.zapi]);
      expect(v.empresas[0]).toMatchObject({ nome: 'Zapi Distribuidora', primaryColor: '#0b5d4b' });
      const tokensAntes = (await tokens.listByUser(ids.maria)).length;
      const out = await wa.login(entrar, { clientId: ids.zapi, login: 'maria', password: SENHA }, '10.0.0.9');
      expect(out).toMatchObject({ codUsu: 12, nomeUsu: 'MARIA', modo: 'portal', expiresAt: null });
      expect((await tokens.listByUser(ids.maria)).length).toBe(tokensAntes);
      expect(await store.readAll(WA_SESSIONS)).toEqual([]);
      expect(await erp.codUsuFor(ids.maria, ids.zapi)).toBe(12);
      const st = await wa.portalStatus(me('maria'));
      expect(st.confirmadas).toEqual([{ id: ids.zapi, nome: 'Zapi Distribuidora', codUsu: 12, nomeUsu: 'MARIA' }]);
      expect(st.pendentes.map((c) => c.id)).toEqual([ids.desligada]);
      // o token comum da pessoa passa a levar o CODUSU para a trava do gateway
      const { plaintext } = await tokens.create({ userId: ids.maria, name: 'agente', clientIds: [ids.zapi], maxAccess: 'read' } as any);
      const r = await internal.resolve(plaintext, ids.zapi);
      expect(r).toMatchObject({ erpCodUsu: 12, erpPermissions: true });
      // link de uso único
      await expect(wa.login(entrar, { clientId: ids.zapi, login: 'maria', password: SENHA }, '10.0.0.9')).rejects.toBeInstanceOf(NotFoundException);
      // auditoria sem senha
      expect(rastros()).not.toContain(SENHA);
    });

    it('não dá para pedir link de empresa alheia nem usar o link para outra empresa', async () => {
      await expect(wa.portalLink(me('ana'), [ids.zapi])).rejects.toBeInstanceOf(BadRequestException);
      const { entrar } = await wa.portalLink(me('maria'), [ids.zapi]);
      await expect(wa.login(entrar, { clientId: ids.outra, login: 'maria', password: SENHA }, '10.0.0.9')).rejects.toBeInstanceOf(BadRequestException);
      // sem lista: todas as empresas da pessoa (inclusive a com o assistente desligado: o MCP não depende dele)
      const todas = await wa.portalLink(me('maria'));
      expect((await wa.view(todas.entrar)).empresas.map((e) => e.id).sort()).toEqual([ids.zapi, ids.desligada].sort());
    });

    it('senha errada conta no link e no IP; certo depois funciona', async () => {
      const { entrar } = await wa.portalLink(me('maria'), [ids.zapi]);
      await expect(wa.login(entrar, { clientId: ids.zapi, login: 'maria', password: 'errada' }, '10.0.0.7')).rejects.toBeInstanceOf(ErpCredentialsError);
      const out = await wa.login(entrar, { clientId: ids.zapi, login: 'maria', password: SENHA }, '10.0.0.7');
      expect(out.codUsu).toBe(12);
    });
  });
});

describe('endereço do Sankhya mostrado na página do link', () => {
  it('só host e porta: nunca usuário, senha, caminho ou consulta', () => {
    expect(sankhyaHost('http://200.170.147.225:58037/mge')).toBe('200.170.147.225:58037');
    expect(sankhyaHost('https://erp.exemplo.com.br/mge?x=1')).toBe('erp.exemplo.com.br');
    expect(sankhyaHost('https://usuario:segredo@erp.exemplo.com.br:8443/mge')).toBe('erp.exemplo.com.br:8443');
  });
  it('endereço inválido ou de outro protocolo: nada', () => {
    for (const v of ['', null, undefined, 'nao-e-url', 'ftp://erp/mge', 'javascript:alert(1)']) expect(sankhyaHost(v as any)).toBeNull();
  });
});
