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
import { AuditService } from '../audit/audit.service';
import { ToolCallsService } from '../audit/tool-calls.service';
import { ConsultasService } from './consultas.service';
import type { UserRecord } from '../users/user.types';

/**
 * Organização de teste (Zapi), com uma pessoa da Social e uma com as duas empresas:
 *
 *   diretor ─┬─ gerente ── supervisor ─┬─ vendedor
 *            │                         └─ vendedor2 (Zapi + Social)
 *            └─ gerente2 ── vendedorB
 *   social (só Social; "responde a" gerente gravado à força, como um cadastro antigo)
 */
describe('aba Consultas: quem vê as consultas de quem', () => {
  let dir: string;
  let svc: ConsultasService;
  let store: StoreService;
  const id: Record<string, string> = {};
  let Z = '';
  let S = '';

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-consultas-'));
    process.env.PORTAL_DATA_DIR = dir;
    process.env.PORTAL_MASTER_KEY = VaultService.generateMasterKey();
    store = new StoreService();
    await store.onModuleInit();
    const vault = new VaultService();
    const clients = new ClientsService(store, vault, new VpnService(store, new VaultService()));
    const users = new UsersService(store);
    const grants = new GrantsService(store);
    const calls = new ToolCallsService(store, vault);
    svc = new ConsultasService(users, grants, clients, calls, new AuditService(store));
    const mk = (name: string) => clients.create({ name, environment: 'producao', baseUrl: `https://${name.toLowerCase()}.exemplo/mge`, apiType: 'legacy', erpUser: 'u', erpPassword: 'p' } as any);
    Z = (await mk('Zapi')).id;
    S = (await mk('Social')).id;
    const plan: [string, string[], string | null, any][] = [
      ['diretor', [Z], null, 'diretor'],
      ['gerente', [Z], 'diretor', 'gerente'],
      ['supervisor', [Z], 'gerente', 'supervisor'],
      ['vendedor', [Z], 'supervisor', 'usuario'],
      ['vendedor2', [Z, S], 'supervisor', 'usuario'],
      ['gerente2', [Z], 'diretor', 'gerente'],
      ['vendedorB', [Z], 'gerente2', 'usuario'],
      ['social', [S], null, 'usuario'],
    ];
    for (const [name, cs] of plan) {
      id[name] = (await users.create({ username: name, password: 'senha-forte-123', role: 'leitor' })).id;
      for (const c of cs) await grants.upsert(id[name], c, 'read');
    }
    id.admin = (await users.create({ username: 'admin-dm', password: 'senha-forte-123', role: 'admin' })).id;
    for (const [name, , boss, cargo] of plan) if (boss) await users.setProfile(id[name], { reportsTo: id[boss], cargo });
    // cadastro antigo/forçado: social "responde a" gerente sem empresa em comum
    await store.mutate<UserRecord, void>('users', (rows) => ({ rows: rows.map((u) => (u.id === id.social ? { ...u, reportsTo: id.gerente } : u)), result: undefined }));
    // uma consulta de cada pessoa em cada empresa dela (+ vendedor2 na Social)
    let t = Date.parse('2026-12-01T10:00:00Z');
    for (const [name, cs] of plan) {
      for (const c of cs) {
        await store.append('tool_calls', { id: `${name}-${c}`, at: new Date((t += 60_000)).toISOString(), userId: id[name], tokenId: 't', channel: name === 'vendedor' ? 'whatsapp' : 'mcp', via: 'agent-token', clientId: c, tool: 'mge_crud_find', outcome: 'ok', detail: null, argsEnc: vault.encrypt(JSON.stringify({ entityName: 'Parceiro', quem: name })), rows: 1, ms: 5, sessionId: null });
      }
    }
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
    delete process.env.PORTAL_MASTER_KEY;
  });

  const who = async (name: string, f = {}) => (await svc.list(id[name], f)).rows.map((r) => `${r.userName}@${r.clientId === Z ? 'Z' : r.clientId === S ? 'S' : '-'}`).sort();

  it('vendedor vê só as próprias consultas', async () => {
    expect(await who('vendedor')).toEqual(['vendedor@Z']);
  });

  it('supervisor vê a equipe direta, e da vendedor2 só o que foi feito na Zapi', async () => {
    expect(await who('supervisor')).toEqual(['supervisor@Z', 'vendedor2@Z', 'vendedor@Z']);
  });

  it('gerente vê a cadeia abaixo dele, não o par nem o diretor, nem a pessoa da Social', async () => {
    const seen = await who('gerente');
    expect(seen).toEqual(['gerente@Z', 'supervisor@Z', 'vendedor2@Z', 'vendedor@Z']);
    expect(seen.join()).not.toMatch(/social|gerente2|vendedorB|diretor/);
    // nem na lista da equipe (o nome da pessoa da Social não pode vazar)
    const team = (await svc.team(id.gerente)).members.map((m) => m.username);
    expect(team.sort()).toEqual(['gerente', 'supervisor', 'vendedor', 'vendedor2']);
  });

  it('diretor vê a área inteira da Zapi, nada da Social', async () => {
    const seen = await who('diretor');
    expect(seen).toHaveLength(7);
    expect(seen.some((s) => s.endsWith('@S'))).toBe(false);
  });

  it('pessoa da Social vê só a si mesma', async () => {
    expect(await who('social')).toEqual(['social@S']);
  });

  it('admin do portal vê tudo, inclusive a Social', async () => {
    const seen = await who('admin');
    expect(seen).toHaveLength(9); // todas as consultas do cenário
    expect(seen).toEqual(expect.arrayContaining(['social@S', 'vendedor2@S']));
  });

  it('pedir alguém fora do alcance (trocando o id) dá 404, igual a quem não existe', async () => {
    for (const [asker, target] of [['vendedor', 'gerente'], ['supervisor', 'gerente2'], ['gerente', 'social'], ['social', 'vendedor'], ['gerente', 'diretor'], ['vendedor', 'nao-existe']]) {
      await expect(svc.list(id[asker], { usuario: id[target] ?? target })).rejects.toBeInstanceOf(NotFoundException);
    }
    await expect(svc.list(id.supervisor, { empresa: S })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('filtro por pessoa e empresa dentro do alcance funciona', async () => {
    expect(await who('gerente', { usuario: id.vendedor2 })).toEqual(['vendedor2@Z']);
    expect(await who('vendedor2', { empresa: S })).toEqual(['vendedor2@S']);
    expect(await who('diretor', { canal: 'whatsapp' })).toEqual(['vendedor@Z']);
  });

  it('a lista da equipe segue o mesmo alcance', async () => {
    const t = await svc.team(id.supervisor);
    expect(t.members.map((m) => m.username).sort()).toEqual(['supervisor', 'vendedor', 'vendedor2']);
    expect(t.members.find((m) => m.self)?.username).toBe('supervisor');
    expect(t.empresas.map((e) => e.id)).toEqual([Z]);
    expect(t.admin).toBe(false);
  });

  it('mostra o que foi consultado (argumentos decifrados)', async () => {
    const r = (await svc.list(id.vendedor, {})).rows[0];
    expect(r.args).toEqual({ entityName: 'Parceiro', quem: 'vendedor' });
    expect(r.channel).toBe('whatsapp');
  });

  it('paginação por data não repete nem pula linhas', async () => {
    const p1 = await svc.list(id.diretor, { limit: 3 });
    expect(p1.rows).toHaveLength(3);
    const p2 = await svc.list(id.diretor, { limit: 3, ate: p1.nextBefore! });
    const p3 = await svc.list(id.diretor, { limit: 3, ate: p2.nextBefore! });
    const ids = [...p1.rows, ...p2.rows, ...p3.rows].map((r) => r.id);
    expect(new Set(ids).size).toBe(7);
    expect(p3.nextBefore).toBeNull();
  });

  it('ciclo antigo no cadastro não trava e não amplia o alcance', async () => {
    await store.mutate<UserRecord, void>('users', (rows) => ({ rows: rows.map((u) => (u.id === id.diretor ? { ...u, reportsTo: id.vendedor } : u)), result: undefined }));
    expect(await who('vendedor')).toHaveLength(7); // o ciclo põe o diretor (e a área) abaixo do vendedor: é o cadastro
    expect((await who('vendedor')).some((s) => s.endsWith('@S'))).toBe(false); // mas a Social continua fora
  });

  it('datas inválidas e canal desconhecido são recusados', async () => {
    await expect(svc.list(id.vendedor, { de: "2026-01-01' OR 1=1" })).rejects.toThrow(/data/);
    await expect(svc.list(id.vendedor, { canal: 'sms' })).rejects.toThrow(/canal/);
  });
});
