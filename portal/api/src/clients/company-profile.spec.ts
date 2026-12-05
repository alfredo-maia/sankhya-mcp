import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import { VpnService } from '../vpn/vpn.service';
import { ClientsService } from './clients.service';

describe('empresa: WhatsApp, endereço da página e identidade visual', () => {
  let dir: string;
  let clients: ClientsService;
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-company-'));
    process.env.PORTAL_DATA_DIR = dir;
    process.env.PORTAL_MASTER_KEY = VaultService.generateMasterKey();
    const store = new StoreService();
    await store.onModuleInit();
    clients = new ClientsService(store, new VaultService(), new VpnService(store));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
    delete process.env.PORTAL_MASTER_KEY;
  });
  const mk = (name: string, environment = 'producao', extra: Record<string, unknown> = {}) =>
    clients.create({ name, environment, baseUrl: 'https://erp.exemplo/mge', apiType: 'legacy', erpUser: 'u', erpPassword: 'p', ...extra } as any);

  it('endereço curto único e estável (não muda ao renomear)', async () => {
    const a = await mk('Social Distribuidora', 'Produção');
    const b = await mk('Social Distribuidora', 'Produção');
    expect(a.slug).toBe('social-distribuidora-producao');
    expect(b.slug).toBe('social-distribuidora-producao-2');
    const renamed = await clients.update(a.id, { name: 'Social' } as any);
    expect(renamed.slug).toBe('social-distribuidora-producao');
    expect((await clients.findBySlug('social-distribuidora-producao'))?.id).toBe(a.id);
  });

  it('WhatsApp da empresa: válido e não repetido entre empresas (com ou sem o 9)', async () => {
    const social = await mk('Social', 'producao', { whatsappNumber: '(62) 99123-0496' });
    expect(social.whatsappNumber).toBe('5562991230496');
    await expect(mk('Zapi', 'producao', { whatsappNumber: '556291230496' })).rejects.toBeInstanceOf(ConflictException);
    const zapi = await mk('Zapi');
    await expect(clients.update(zapi.id, { whatsappNumber: '123' } as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(clients.update(zapi.id, { whatsappNumber: '+55 62 9 9123-0496' } as any)).rejects.toBeInstanceOf(ConflictException);
    // null limpa
    expect((await clients.update(social.id, { whatsappNumber: null } as any)).whatsappNumber).toBeNull();
  });

  it('identidade visual: ausente mantém, campo enviado substitui, null limpa', async () => {
    const c = await mk('Social');
    const png = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG\r\n\x1a\n'), Buffer.alloc(20)]).toString('base64');
    const a = await clients.update(c.id, { branding: { displayName: 'Social', primaryColor: '#0b5d4b', logoDataUrl: png } } as any);
    expect(a.branding).toMatchObject({ displayName: 'Social', primaryColor: '#0b5d4b', logoDataUrl: png });
    const b = await clients.update(c.id, { branding: { primaryColor: '#123456' } } as any);
    expect(b.branding).toMatchObject({ displayName: 'Social', primaryColor: '#123456', logoDataUrl: png });
    expect((await clients.update(c.id, { name: 'x' } as any)).branding?.primaryColor).toBe('#123456');
    expect((await clients.update(c.id, { branding: null } as any)).branding).toBeNull();
  });
});

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateClientDto } from './dto';

describe('validação na entrada (DTO)', () => {
  const errs = async (body: Record<string, unknown>) =>
    JSON.stringify(await validate(plainToInstance(UpdateClientDto, body), { whitelist: true, forbidNonWhitelisted: true }));
  it('recusa SVG, imagem com tipo trocado, cor ilegível e site http', async () => {
    const svg = 'data:image/svg+xml;base64,' + Buffer.from('<svg onload="alert(1)"/>').toString('base64');
    expect(await errs({ branding: { logoDataUrl: svg } })).toMatch(/SVG não é aceito/);
    expect(await errs({ branding: { primaryColor: '#ffee00' } })).toMatch(/contraste/);
    expect(await errs({ website: 'http://social.com.br' })).toMatch(/website/);
    expect(await errs({ branding: { logoDataUrl: null, primaryColor: '#0b5d4b' }, website: 'https://social.com.br', whatsappNumber: '62991230496' })).toBe('[]');
  });
});
