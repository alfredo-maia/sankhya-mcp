import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { BadRequestException, ForbiddenException, NotFoundException, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { UsersService } from '../users/users.service';
import { GrantsService } from '../grants/grants.service';
import { TokensService } from '../tokens/tokens.service';
import { OauthService } from '../oauth/oauth.service';
import { ClientsService } from '../clients/clients.service';
import { AuditService } from '../audit/audit.service';
import { Role } from '../users/user.types';
import { ReceitasService } from './receitas.service';
import { ReceitaIdDto, ReceitaIdentDto, ReceitaSalvarDto } from './dto';
import { RECEITA_TOOLS, RECEITAS_MAX_EMPRESA, RECEITAS_MAX_PESSOAIS, normalizeReceita } from './receitas';

/**
 * Relatórios salvos ("receitas"): procedimento de consulta reutilizável (passos = tools de
 * leitura do MCP com args), por empresa e por dono. Tenta quebrar: tool de gravação na receita,
 * segredo e dado pessoal no texto, receita de outra empresa ou de outra pessoa aparecendo,
 * usuário comum publicando para a empresa toda, conteúdo da receita indo para a auditoria.
 */

class FakeClients {
  records = new Map<string, { id: string; active: boolean; features?: Record<string, any> }>();
  set(id: string, rec: { active?: boolean; features?: Record<string, any> } = {}) {
    this.records.set(id, { id, active: rec.active ?? true, features: rec.features });
  }
  async findRecord(id: string) {
    return this.records.get(id);
  }
}

const FATURAMENTO = {
  nome: 'Faturamento por TOP x ano anterior',
  descricao: 'Quando pedirem faturamento do mês comparado com o mesmo mês do ano anterior.',
  passos: [
    {
      tool: 'mge_crud_resumir',
      args: { entity: 'CabecalhoNota', criteria: "CODTIPOPER IN (55, 97, 123) AND CODEMP <> 3 AND DTNEG BETWEEN '{{inicio}}' AND '{{fim}}'", somar: ['VLRNOTA'] },
    },
    { tool: 'mge_crud_resumir', args: { entity: 'CabecalhoNota', criteria: "DTNEG BETWEEN '{{inicio_ano_anterior}}' AND '{{fim_ano_anterior}}'" } },
  ],
  observacoes: 'Excluir a empresa 3; TOPs 8000-8003 são transferência e não entram.',
};

describe('ReceitasService', () => {
  let dir: string;
  let store: StoreService;
  let users: UsersService;
  let grants: GrantsService;
  let tokens: TokensService;
  let oauth: OauthService;
  let clients: FakeClients;
  let audit: AuditService;
  let svc: ReceitasService;
  let empA: string;
  let empB: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-receitas-'));
    process.env.PORTAL_DATA_DIR = dir;
    store = new StoreService();
    await store.onModuleInit();
    users = new UsersService(store);
    grants = new GrantsService(store);
    tokens = new TokensService(store);
    oauth = new OauthService(store, grants);
    clients = new FakeClients();
    audit = new AuditService(store);
    svc = new ReceitasService(store, tokens, oauth, grants, users, clients as unknown as ClientsService, audit);
    empA = randomUUID();
    empB = randomUUID();
    clients.set(empA);
    clients.set(empB);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
  });

  async function pessoa(role: Role = 'operador', empresas: string[] = [empA]) {
    const u = await users.create({ username: `u-${randomUUID().slice(0, 8)}`, password: 'senha-forte1', role });
    for (const c of empresas) await grants.upsert(u.id, c, 'read');
    const tok = (await tokens.create({ userId: u.id, name: 't', clientIds: null })).plaintext;
    return { user: u, ag: (clientId: string) => ({ agentToken: tok, clientId }) };
  }

  it('salva, lista e lê a receita pessoal (sem args na lista)', async () => {
    const p = await pessoa();
    const r = await svc.salvar(p.ag(empA), FATURAMENTO);
    expect(r.criada).toBe(true);
    const lista = await svc.listar(p.ag(empA));
    expect(lista.itens).toHaveLength(1);
    expect(lista.itens[0]).toMatchObject({ id: r.id, nome: FATURAMENTO.nome, descricao: FATURAMENTO.descricao, escopo: 'pessoal', usos: 0, minha: true });
    expect(JSON.stringify(lista)).not.toContain('CODTIPOPER');
    const lida = await svc.ler(p.ag(empA), r.id);
    expect(lida.passos).toEqual(FATURAMENTO.passos);
    expect(lida.observacoes).toBe(FATURAMENTO.observacoes);
    expect(lida.criadaEm).toBeTruthy();
    expect(lida.atualizadaEm).toBeTruthy();
    // atualizar por id: mesma receita, texto novo
    const up = await svc.salvar(p.ag(empA), { ...FATURAMENTO, id: r.id, observacoes: 'Excluir também a empresa 7.' });
    expect(up).toEqual({ id: r.id, criada: false });
    expect((await svc.ler(p.ag(empA), r.id)).observacoes).toBe('Excluir também a empresa 7.');
    expect((await svc.listar(p.ag(empA))).itens).toHaveLength(1);
  });

  it('só aceita tools de leitura da lista branca', async () => {
    const p = await pessoa();
    for (const tool of ['mge_crud_save', 'mge_crud_remove', 'mge_generic_raw_service', 'mge_modulo_ativar', 'mge_modulo_deploy', 'mge_action_button', 'mge_faturar_nota', 'sankhya_receita_salvar', 'qualquer_coisa']) {
      await expect(svc.salvar(p.ag(empA), { ...FATURAMENTO, passos: [{ tool, args: {} }] })).rejects.toThrow(BadRequestException);
    }
    expect(RECEITA_TOOLS).toEqual(expect.arrayContaining(['mge_crud_resumir', 'mge_dbexplorer_query', 'mge_crud_find']));
    for (const t of RECEITA_TOOLS) expect(t).not.toMatch(/save|remove|ativ|deploy|faturar|action|raw/);
    // passos: de 1 a 8, args objeto de até 8 KB
    await expect(svc.salvar(p.ag(empA), { ...FATURAMENTO, passos: [] })).rejects.toThrow(/passo/);
    const nove = Array.from({ length: 9 }, () => ({ tool: 'mge_crud_find', args: {} }));
    await expect(svc.salvar(p.ag(empA), { ...FATURAMENTO, passos: nove })).rejects.toThrow(/8 passos/);
    await expect(svc.salvar(p.ag(empA), { ...FATURAMENTO, passos: [{ tool: 'mge_crud_find', args: { x: 'a'.repeat(8200) } }] })).rejects.toThrow(/8 KB/);
    await expect(svc.salvar(p.ag(empA), { ...FATURAMENTO, passos: [{ tool: 'mge_crud_find', args: ['x'] as any }] })).rejects.toThrow(BadRequestException);
    expect((await svc.listar(p.ag(empA))).itens).toHaveLength(0);
  });

  it('recusa segredo e dado pessoal no texto, sem repetir o dado na mensagem', async () => {
    const p = await pessoa();
    const casos: [string, string][] = [
      ['observacoes', 'a senha do sup é 1234'],
      ['descricao', 'mandar para fulano@empresa.com.br'],
      ['nome', 'Vendas do 123.456.789-09'],
      ['observacoes', 'CNPJ 12.345.678/0001-90'],
      ['descricao', 'ligar (62) 3212-3456'],
    ];
    for (const [campo, valor] of casos) {
      const e = await svc.salvar(p.ag(empA), { ...FATURAMENTO, [campo]: valor }).catch((x) => x);
      expect(e).toBeInstanceOf(BadRequestException);
      expect(String(e.message)).not.toContain(valor);
    }
    // token no meio dos args também não
    await expect(
      svc.salvar(p.ag(empA), { ...FATURAMENTO, passos: [{ tool: 'mge_crud_find', args: { criteria: 'smcp_abcdefgh12345678' } }] }),
    ).rejects.toThrow(BadRequestException);
    // faixas de TOP e códigos passam
    await expect(svc.salvar(p.ag(empA), { ...FATURAMENTO, observacoes: 'TOPs 8000-8003 ficam fora; empresa 3 também.' })).resolves.toMatchObject({ criada: true });
    // nome e descrição obrigatórios e com limite
    await expect(svc.salvar(p.ag(empA), { ...FATURAMENTO, nome: ' ' })).rejects.toThrow(/nome/);
    await expect(svc.salvar(p.ag(empA), { ...FATURAMENTO, nome: 'x'.repeat(81) })).rejects.toThrow(/80/);
    await expect(svc.salvar(p.ag(empA), { ...FATURAMENTO, descricao: 'x'.repeat(501) })).rejects.toThrow(/500/);
    await expect(svc.salvar(p.ag(empA), { ...FATURAMENTO, observacoes: 'x'.repeat(1001) })).rejects.toThrow(/1000/);
  });

  it('limites: 50 pessoais por pessoa e 100 da empresa por cliente', async () => {
    expect(RECEITAS_MAX_PESSOAIS).toBe(50);
    expect(RECEITAS_MAX_EMPRESA).toBe(100);
    const p = await pessoa('operador', [empA, empB]);
    for (let i = 0; i < 50; i++) await svc.salvar(p.ag(empA), { ...FATURAMENTO, nome: `R ${i}` });
    await expect(svc.salvar(p.ag(empA), { ...FATURAMENTO, nome: 'R 50' })).rejects.toThrow(/50/);
    // atualizar uma existente continua valendo
    const um = (await svc.listar(p.ag(empA))).itens[0];
    await expect(svc.salvar(p.ag(empA), { ...FATURAMENTO, id: um.id, nome: um.nome, observacoes: 'ok' })).resolves.toMatchObject({ criada: false });
    const adm = await pessoa('admin', []);
    for (let i = 0; i < 100; i++) await svc.salvar(adm.ag(empA), { ...FATURAMENTO, nome: `E ${i}`, escopo: 'empresa' });
    await expect(svc.salvar(adm.ag(empA), { ...FATURAMENTO, nome: 'E 100', escopo: 'empresa' })).rejects.toThrow(/100/);
    // na outra empresa, a conta é outra
    await expect(svc.salvar(adm.ag(empB), { ...FATURAMENTO, nome: 'E 0', escopo: 'empresa' })).resolves.toMatchObject({ criada: true });
  });

  it('nome repetido aponta a receita existente em vez de duplicar', async () => {
    const p = await pessoa();
    const r = await svc.salvar(p.ag(empA), FATURAMENTO);
    const e = await svc.salvar(p.ag(empA), { ...FATURAMENTO, nome: FATURAMENTO.nome.toUpperCase() }).catch((x) => x);
    expect(e).toBeInstanceOf(BadRequestException);
    expect(e.message).toContain(r.id);
  });

  it('isolamento entre empresas: a receita de uma nunca aparece na outra', async () => {
    const p = await pessoa('operador', [empA, empB]);
    const adm = await pessoa('admin', []);
    const pess = await svc.salvar(p.ag(empA), FATURAMENTO);
    const emp = await svc.salvar(adm.ag(empA), { ...FATURAMENTO, nome: 'Da empresa A', escopo: 'empresa' });
    expect((await svc.listar(p.ag(empB))).itens).toHaveLength(0);
    expect((await svc.listar(adm.ag(empB))).itens).toHaveLength(0);
    for (const id of [pess.id, emp.id]) {
      await expect(svc.ler(p.ag(empB), id)).rejects.toThrow(NotFoundException);
      await expect(svc.ler(adm.ag(empB), id)).rejects.toThrow(NotFoundException);
      await expect(svc.apagar(adm.ag(empB), id)).rejects.toThrow(NotFoundException);
      await expect(svc.usar(p.ag(empB), id)).rejects.toThrow(NotFoundException);
      await expect(svc.salvar(adm.ag(empB), { ...FATURAMENTO, id, escopo: 'empresa' })).rejects.toThrow(NotFoundException);
    }
    // sem concessão na empresa, nem lista
    const fora = await pessoa('operador', [empB]);
    await expect(svc.listar(fora.ag(empA))).rejects.toThrow(ForbiddenException);
    // token restrito a uma empresa não alcança outra
    const u = await users.create({ username: `r-${randomUUID().slice(0, 8)}`, password: 'senha-forte1', role: 'operador' });
    await grants.upsert(u.id, empA, 'read');
    await grants.upsert(u.id, empB, 'read');
    const tokB = (await tokens.create({ userId: u.id, name: 't', clientIds: [empB] })).plaintext;
    await expect(svc.listar({ agentToken: tokB, clientId: empA })).rejects.toThrow(ForbiddenException);
    // empresa inativa
    clients.set(empA, { active: false });
    await expect(svc.listar(p.ag(empA))).rejects.toThrow(ForbiddenException);
    // token inválido
    await expect(svc.listar({ agentToken: 'smcp_inexistente-123456', clientId: empB })).rejects.toThrow(UnauthorizedException);
  });

  it('isolamento entre pessoas: a pessoal de outra pessoa nunca; a da empresa só o admin altera', async () => {
    const ana = await pessoa();
    const bia = await pessoa();
    const adm = await pessoa('admin', []);
    const daAna = await svc.salvar(ana.ag(empA), FATURAMENTO);
    const daEmpresa = await svc.salvar(adm.ag(empA), { ...FATURAMENTO, nome: 'Da empresa', escopo: 'empresa' });
    const listaBia = await svc.listar(bia.ag(empA));
    expect(listaBia.itens.map((x) => x.id)).toEqual([daEmpresa.id]);
    expect(listaBia.itens[0].minha).toBe(false);
    await expect(svc.ler(bia.ag(empA), daAna.id)).rejects.toThrow(NotFoundException);
    await expect(svc.apagar(bia.ag(empA), daAna.id)).rejects.toThrow(NotFoundException);
    await expect(svc.usar(bia.ag(empA), daAna.id)).rejects.toThrow(NotFoundException);
    await expect(svc.salvar(bia.ag(empA), { ...FATURAMENTO, id: daAna.id })).rejects.toThrow(NotFoundException);
    // nem o admin vê a pessoal de outra pessoa pelo MCP
    expect((await svc.listar(adm.ag(empA))).itens.map((x) => x.id)).toEqual([daEmpresa.id]);
    await expect(svc.ler(adm.ag(empA), daAna.id)).rejects.toThrow(NotFoundException);
    // a da empresa: Bia lê e usa, mas não altera nem apaga
    expect((await svc.ler(bia.ag(empA), daEmpresa.id)).nome).toBe('Da empresa');
    await expect(svc.usar(bia.ag(empA), daEmpresa.id)).resolves.toMatchObject({ usos: 1 });
    await expect(svc.salvar(bia.ag(empA), { ...FATURAMENTO, id: daEmpresa.id, nome: 'Da empresa', escopo: 'empresa' })).rejects.toThrow(ForbiddenException);
    await expect(svc.apagar(bia.ag(empA), daEmpresa.id)).rejects.toThrow(ForbiddenException);
    // o dono apaga a sua
    await expect(svc.apagar(ana.ag(empA), daAna.id)).resolves.toEqual({ apagada: true });
    await expect(svc.ler(ana.ag(empA), daAna.id)).rejects.toThrow(NotFoundException);
    // admin não rebaixa para pessoal a da empresa criada por outra pessoa (ela sumiria para ele)
    const daEmpresaAna = await svc.salvar(adm.ag(empA), { ...FATURAMENTO, nome: 'Promovida', escopo: 'empresa' });
    expect(daEmpresaAna.id).toBeDefined();
    const outroAdm = await pessoa('admin', []);
    await expect(svc.salvar(outroAdm.ag(empA), { ...FATURAMENTO, id: daEmpresaAna.id, nome: 'Promovida', escopo: 'pessoal' })).rejects.toThrow(/cópia/);
    // o admin apaga a da empresa
    await expect(svc.apagar(adm.ag(empA), daEmpresa.id)).resolves.toEqual({ apagada: true });
  });

  it('escopo empresa só para admin do portal (criar ou promover)', async () => {
    const op = await pessoa();
    await expect(svc.salvar(op.ag(empA), { ...FATURAMENTO, escopo: 'empresa' })).rejects.toThrow(ForbiddenException);
    const minha = await svc.salvar(op.ag(empA), FATURAMENTO);
    await expect(svc.salvar(op.ag(empA), { ...FATURAMENTO, id: minha.id, escopo: 'empresa' })).rejects.toThrow(ForbiddenException);
    expect((await svc.ler(op.ag(empA), minha.id)).escopo).toBe('pessoal');
    const adm = await pessoa('admin', []);
    await expect(svc.salvar(adm.ag(empA), { ...FATURAMENTO, nome: 'Geral', escopo: 'empresa' })).resolves.toMatchObject({ criada: true });
    const outra = await pessoa();
    expect((await svc.listar(outra.ag(empA))).itens.map((x) => x.nome)).toEqual(['Geral']);
  });

  it('registra uso e ordena a lista por usos', async () => {
    const p = await pessoa();
    const a = await svc.salvar(p.ag(empA), { ...FATURAMENTO, nome: 'A' });
    const b = await svc.salvar(p.ag(empA), { ...FATURAMENTO, nome: 'B' });
    await svc.usar(p.ag(empA), b.id);
    const u2 = await svc.usar(p.ag(empA), b.id);
    expect(u2.usos).toBe(2);
    const lista = (await svc.listar(p.ag(empA))).itens;
    expect(lista.map((x) => x.id)).toEqual([b.id, a.id]);
    expect(lista[0].ultimoUso).toBeTruthy();
    expect(lista[1].ultimoUso).toBeNull();
  });

  it('auditoria registra quem e o quê, nunca o conteúdo da receita', async () => {
    const p = await pessoa();
    const r = await svc.salvar(p.ag(empA), FATURAMENTO);
    await svc.ler(p.ag(empA), r.id);
    await svc.usar(p.ag(empA), r.id);
    await svc.apagar(p.ag(empA), r.id);
    const rows = (await audit.recent(50)).filter((x) => x.action.startsWith('receita.'));
    expect(rows.map((x) => x.action).sort()).toEqual(['receita.apagar', 'receita.salvar', 'receita.usar']);
    for (const row of rows) {
      expect(row.actorUserId).toBe(p.user.id);
      expect(row.clientId).toBe(empA);
    }
    const tudo = JSON.stringify(rows);
    for (const trecho of ['Faturamento', 'CODTIPOPER', 'empresa 3', 'quando pedirem', 'mge_crud_resumir']) expect(tudo).not.toContain(trecho);
  });

  it('página da empresa (admin): lista com dono e apaga só da própria empresa', async () => {
    const ana = await pessoa();
    const adm = await pessoa('admin', []);
    const r = await svc.salvar(ana.ag(empA), FATURAMENTO);
    await svc.salvar(adm.ag(empB), { ...FATURAMENTO, nome: 'Da B', escopo: 'empresa' });
    const lista = await svc.listarDaEmpresa(empA);
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ id: r.id, nome: FATURAMENTO.nome, escopo: 'pessoal', dono: ana.user.username, usos: 0, ultimoUso: null });
    expect(JSON.stringify(lista)).not.toContain('CODTIPOPER');
    await expect(svc.apagarDaEmpresa(adm.user.id, empB, r.id)).rejects.toThrow(NotFoundException);
    await expect(svc.apagarDaEmpresa(adm.user.id, empA, r.id)).resolves.toEqual({ apagada: true });
    expect(await svc.listarDaEmpresa(empA)).toHaveLength(0);
  });

  it('normalizeReceita limpa espaços e caracteres de controle', () => {
    const n = normalizeReceita({ nome: '  Vendas\u0007  do mês ', descricao: ' quando\n\n pedirem ', passos: [{ tool: 'mge_crud_find', args: { a: 1 } }] });
    expect(n.nome).toBe('Vendas do mês');
    expect(n.descricao).toBe('quando\npedirem');
    expect(n.escopo).toBe('pessoal');
    expect(n.observacoes).toBe('');
  });
});

