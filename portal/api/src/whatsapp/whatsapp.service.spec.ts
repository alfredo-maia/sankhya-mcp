import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import { TokensService } from '../tokens/tokens.service';
import { WhatsappService } from './whatsapp.service';
import { maskPhone, normalizePhone } from './whatsapp.types';

const SOCIAL = '8e0dffc3-cb56-4f55-ae94-acf1ba796ea8';
const ZAPI = 'b077254d-243a-49ab-b7dd-c0df2709e3f0';
const SEM_RECURSO = '605487a8-2bf6-4c55-9988-addec1a6f540';

describe('WhatsappService', () => {
  let dir: string;
  let store: StoreService;
  let tokens: TokensService;
  let wa: WhatsappService;
  let gateway: { pair: jest.Mock; unpair: jest.Mock; reload: jest.Mock; qr: jest.Mock };
  let clientsList: any[];
  let grantsByUser: Record<string, string[]>;
  const vault = new VaultService(Buffer.alloc(32, 7));
  const users: Record<string, any> = { u1: { id: 'u1', name: 'Ana', active: true }, u2: { id: 'u2', name: 'Bia', active: true } };

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-wa-'));
    process.env.PORTAL_DATA_DIR = dir;
    store = new StoreService();
    await store.onModuleInit();
    tokens = new TokensService(store);
    clientsList = [
      { id: SOCIAL, name: 'Social', environment: 'producao', active: true, features: { whatsapp: { enabled: true, maxPerDay: 30 } } },
      { id: ZAPI, name: 'Zapi', environment: 'producao', active: true, features: { whatsapp: { enabled: true } } },
      { id: SEM_RECURSO, name: 'Social', environment: 'homologacao', active: true, features: null },
    ];
    grantsByUser = { u1: [SOCIAL, SEM_RECURSO], u2: [SOCIAL, ZAPI] };
    gateway = {
      pair: jest.fn().mockResolvedValue({ pairingCode: 'ABCD1234', qr: null }),
      unpair: jest.fn().mockResolvedValue({ ok: true }),
      reload: jest.fn().mockResolvedValue({ ok: true }),
      qr: jest.fn().mockResolvedValue({ qr: 'data:image/png;base64,x', connected: false }),
    };
    wa = new WhatsappService(
      store, vault, tokens,
      { listByUser: async (id: string) => (grantsByUser[id] ?? []).map((clientId) => ({ clientId })) } as any,
      { list: async () => clientsList } as any,
      { findById: async (id: string) => users[id] } as any,
      { log: jest.fn().mockResolvedValue(undefined) } as any,
      gateway as any,
    );
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
  });

  const ana = { sub: 'u1', role: 'operador' };

  it('normaliza e mascara o número', () => {
    expect(normalizePhone('(11) 91234-5678')).toBe('5511912345678');
    expect(normalizePhone('+55 11 91234-5678')).toBe('5511912345678');
    expect(normalizePhone('1191234')).toBeNull();
    expect(maskPhone('5511912345678')).toBe('+55 11 9····-5678');
  });

  it('só oferece empresas concedidas e com o recurso liberado', async () => {
    const mine = await wa.mine(ana);
    expect(mine.link).toBeNull();
    expect(mine.eligibleClients.map((c) => c.id)).toEqual([SOCIAL]);
  });

  it('vincula: cria token SÓ LEITURA no escopo, guarda cifrado e pede o código', async () => {
    const out = await wa.link(ana, { phone: '(11) 91234-5678', clientIds: [SOCIAL] });
    expect(out.pairingCode).toBe('ABCD1234');
    expect(out.link.status).toBe('pending');
    expect(out.link.phoneMasked).toBe('+55 11 9····-5678');
    expect(JSON.stringify(out)).not.toMatch(/smcp_/);
    const [tok] = await tokens.listByUser('u1');
    expect(tok.maxAccess).toBe('read');
    expect(tok.purpose).toBe('whatsapp');
    expect(tok.clientIds).toEqual([SOCIAL]);
    expect(tok.name).toMatch(/^WhatsApp/);
    const [rec] = await store.readAll<any>('whatsapp_links');
    expect(rec.tokenEnc).not.toMatch(/smcp_/);
    expect(gateway.pair).toHaveBeenCalledWith(rec.instance, '5511912345678');
  });

  it('recusa empresa sem recurso, número inválido e número de outro usuário', async () => {
    await expect(wa.link(ana, { phone: '11912345678', clientIds: [SEM_RECURSO] })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(wa.link(ana, { phone: '123', clientIds: [SOCIAL] })).rejects.toBeInstanceOf(BadRequestException);
    await wa.link(ana, { phone: '11912345678', clientIds: [SOCIAL] });
    await expect(wa.link({ sub: 'u2', role: 'operador' }, { phone: '11912345678', clientIds: [SOCIAL] }))
      .rejects.toBeInstanceOf(ConflictException);
  });

  it('serviço recebe o token em claro e o limite mais restritivo; status e desvincular', async () => {
    await wa.link({ sub: 'u2', role: 'operador' }, { phone: '21998765432', clientIds: [SOCIAL, ZAPI] });
    const [link] = await wa.serviceLinks();
    expect(link.token.startsWith('smcp_')).toBe(true);
    expect(link.ownerNumber).toBe('5521998765432');
    expect(link.ownerName).toBe('Bia');
    expect(link.clientId).toBeNull(); // duas empresas: o assistente escolhe na conversa
    expect(link.maxPerDay).toBe(30);
    expect((await tokens.verifyAndTouch(link.token))?.maxAccess).toBe('read');

    await wa.reportStatus(link.instance, { status: 'connected' });
    expect((await wa.mine({ sub: 'u2', role: 'operador' })).link?.status).toBe('connected');

    // cliente especial (#213): deixa de ser atendido, e volta ao desmarcar
    clientsList[1].especial = true;
    expect((await wa.serviceLinks())[0]).toMatchObject({ clientId: SOCIAL, empresa: expect.not.stringContaining(clientsList[1].name) });
    clientsList[1].especial = false;
    expect((await wa.serviceLinks())[0].clientId).toBeNull();

    // recurso desligado na empresa: o serviço deixa de atender aquela empresa
    clientsList[1].features = null;
    expect((await wa.serviceLinks())[0].clientId).toBe(SOCIAL);

    await wa.unlink({ sub: 'u2', role: 'operador' });
    expect(gateway.unpair).toHaveBeenCalledWith(link.instance);
    expect(await tokens.verifyAndTouch(link.token)).toBeNull();
    expect(await wa.serviceLinks()).toEqual([]);
  });

  it('QR atual só para quem tem vínculo', async () => {
    await expect(wa.currentQr(ana)).rejects.toThrow(/Nenhum WhatsApp/);
    await wa.link(ana, { phone: '11912345678', clientIds: [SOCIAL] });
    const [rec] = await store.readAll<any>('whatsapp_links');
    expect(await wa.currentQr(ana)).toEqual({ qr: 'data:image/png;base64,x', connected: false });
    expect(gateway.qr).toHaveBeenCalledWith(rec.instance);
  });

  it('refazer o vínculo revoga o token anterior', async () => {
    await wa.link(ana, { phone: '11912345678', clientIds: [SOCIAL] });
    const first = (await wa.serviceLinks())[0].token;
    await wa.link(ana, { phone: '11912345678', clientIds: [SOCIAL] });
    expect(await tokens.verifyAndTouch(first)).toBeNull();
    expect((await wa.serviceLinks())).toHaveLength(1);
  });
});
