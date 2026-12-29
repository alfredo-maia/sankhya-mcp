import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import 'reflect-metadata';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import { VpnService } from '../vpn/vpn.service';
import { AuditService } from '../audit/audit.service';
import { ROLES_KEY } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ClientsService } from './clients.service';
import { ClientsController } from './clients.controller';
import { CreateClientDto, UpdateClientDto } from './dto';
import {
  GLOSSARIO_MAX_DEFINICAO,
  GLOSSARIO_MAX_TERMO,
  GLOSSARIO_MAX_TERMOS,
  GLOSSARIO_MAX_TOTAL,
  normalizeGlossario,
} from './glossario';

/**
 * Glossário da empresa: definições de negócio que valem para todos os usuários da empresa
 * (ex.: "vendas" = TOPs 55, 97...). Os testes tentam quebrar: passar dos limites, esconder
 * senha/token/e-mail/CPF/CNPJ/telefone numa definição, gravar sem ser admin, vazar o conteúdo
 * na auditoria, e recusar à toa as faixas de TOP ("8000-8003") que a Zapi usa.
 */
const ZAPI = [
  { termo: 'vendas', definicao: 'TOPs 55,97,123,153,154,160,175,205,225,253,299,445,555' },
  { termo: 'devoluções', definicao: 'TOPs 6,126,127,128,131,176,206,447' },
  { termo: 'faturamento líquido', definicao: 'vendas − devoluções' },
  { termo: 'empresas nas análises', definicao: 'excluir a empresa 3 nas análises' },
  { termo: 'VIDYA', definicao: 'TOPs 8000-8003 e 9000-9003' },
  { termo: 'PJs', definicao: "parceiros com TIPPESSOA='J'" },
];

const erroDe = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(BadRequestException);
    return (e as BadRequestException).message;
  }
  throw new Error('esperava recusa');
};

describe('glossário da empresa: limpeza, limites e saneamento', () => {
  it('aceita as definições da Zapi como vieram (faixas de TOP não são telefone)', () => {
    expect(normalizeGlossario(ZAPI)).toEqual(ZAPI);
    // palavra comum de negócio não é segredo
    const cred = [{ termo: 'Credenciados', definicao: 'parceiros credenciados no programa de revenda' }];
    expect(normalizeGlossario(cred)).toEqual(cred);
  });

  it('limpa: trim, espaços repetidos, linhas em branco e caracteres de controle', () => {
    const out = normalizeGlossario([
      { termo: '  vendas \n  brutas ', definicao: '\n\n  TOPs 55   e 97 \r\n\r\n\r\n\n  sem a empresa 3\t\t \u0007\n\n' },
    ]);
    expect(out).toEqual([{ termo: 'vendas brutas', definicao: 'TOPs 55 e 97\nsem a empresa 3' }]);
  });

  it('lista vazia ou só itens em branco = sem glossário (null); null/ausente idem', () => {
    expect(normalizeGlossario([])).toBeNull();
    expect(normalizeGlossario([{ termo: '  ', definicao: '\n' }])).toBeNull();
    expect(normalizeGlossario(null)).toBeNull();
    expect(normalizeGlossario(undefined)).toBeNull();
  });

  it('recusa termo sem definição (e o contrário) e termo repetido (sem diferenciar acento/caixa)', () => {
    expect(erroDe(() => normalizeGlossario([{ termo: 'vendas', definicao: ' ' }]))).toMatch(/termo e a definição/);
    expect(erroDe(() => normalizeGlossario([{ termo: '', definicao: 'TOP 55' }]))).toMatch(/termo e a definição/);
    expect(erroDe(() => normalizeGlossario([
      { termo: 'Devoluções', definicao: 'a' },
      { termo: 'devolucoes', definicao: 'b' },
    ]))).toMatch(/repetido/);
  });

  it('limites: 40 termos, termo 60, definição 500, total 6000 (contado depois da limpeza)', () => {
    const item = (i: number, d = 'x') => ({ termo: `t${i}`, definicao: d });
    expect(normalizeGlossario(Array.from({ length: GLOSSARIO_MAX_TERMOS }, (_, i) => item(i)))).toHaveLength(40);
    expect(erroDe(() => normalizeGlossario(Array.from({ length: 41 }, (_, i) => item(i))))).toMatch(/40 termos/);
    expect(erroDe(() => normalizeGlossario([{ termo: 'a'.repeat(GLOSSARIO_MAX_TERMO + 1), definicao: 'x' }]))).toMatch(/60 caracteres/);
    expect(erroDe(() => normalizeGlossario([{ termo: 'a', definicao: 'b'.repeat(GLOSSARIO_MAX_DEFINICAO + 1) }]))).toMatch(/500 caracteres/);
    // espaços a mais não contam (a limpeza vem antes do limite)
    expect(normalizeGlossario([{ termo: 'a', definicao: `${'b'.repeat(500)}      ` }])![0].definicao).toHaveLength(500);
    const grande = Array.from({ length: 13 }, (_, i) => item(i, 'y'.repeat(480)));
    expect(grande.reduce((n, x) => n + x.termo.length + x.definicao.length, 0)).toBeGreaterThan(GLOSSARIO_MAX_TOTAL);
    expect(erroDe(() => normalizeGlossario(grande))).toMatch(/6000 caracteres/);
  });

  it.each([
    ['senha', 'a senha do SUP é 1234'],
    ['token', 'use o token smcp_abcdefghijkl'],
    ['token sem a palavra', 'chave sk-abcdefghijklmnop'],
    ['bearer', 'Bearer eyJhbGciOiJIUzI1NiJ9'],
    ['e-mail', 'mandar para financeiro@zapi.com.br'],
    ['CPF', 'cliente 123.456.789-09'],
    ['CPF sem pontos', 'cliente 12345678909'],
    ['CNPJ', 'matriz 12.345.678/0001-95'],
    ['CNPJ sem pontos', 'matriz 12345678000195'],
    ['telefone com DDD', 'ligar (62) 3212-3456'],
    ['celular', 'zap 62 99123-4567'],
    ['celular sem DDD', 'zap 99123-4567'],
    ['telefone com DDI', 'ligar +55 62 99123-4567'],
  ])('recusa (não mascara) %s, com mensagem clara e sem repetir o dado', (_nome, definicao) => {
    const msg = erroDe(() => normalizeGlossario([{ termo: 'contato', definicao }]));
    expect(msg).toMatch(/senha, token, e-mail, CPF, CNPJ ou telefone/);
    expect(msg).toMatch(/"contato"/);
    expect(msg).not.toContain(definicao);
  });

  it('dado sensível no próprio termo: recusa sem repetir o termo', () => {
    const msg = erroDe(() => normalizeGlossario([{ termo: 'joao@zapi.com.br', definicao: 'gerente' }]));
    expect(msg).toMatch(/item 1/);
    expect(msg).not.toContain('joao@');
  });
});

