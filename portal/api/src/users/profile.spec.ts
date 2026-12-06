import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { UsersService } from './users.service';
import { canonPhone, formatPhone, normalizePhone } from './phone';

describe('telefone: 9º dígito e forma canônica', () => {
  it('normaliza com e sem 55, com máscara', () => {
    expect(normalizePhone('(62) 99123-0496')).toBe('5562991230496');
    expect(normalizePhone('+55 62 99123-0496')).toBe('5562991230496');
    expect(normalizePhone('6232123456')).toBe('556232123456'); // fixo
  });
  it('recusa o que não é telefone do Brasil', () => {
    for (const bad of ['', '123', '55620000', '(62) 81234-5678' /* 9 dígitos sem começar por 9 */, '5500991230496', 'abc']) {
      expect(normalizePhone(bad)).toBeNull();
    }
  });
  it('com e sem o 9 adicional são o MESMO número', () => {
    expect(canonPhone('5562991230496')).toBe('556291230496');
    expect(canonPhone('556291230496')).toBe('556291230496');
    expect(canonPhone('(11) 91234-5678')).toBe(canonPhone('551112345678'));
    // fixo não perde dígito
    expect(canonPhone('556232123456')).toBe('556232123456');
  });
  it('formata para exibição', () => {
    expect(formatPhone('5562991230496')).toBe('+55 62 99123-0496');
    expect(formatPhone('556232123456')).toBe('+55 62 3212-3456');
  });
});

describe('perfil do usuário (WhatsApp e hierarquia)', () => {
  let dir: string;
  let users: UsersService;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-profile-'));
    process.env.PORTAL_DATA_DIR = dir;
    const store = new StoreService();
    await store.onModuleInit();
    users = new UsersService(store);
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
  });

  const mk = (username: string, extra: Record<string, unknown> = {}) =>
    users.create({ username, password: 'senha-forte1', role: 'leitor', ...extra });

  it('telefone único mesmo trocando o 9: o segundo cadastro é recusado', async () => {
    await mk('ana', { phone: '(62) 99123-0496' });
    await expect(mk('bia', { phone: '556291230496' })).rejects.toBeInstanceOf(ConflictException);
    const carla = await mk('carla');
    await expect(users.setProfile(carla.id, { phone: '+55 62 9 9123-0496' })).rejects.toBeInstanceOf(ConflictException);
    // e o próprio dono pode regravar o mesmo número
    const ana = await users.findByUsername('ana');
    await expect(users.setProfile(ana!.id, { phone: '5562991230496' })).resolves.toMatchObject({ phone: '5562991230496' });
  });

  it('acha o usuário pelo telefone vindo do WhatsApp sem o 9', async () => {
    const ana = await mk('ana', { phone: '(62) 99123-0496' });
    expect((await users.findByPhone('556291230496'))?.id).toBe(ana.id);
    expect(await users.findByPhone('556291230497')).toBeUndefined();
  });

  it('"Permite WhatsApp" exige telefone', async () => {
    await expect(mk('ana', { whatsappAllowed: true })).rejects.toBeInstanceOf(BadRequestException);
    const ana = await mk('ana2', { phone: '62991230496', whatsappAllowed: true });
    expect(ana).toMatchObject({ whatsappAllowed: true, phone: '5562991230496' });
    await expect(users.setProfile(ana.id, { phone: null })).rejects.toThrow(/cadastre o telefone/);
  });

  it('hierarquia: sem auto-referência, sem ciclo, superior precisa existir', async () => {
    const dir = await mk('diretor', { cargo: 'diretor' });
    const ger = await mk('gerente', { cargo: 'gerente' });
    const sup = await mk('supervisor', { cargo: 'supervisor' });
    await users.setProfile(ger.id, { reportsTo: dir.id });
    await users.setProfile(sup.id, { reportsTo: ger.id });
    await expect(users.setProfile(dir.id, { reportsTo: dir.id })).rejects.toThrow(/si mesmo/);
    // diretor → supervisor fecharia diretor → supervisor → gerente → diretor
    await expect(users.setProfile(dir.id, { reportsTo: sup.id })).rejects.toThrow(/ciclo/);
    await expect(users.setProfile(sup.id, { reportsTo: '00000000-0000-4000-8000-000000000000' })).rejects.toThrow(/não encontrado/);
  });

  it('remover o superior deixa os subordinados sem superior (sem id órfão)', async () => {
    const ger = await mk('gerente');
    const ana = await mk('ana');
    await users.setProfile(ana.id, { reportsTo: ger.id });
    await users.remove(ger.id);
    expect((await users.findById(ana.id))?.reportsTo).toBeNull();
  });

  it('visão pública traz o perfil e nunca o hash da senha', async () => {
    const ana = await mk('ana', { phone: '62991230496', cargo: 'gerente' });
    expect(ana).toMatchObject({ phone: '5562991230496', cargo: 'gerente', whatsappAllowed: false, reportsTo: null });
    expect(JSON.stringify(ana)).not.toMatch(/passwordHash|scrypt/);
  });
});
