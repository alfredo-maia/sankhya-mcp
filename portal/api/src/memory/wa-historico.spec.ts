import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { AddressInfo } from 'net';
import { ArgumentMetadata, BadRequestException, ForbiddenException, ValidationPipe } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import { VpnService } from '../vpn/vpn.service';
import { UsersService } from '../users/users.service';
import { ClientsService } from '../clients/clients.service';
import { GrantsService } from '../grants/grants.service';
import { TokensService } from '../tokens/tokens.service';
import { AuditService } from '../audit/audit.service';
import { OauthService } from '../oauth/oauth.service';
import { ErpLinksService } from '../erp-links/erp-links.service';
import { SENHA, SENHA_SVC, sankhyaFalso } from '../erp-links/sankhya-falso.spec-helper';
import { WaLoginService } from '../wa-login/wa-login.service';
import { MemoryService } from './memory.service';
import { AiMemoryClient } from './aimemory.client';
import { WaMemoryService } from './wa-memory.service';
import {
  WA_HISTORICO_MAX_TURNOS,
  WaHistoricoService,
  WaTurnoRecord,
  mascararTurno,
  termosDaBusca,
  waHistoricoCollection,
} from './wa-historico.service';
import { WaHistoricoBuscarDto, WaHistoricoTurnoDto, WaMemoryInternalController } from './wa-memory.controller';

const NUM = '5562999990000'; // chip que atende Zapi, Social e SemMemoria
const DIA = 86_400_000;

/** Tudo o que está gravado no diretório do portal (JSON store), para procurar texto em claro. */
function disco(dir: string): string {
  return readdirSync(dir).map((f) => { try { return readFileSync(join(dir, f), 'utf8'); } catch { return ''; } }).join('\n');
}