describe('glossário da empresa: DTO', () => {
  const erros = async (glossario: unknown) =>
    (await validate(plainToInstance(UpdateClientDto, { glossario }))).map((e) => e.property);

  it('aceita lista de {termo, definicao}, null (limpa) e ausente', async () => {
    expect(await erros(ZAPI)).toEqual([]);
    expect(await erros(null)).toEqual([]);
    expect((await validate(plainToInstance(UpdateClientDto, {}))).length).toBe(0);
    expect((await validate(plainToInstance(CreateClientDto, {
      name: 'x', environment: 'p', baseUrl: 'https://a.b', apiType: 'legacy', erpUser: 'u', erpPassword: 'p', glossario: ZAPI,
    }))).length).toBe(0);
  });

  it('recusa: mais de 40, texto bruto muito longo, formato errado (os limites exatos valem depois da limpeza)', async () => {
    expect(await erros(Array.from({ length: 41 }, (_, i) => ({ termo: `t${i}`, definicao: 'x' })))).toEqual(['glossario']);
    expect(await erros([{ termo: 'a'.repeat(121), definicao: 'x' }])).toEqual(['glossario']);
    expect(await erros([{ termo: 'a', definicao: 'b'.repeat(1001) }])).toEqual(['glossario']);
    // espaços e linhas em branco a mais passam no DTO; o limite de 500 é contado no texto limpo
    expect(await erros([{ termo: 'a', definicao: `${'b'.repeat(500)}\n\n\n   ` }])).toEqual([]);
    expect(await erros('vendas = TOP 55')).toEqual(['glossario']);
    expect(await erros([{ termo: 1, definicao: 'x' }])).toEqual(['glossario']);
  });
});