describe('ReceitaSalvarDto (corpo da rota interna)', () => {
  // mesmo ValidationPipe global do main.ts
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  const base = { agentToken: 'smcp_token-de-teste-123', clientId: randomUUID(), nome: 'x', descricao: 'y', passos: [] };

  it('recusa userId (a pessoa sai só do token) e aceita o corpo normal', async () => {
    await expect(pipe.transform({ ...base, userId: randomUUID() }, { type: 'body', metatype: ReceitaSalvarDto })).rejects.toBeDefined();
    await expect(pipe.transform({ agentToken: base.agentToken, clientId: base.clientId, userId: 'u' }, { type: 'body', metatype: ReceitaIdentDto })).rejects.toBeDefined();
    await expect(pipe.transform({ ...base }, { type: 'body', metatype: ReceitaSalvarDto })).resolves.toMatchObject({ nome: 'x' });
    // id inválido: mensagem em português que diz onde achar o id
    await expect(pipe.transform({ agentToken: base.agentToken, clientId: base.clientId, id: 'abc' }, { type: 'body', metatype: ReceitaIdDto }))
      .rejects.toMatchObject({ response: { message: expect.arrayContaining([expect.stringMatching(/sankhya_receitas_listar/)]) } });
    // os passos chegam como vieram (a validação fina é do service)
    const passos = [{ tool: 'mge_crud_find', args: { entity: 'Parceiro' } }];
    const ok = await pipe.transform({ ...base, passos }, { type: 'body', metatype: ReceitaSalvarDto });
    expect(ok.passos).toEqual(passos);
  });
});
