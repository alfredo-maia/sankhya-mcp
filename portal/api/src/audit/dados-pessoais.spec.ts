import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { NotFoundException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import { VpnService } from '../vpn/vpn.service';
import { ClientsService } from '../clients/clients.service';
import { UsersService } from '../users/users.service';
import { GrantsService } from '../grants/grants.service';
import { ConsultasService } from '../consultas/consultas.service';
import { AuditService } from './audit.service';
import { ToolCallsService } from './tool-calls.service';
import { medidaLimpa, somarPorEmpresa } from './dados-pessoais';

describe('dados pessoais entregues à IA (#187)', () => {
  let dir: string;
  let clients: ClientsService;
  let calls: ToolCallsService;
  let svc: ConsultasService;
  let grants: GrantsService;
  let ana: string;
  let admin: string;
  let A: string;
  let B: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-lgpd-'));
    process.env.PORTAL_DATA_DIR = dir;
    process.env.PORTAL_MASTER_KEY = VaultService.generateMasterKey();
    const store = new StoreService();
    await store.onModuleInit();
    const vault = new VaultService();
    clients = new ClientsService(store, vault, new VpnService(store, new VaultService()));
    const users = new UsersService(store);
    grants = new GrantsService(store);
    calls = new ToolCallsService(store, vault);
    svc = new ConsultasService(users, grants, clients, calls, new AuditService(store));
    const mk = async (name: string) =>
      (await clients.create({ name, environment: 'producao', baseUrl: `https://${name}.exemplo/mge`, apiType: 'legacy', erpUser: 'u', erpPassword: 'p' } as any)).id;
    A = await mk('alfa');
    B = await mk('beta');
    ana = (await users.create({ username: 'ana', password: 'senha-forte-123', role: 'leitor' })).id;
    admin = (await users.create({ username: 'adm', password: 'senha-forte-123', role: 'admin' })).id;
    await grants.upsert(ana, A, 'read');
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
    delete process.env.PORTAL_MASTER_KEY;
  });
  const chamada = (userId: string, clientId: string, dadosPessoais?: unknown) =>
    calls.record({ userId, clientId, tokenId: 't', channel: 'mcp', via: 'agent-token', tool: 'mge_crud_find', outcome: 'ok', dadosPessoais });

  it('guarda só categorias conhecidas e inteiros positivos', async () => {
    expect(medidaLimpa({ comuns: { NOME: 2, EMAIL: 'ana@exemplo.com', TELEFONE: -1, SALARIO: 1.5, INVENTADA: 3 }, sensiveis: { SAUDE: 1, texto: 'F32' }, valor: 'ANA' }))
      .toEqual({ comuns: { NOME: 2 }, sensiveis: { SAUDE: 1 } });
    for (const v of [undefined, null, 'x', 3]) expect(medidaLimpa(v)).toBeUndefined();
    expect('dadosPessoais' in (await chamada(ana, A))).toBe(false);
  });

  it('opção: desligada por padrão; a tela que não envia o campo não a apaga', async () => {
    const modo = async () => (await clients.findRecord(A))!.features?.security?.dadosPessoais;
    const salvar = (security: object) => clients.update(A, { features: { security } } as any);
    expect(await modo()).toBeUndefined();
    await salvar({ dadosPessoais: 'observar' });
    expect(await modo()).toBe('observar');
    await salvar({ oauthOnly: true });
    expect(await modo()).toBe('observar');
    await salvar({ dadosPessoais: 'desligada' });
    expect(await modo()).toBeUndefined();
  });

  it('proteção: desligada por padrão; ausente mantém, false desliga e uma opção não mexe na outra', async () => {
    const sec = async () => (await clients.findRecord(A))!.features?.security ?? {};
    const salvar = (security: object) => clients.update(A, { features: { security } } as any);
    expect(await sec()).not.toHaveProperty('mascararDados');
    await salvar({ mascararDados: true, bloquearSensiveis: true });
    await salvar({ oauthOnly: true });
    expect(await sec()).toMatchObject({ mascararDados: true, bloquearSensiveis: true, oauthOnly: true });
    // atualizar só outro recurso não desliga a proteção
    await clients.update(A, { features: { memory: { enabled: true } } } as any);
    expect(await sec()).toMatchObject({ mascararDados: true, bloquearSensiveis: true });
    await salvar({ mascararDados: false });
    expect(await sec()).not.toHaveProperty('mascararDados');
    expect(await sec()).toMatchObject({ bloquearSensiveis: true });
    await salvar({ bloquearSensiveis: false });
    expect(await sec()).not.toHaveProperty('bloquearSensiveis');
  });

  it('resumo: soma por empresa e respeita o alcance de quem pede', async () => {
    await chamada(ana, A, { comuns: { NOME: 2, CPF_CNPJ: 1 }, sensiveis: {} });
    await chamada(ana, A, { comuns: { NOME: 1 }, sensiveis: { SAUDE: 4 } });
    await chamada(ana, A, { comuns: {}, sensiveis: {} });
    await chamada(ana, A);
    await chamada(admin, B, { comuns: { EMAIL: 9 }, sensiveis: {} });
    const alfa = { clientId: A, clientName: 'alfa', chamadasMedidas: 3, comDadoPessoal: 2, comDadoSensivel: 1, chamadasParciais: 0, comuns: { NOME: 3, CPF_CNPJ: 1 }, sensiveis: { SAUDE: 4 } };
    expect(await svc.dadosPessoais(ana, {})).toEqual({ empresas: [alfa], chamadasLidas: 4, haMais: false });
    await expect(svc.dadosPessoais(ana, { empresa: B })).rejects.toBeInstanceOf(NotFoundException);
    // acesso retirado: nem os números das próprias chamadas antigas aparecem
    const acesso = await grants.upsert(ana, B, 'read');
    await chamada(ana, B, { comuns: { NOME: 5 }, sensiveis: {} });
    expect((await svc.dadosPessoais(ana, {})).empresas).toHaveLength(2);
    await grants.remove(acesso.id);
    expect((await svc.dadosPessoais(ana, {})).empresas).toEqual([alfa]);
    expect((await svc.dadosPessoais(admin, {})).empresas.map((e) => e.clientName).sort()).toEqual(['alfa', 'beta']);
  });

  it('AC-03: resultado contado só em parte aparece no resumo', () => {
    const m = medidaLimpa({ comuns: {}, sensiveis: {}, parcial: true });
    const [r] = somarPorEmpresa([{ clientId: 'a', dadosPessoais: m }, { clientId: 'a', dadosPessoais: medidaLimpa({ comuns: { NOME: 1 } }) }]);
    expect(r).toMatchObject({ chamadasMedidas: 2, chamadasParciais: 1, comDadoSensivel: 0 });
  });
});