describe('WhatsApp: histórico de conversas pesquisável (cifrado, por pessoa e empresa)', () => {
  let dir: string;
  let store: StoreService;
  let vault: VaultService;
  let users: UsersService;
  let clients: ClientsService;
  let grants: GrantsService;
  let tokens: TokensService;
  let audit: AuditService;
  let wa: WaLoginService;
  let hist: WaHistoricoService;
  let mem: WaMemoryService;
  let fake: ReturnType<typeof sankhyaFalso>;
  const ids: Record<string, string> = {};
  const ph: Record<string, string> = { maria: '5562991230001', bia: '5562991230004' };
  const inst = WaLoginService.instanceFor(NUM)!;
  const idOf = (url: string) => new URL(url).searchParams.get('entrar')!;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-wahist-'));
    process.env.PORTAL_DATA_DIR = dir;
    process.env.PORTAL_MASTER_KEY = VaultService.generateMasterKey();
    store = new StoreService();
    await store.onModuleInit();
    fake = sankhyaFalso();
    await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', () => r()));
    const baseUrl = `http://127.0.0.1:${(fake.server.address() as AddressInfo).port}/mge`;
    vault = new VaultService();
    users = new UsersService(store);
    clients = new ClientsService(store, vault, new VpnService(store, vault));
    grants = new GrantsService(store);
    tokens = new TokensService(store);
    audit = new AuditService(store);
    const erp = new ErpLinksService(store, clients, grants, audit);
    wa = new WaLoginService(store, vault, tokens, grants, clients, users, audit, erp, { pair: jest.fn(), qr: jest.fn() } as any);
    hist = new WaHistoricoService(store, vault, wa, clients, tokens, users, grants, audit);
    // ai-memory desligado: o histórico é do portal e não depende dele
    const aim = { configured: () => false } as unknown as AiMemoryClient;
    const memory = new MemoryService(tokens, new OauthService(store, grants), grants, users, vault, store, clients, aim);
    mem = new WaMemoryService(memory, wa, clients, store, audit);

    const mk = async (name: string, extra: Record<string, unknown>) =>
      (await clients.create({ name, environment: 'producao', baseUrl, apiType: 'legacy', erpUser: 'SERVICO', erpPassword: SENHA_SVC, ...extra } as any)).id;
    ids.zapi = await mk('Zapi', { features: { whatsapp: { enabled: true, memoria: true } }, whatsappNumber: NUM });
    ids.social = await mk('Social', { features: { whatsapp: { enabled: true, memoria: true, memoriaDias: 30, loginValidityDays: 90 } }, whatsappNumber: NUM });
    ids.semMemoria = await mk('SemMemoria', { features: { whatsapp: { enabled: true } }, whatsappNumber: NUM });
    const mkUser = async (u: string, companies: string[]) => {
      const r = await users.create({ username: u, name: `${u} Silva`, password: 'senhaforte1', role: 'operador', phone: ph[u], whatsappAllowed: true });
      ids[u] = r.id;
      for (const c of companies) await grants.upsert(r.id, ids[c], 'read');
    };
    await mkUser('maria', ['zapi', 'semMemoria']);
    await mkUser('bia', ['zapi', 'social']);
  });

  afterEach(async () => {
    jest.useRealTimers();
    await new Promise((r) => fake.server.close(r));
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
    delete process.env.PORTAL_MASTER_KEY;
  });

  /** Entra pelo link na empresa pedida (como no WhatsApp) e devolve o token da sessão. */
  const entrar = async (who: 'maria' | 'bia', clientId: string, opts: { switchCompany?: boolean } = {}) => {
    const r = await wa.sender({ instance: inst, phone: ph[who], switchCompany: opts.switchCompany });
    if (r.state !== 'login') throw new Error(`esperava login, veio ${r.state}`);
    await wa.login(idOf(r.url), { clientId, login: who === 'maria' ? 'maria' : 'futuro', password: SENHA }, null);
    const ok = await wa.sender({ instance: inst, phone: ph[who] });
    if (ok.state !== 'ok') throw new Error('sessão não ficou ativa');
    return ok.token;
  };
  const quem = (who: 'maria' | 'bia') => ({ instance: inst, phone: ph[who] });
  const turno = (who: 'maria' | 'bia', pergunta: string, resposta = 'ok') => hist.registrar({ ...quem(who), pergunta, resposta });
  const linhas = (userId: string) => store.readAll<WaTurnoRecord>(waHistoricoCollection(userId));
  const abrir = (r: WaTurnoRecord) => JSON.parse(vault.decrypt(r.enc)) as { p: string; r: string };

  it('grava cifrado em repouso: o texto não aparece no armazenamento, mas a busca acha', async () => {
    const token = await entrar('maria', ids.zapi);
    expect(await turno('maria', 'Quanto faturou o parceiro Mercado Bom em novembro?', 'O Mercado Bom faturou R$ 12.345,67 em novembro.')).toEqual({ gravado: true });
    const [r] = await linhas(ids.maria);
    expect(r.enc.startsWith('v1:')).toBe(true);
    expect(Object.keys(r).sort()).toEqual(['at', 'chip', 'clientId', 'enc', 'expiraEm', 'id', 'userId']);
    expect(r.chip).not.toContain(NUM.slice(4)); // a instância entra como hash
    const gravado = disco(dir);
    for (const s of ['Mercado Bom', 'faturou', 'novembro', '12.345,67']) expect(gravado).not.toContain(s);
    const achou = await hist.buscar({ agentToken: token, clientId: ids.zapi }, 'mercado bom');
    expect(achou.ativa).toBe(true);
    expect(achou.itens).toHaveLength(1);
    expect(achou.itens[0]).toEqual({ data: r.at, pergunta: 'Quanto faturou o parceiro Mercado Bom em novembro?', resposta: 'O Mercado Bom faturou R$ 12.345,67 em novembro.' });
  });

  it('mascara CPF, CNPJ, e-mail, telefone, token, linha digitável e senha, sem descartar o turno', async () => {
    const token = await entrar('maria', ids.zapi);
    const segredos = ['123.456.789-09', '11.222.333/0001-81', 'maria@empresa.com.br', '(62) 99123-0001', 'smcp_abcdefghijklmnop',
      '23793381286000000000300000000400184340000012345', 'xyz123'];
    expect(await turno('maria',
      'Boleto do CPF 123.456.789-09 e CNPJ 11.222.333/0001-81, e-mail maria@empresa.com.br, fone (62) 99123-0001. Minha senha é xyz123. Fim',
      'Linha 23793381286000000000300000000400184340000012345; token smcp_abcdefghijklmnop')).toEqual({ gravado: true });
    const [r] = await linhas(ids.maria);
    const t = abrir(r);
    for (const s of segredos) expect(`${t.p}\n${t.r}`).not.toContain(s);
    expect(t.p).toContain('[protegido]');
    expect(t.p).toContain('Boleto do CPF');
    expect(t.p).toMatch(/Fim$/); // só a frase da senha é mascarada
    const achou = await hist.buscar({ agentToken: token, clientId: ids.zapi }, 'boleto');
    expect(JSON.stringify(achou)).not.toMatch(/123\.456|maria@|99123|xyz123|smcp_/);
    expect(mascararTurno('a senha do Sankhya é xyz123', 1000)).toBe('a senha [protegido]');
  });

  it('limites: pergunta até 1000, resposta até 2000, trecho da busca até 400 e no máximo 500 turnos por pessoa', async () => {
    const token = await entrar('maria', ids.zapi);
    await turno('maria', `estoque ${'p'.repeat(1500)}`, `estoque ${'r'.repeat(3000)}`);
    const [r] = await linhas(ids.maria);
    expect(abrir(r).p.length).toBe(1000);
    expect(abrir(r).r.length).toBe(2000);
    const [achado] = (await hist.buscar({ agentToken: token, clientId: ids.zapi }, 'estoque')).itens;
    expect(achado.pergunta.length).toBeLessThanOrEqual(400);
    expect(achado.resposta.length).toBeLessThanOrEqual(400);

    // 499 turnos antigos já guardados + 1 = 500; mais 3 descartam os 3 mais antigos
    const col = waHistoricoCollection(ids.maria);
    const velho = (i: number): WaTurnoRecord => ({
      id: `velho-${i}`, userId: ids.maria, clientId: ids.zapi, chip: 'x', at: new Date(Date.now() - (600 - i) * 60_000).toISOString(),
      expiraEm: new Date(Date.now() + DIA).toISOString(), enc: vault.encrypt(JSON.stringify({ p: `velho ${i}`, r: '' })),
    });
    await store.mutate<WaTurnoRecord, true>(col, () => ({ rows: Array.from({ length: 499 }, (_, i) => velho(i)), result: true }));
    for (let i = 0; i < 3; i++) await turno('maria', `novo ${i}`);
    const rows = await linhas(ids.maria);
    expect(rows).toHaveLength(WA_HISTORICO_MAX_TURNOS);
    expect(WA_HISTORICO_MAX_TURNOS).toBe(500);
    expect(rows.map((x) => x.id)).not.toEqual(expect.arrayContaining(['velho-0', 'velho-1', 'velho-2']));
    expect(rows.map((x) => x.id)).toEqual(expect.arrayContaining(['velho-3', 'velho-498']));
  });

  it('validade: a da memória da empresa (Social 30 dias); sem ela, 90 dias', async () => {
    const tokenZ = await entrar('bia', ids.zapi);
    await turno('bia', 'pedido da Zapi');
    await entrar('bia', ids.social, { switchCompany: true });
    await turno('bia', 'pedido da Social');
    const porEmpresa = Object.fromEntries((await linhas(ids.bia)).map((r) => [r.clientId, Date.parse(r.expiraEm) - Date.parse(r.at)]));
    expect(porEmpresa[ids.social]).toBe(30 * DIA);
    expect(porEmpresa[ids.zapi]).toBe(90 * DIA);

    jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'] });
    jest.setSystemTime(Date.now() + 31 * DIA);
    const tokenS = (await wa.sender(quem('bia'))) as { token: string };
    expect((await hist.buscar({ agentToken: tokenS.token, clientId: ids.social }, 'pedido')).itens).toEqual([]);
    // a própria busca já tira o vencido do armazenamento (sem esperar nova gravação)
    expect((await linhas(ids.bia)).map((r) => abrir(r).p)).toEqual(['pedido da Zapi']);
    // a próxima gravação tira o vencido do armazenamento; o da Zapi (90 dias) fica
    await turno('bia', 'pedido novo da Social');
    const vivos = await linhas(ids.bia);
    expect(vivos.map((r) => abrir(r).p).sort()).toEqual(['pedido da Zapi', 'pedido novo da Social']);
    expect(tokenZ).toBeTruthy();
  });

  it('busca por relevância: termos sem acento, pergunta pesa mais, recência desempata; até 5 resultados', async () => {
    const token = await entrar('maria', ids.zapi);
    const ident = { agentToken: token, clientId: ids.zapi };
    jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'] });
    const t0 = Date.now();
    const em = async (min: number, p: string, r = 'ok') => { jest.setSystemTime(t0 + min * 60_000); await turno('maria', p, r); };
    await em(1, 'Relatório de faturamento por TOP de novembro', 'Faturamento de novembro: R$ 10');
    await em(2, 'Estoque do produto 10', 'Saldo 5');
    await em(3, 'Quem são os maiores clientes?', 'Ranking de faturamento por parceiro');
    await em(4, 'Relatório de faturamento por vendedor', 'Por vendedor: ...');
    jest.setSystemTime(t0 + 5 * 60_000);

    const r1 = (await hist.buscar(ident, 'aquele relatorio de faturamento de novembro')).itens.map((x) => x.pergunta);
    expect(r1[0]).toBe('Relatório de faturamento por TOP de novembro');
    expect(r1).not.toContain('Estoque do produto 10');
    // mesma pontuação: o mais novo primeiro
    const r2 = (await hist.buscar(ident, 'relatório')).itens.map((x) => x.pergunta);
    expect(r2).toEqual(['Relatório de faturamento por vendedor', 'Relatório de faturamento por TOP de novembro']);
    // termo só na resposta também acha, abaixo dos que têm na pergunta
    const r3 = (await hist.buscar(ident, 'faturamento')).itens.map((x) => x.pergunta);
    expect(r3[r3.length - 1]).toBe('Quem são os maiores clientes?');
    // nada a ver: vazio; sem termos úteis ("o que conversamos ontem"): os mais recentes
    expect((await hist.buscar(ident, 'folha de pagamento')).itens).toEqual([]);
    expect((await hist.buscar(ident, 'o que conversamos ontem?')).itens[0].pergunta).toBe('Relatório de faturamento por vendedor');
    for (let i = 0; i < 8; i++) await em(10 + i, `faturamento extra ${i}`);
    expect((await hist.buscar(ident, 'faturamento')).itens).toHaveLength(5);
    expect(termosDaBusca('Aquele RELATÓRIO de ontem')).toEqual(['relatorio']);
  });

  it('isolamento: nunca devolve turnos de outra pessoa nem de outra empresa', async () => {
    const tokMaria = await entrar('maria', ids.zapi);
    const tokBiaZ = await entrar('bia', ids.zapi);
    await turno('maria', 'faturamento da Maria');
    await turno('bia', 'faturamento da Bia na Zapi');
    const tokBiaS = await entrar('bia', ids.social, { switchCompany: true });
    await turno('bia', 'faturamento da Bia na Social');

    const p = async (agentToken: string, clientId: string) => (await hist.buscar({ agentToken, clientId }, 'faturamento')).itens.map((x) => x.pergunta);
    expect(await p(tokMaria, ids.zapi)).toEqual(['faturamento da Maria']);
    expect(await p(tokBiaS, ids.social)).toEqual(['faturamento da Bia na Social']);
    // o token da sessão só alcança a empresa dele; sem concessão, recusado
    await expect(hist.buscar({ agentToken: tokMaria, clientId: ids.social }, 'faturamento')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(hist.buscar({ agentToken: tokBiaS, clientId: ids.zapi }, 'faturamento')).rejects.toBeInstanceOf(ForbiddenException);
    expect(tokBiaZ).toBeTruthy();
    // cada pessoa numa coleção própria
    expect(waHistoricoCollection(ids.maria)).not.toBe(waHistoricoCollection(ids.bia));
    expect(waHistoricoCollection(ids.maria)).not.toContain(ids.maria);
    expect((await linhas(ids.maria)).every((r) => r.userId === ids.maria)).toBe(true);
  });

  it('só o token do WhatsApp busca: token comum de agente e OAuth são recusados', async () => {
    await entrar('maria', ids.zapi);
    await turno('maria', 'faturamento');
    const comum = await tokens.create({ userId: ids.maria, name: 'agente', clientIds: [ids.zapi], maxAccess: 'read', expiresInDays: 30 });
    await expect(hist.buscar({ agentToken: comum.plaintext, clientId: ids.zapi }, 'faturamento')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(hist.buscar({ oauthToken: 'smcpoauth_qualquer-coisa', clientId: ids.zapi }, 'faturamento')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('empresa sem a memória ligada: não grava e a busca diz que está desligado', async () => {
    const token = await entrar('maria', ids.semMemoria);
    expect(await turno('maria', 'faturamento')).toEqual({ gravado: false });
    expect(await linhas(ids.maria)).toEqual([]);
    expect(await hist.buscar({ agentToken: token, clientId: ids.semMemoria }, 'faturamento')).toEqual({ ativa: false, itens: [] });
    // sem sessão válida (quem nunca entrou): também não grava
    expect(await turno('bia', 'faturamento')).toEqual({ gravado: false });
    // admin desliga a memória: para de gravar na hora
    await entrar('maria', ids.zapi, { switchCompany: true });
    expect(await turno('maria', 'faturamento')).toEqual({ gravado: true });
    await clients.update(ids.zapi, { features: { whatsapp: { enabled: true, memoria: false } } } as any);
    expect(await turno('maria', 'faturamento')).toEqual({ gravado: false });
  });

  it('/esquecer apaga o histórico da pessoa na empresa; a de outra pessoa e a de outra empresa ficam', async () => {
    await entrar('maria', ids.zapi);
    await turno('maria', 'da Maria');
    await entrar('bia', ids.zapi);
    await turno('bia', 'da Bia na Zapi');
    await entrar('bia', ids.social, { switchCompany: true });
    await turno('bia', 'da Bia na Social');
    const ctrl = new WaMemoryInternalController(mem, hist);
    expect(await ctrl.esquecer(quem('bia'))).toMatchObject({ conversas: 1 });
    expect((await linhas(ids.bia)).map((r) => abrir(r).p)).toEqual(['da Bia na Zapi']);
    expect(await linhas(ids.maria)).toHaveLength(1);
  });

  it('usuário excluído: o histórico dele sai de todas as empresas', async () => {
    await entrar('bia', ids.zapi);
    await turno('bia', 'na Zapi');
    await entrar('bia', ids.social, { switchCompany: true });
    await turno('bia', 'na Social');
    await entrar('maria', ids.zapi);
    await turno('maria', 'da Maria');
    expect(await hist.apagarUsuario(ids.bia)).toBe(2);
    expect(await linhas(ids.bia)).toEqual([]);
    expect(await linhas(ids.maria)).toHaveLength(1);
  });

  it('auditoria sem conteúdo: gravar, buscar e apagar com a contagem', async () => {
    const token = await entrar('maria', ids.zapi);
    await turno('maria', 'Texto secreto alfa', 'Resposta secreta beta');
    await turno('maria', 'Texto secreto gama');
    await hist.buscar({ agentToken: token, clientId: ids.zapi }, 'secreto alfa');
    await new WaMemoryInternalController(mem, hist).esquecer(quem('maria'));
    const log = await audit.recent(50);
    const gravar = log.filter((e) => e.action === 'wa.historico.gravar');
    expect(gravar).toHaveLength(1); // no máximo uma por hora por pessoa e empresa
    expect(gravar[0]).toMatchObject({ actorUserId: ids.maria, clientId: ids.zapi, result: 'ok', detail: 'itens=1' });
    expect(log.find((e) => e.action === 'wa.historico.buscar')).toMatchObject({ actorUserId: ids.maria, clientId: ids.zapi, detail: 'itens=2' });
    expect(log.find((e) => e.action === 'wa.historico.apagar')).toMatchObject({ actorUserId: ids.maria, clientId: ids.zapi, detail: 'itens=2' });
    expect(JSON.stringify(log)).not.toMatch(/secret|alfa|beta|gama/);
  });

  it('as rotas não aceitam usuário, empresa nem escopo vindos do corpo', async () => {
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    const meta = (t: unknown): ArgumentMetadata => ({ type: 'body', metatype: t as never });
    const turnoOk = { ...quem('maria'), pergunta: 'x', resposta: 'y' };
    await expect(pipe.transform(turnoOk, meta(WaHistoricoTurnoDto))).resolves.toBeTruthy();
    const buscaOk = { agentToken: 'smcp_xxxxxxxxxxxx', clientId: ids.zapi, q: 'faturamento' };
    await expect(pipe.transform(buscaOk, meta(WaHistoricoBuscarDto))).resolves.toBeTruthy();
    for (const extra of [{ userId: ids.bia }, { clientId: ids.social }, { chip: 'x' }]) {
      await expect(pipe.transform({ ...turnoOk, ...extra }, meta(WaHistoricoTurnoDto))).rejects.toBeInstanceOf(BadRequestException);
    }
    for (const extra of [{ userId: ids.bia }, { instance: inst }, { phone: ph.bia }]) {
      await expect(pipe.transform({ ...buscaOk, ...extra }, meta(WaHistoricoBuscarDto))).rejects.toBeInstanceOf(BadRequestException);
    }
  });
});