describe('glossário da empresa: cadastro, permissão e auditoria', () => {
  let dir: string;
  let store: StoreService;
  let audit: AuditService;
  let clients: ClientsService;
  let id: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-glossario-'));
    process.env.PORTAL_DATA_DIR = dir;
    process.env.PORTAL_MASTER_KEY = VaultService.generateMasterKey();
    store = new StoreService();
    await store.onModuleInit();
    audit = new AuditService(store);
    clients = new ClientsService(store, new VaultService(), new VpnService(store, new VaultService()), audit);
    id = (await clients.create({ name: 'Zapi', environment: 'producao', baseUrl: 'https://erp.zapi/mge', apiType: 'legacy', erpUser: 'u', erpPassword: 'p' } as any)).id;
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
    delete process.env.PORTAL_MASTER_KEY;
  });

  it('só admin e gerente editam: o guarda de papéis barra o operador na alteração e no cadastro da empresa', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ClientsController)).toEqual(['admin', 'gerente']); // o gerente, só no alcance dele: gerente-clientes.spec.ts
    const guard = new RolesGuard(new Reflector());
    const ctx = (role: string, handler: unknown) => ({
      getHandler: () => handler,
      getClass: () => ClientsController,
      switchToHttp: () => ({ getRequest: () => ({ user: { sub: 'u1', role } }) }),
    }) as any;
    for (const h of [ClientsController.prototype.update, ClientsController.prototype.create]) {
      expect(() => guard.canActivate(ctx('operador', h))).toThrow(ForbiddenException);
      expect(guard.canActivate(ctx('admin', h))).toBe(true);
    }
  });

  it('grava limpo, devolve na empresa; ausente mantém; null e [] limpam', async () => {
    const c = await clients.update(id, { glossario: [{ termo: ' vendas ', definicao: 'TOPs 55 e 97 ' }] } as any, 'admin-1');
    expect(c.glossario).toEqual([{ termo: 'vendas', definicao: 'TOPs 55 e 97' }]);
    expect((await clients.update(id, { name: 'Zapi Distribuidora' } as any, 'admin-1')).glossario).toEqual([
      { termo: 'vendas', definicao: 'TOPs 55 e 97' },
    ]);
    expect((await clients.update(id, { glossario: [] } as any, 'admin-1')).glossario).toBeNull();
    await clients.update(id, { glossario: ZAPI } as any, 'admin-1');
    expect((await clients.update(id, { glossario: null } as any, 'admin-1')).glossario).toBeNull();
  });

  it('recusa a gravação com dado sensível: nada muda no cadastro nem no disco', async () => {
    await clients.update(id, { glossario: ZAPI } as any, 'admin-1');
    await expect(clients.update(id, { glossario: [{ termo: 'contato', definicao: 'financeiro@zapi.com.br' }] } as any, 'admin-1'))
      .rejects.toBeInstanceOf(BadRequestException);
    expect((await clients.findRecord(id))!.glossario).toEqual(ZAPI);
    expect(readFileSync(join(dir, 'clients.json'), 'utf8')).not.toContain('financeiro@');
  });

  it('auditoria da alteração: quem, empresa e quantos termos; nunca o conteúdo; sem auditoria quando não muda', async () => {
    await clients.update(id, { glossario: ZAPI } as any, 'admin-1');
    await clients.update(id, { glossario: ZAPI } as any, 'admin-1'); // igual: não audita de novo
    await clients.update(id, { name: 'Zapi 2' } as any, 'admin-1'); // sem glossário: não audita
    await clients.update(id, { glossario: null } as any, 'admin-2');
    const rows = (await audit.recent(50)).filter((r) => r.action === 'cliente.glossario');
    expect(rows.map((r) => [r.actorUserId, r.clientId, r.result, r.detail])).toEqual([
      ['admin-2', id, 'ok', 'termos=0 antes=6'],
      ['admin-1', id, 'ok', 'termos=6 antes=0'],
    ]);
    const tudo = readFileSync(join(dir, 'audit.json'), 'utf8');
    for (const x of ZAPI) {
      expect(tudo).not.toContain(x.termo);
      expect(tudo).not.toContain(x.definicao);
    }
  });

  it('cadastro novo com glossário também é auditado (sem conteúdo)', async () => {
    const c = await clients.create({ name: 'Nova', environment: 'producao', baseUrl: 'https://erp.nova/mge', apiType: 'legacy',
      erpUser: 'u', erpPassword: 'p', glossario: ZAPI.slice(0, 2) } as any, 'admin-1');
    expect(c.glossario).toEqual(ZAPI.slice(0, 2));
    const [row] = (await audit.recent(50)).filter((r) => r.action === 'cliente.glossario');
    expect(row).toMatchObject({ actorUserId: 'admin-1', clientId: c.id, detail: 'termos=2 antes=0' });
  });
});
