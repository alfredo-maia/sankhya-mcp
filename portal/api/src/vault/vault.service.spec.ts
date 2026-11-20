import { randomBytes } from 'node:crypto';
import { VaultService } from './vault.service';

const KEY = randomBytes(32);

describe('VaultService', () => {
  const vault = new VaultService(KEY);

  it('round-trip: decrypt(encrypt(x)) === x', () => {
    const secret = 'senha-super-secreta-ção-123';
    const blob = vault.encrypt(secret);
    expect(blob.startsWith('v1:')).toBe(true);
    expect(blob).not.toContain(secret);
    expect(vault.decrypt(blob)).toBe(secret);
  });

  it('gera blobs diferentes para o mesmo texto (IV/DEK aleatórios)', () => {
    const a = vault.encrypt('x');
    const b = vault.encrypt('x');
    expect(a).not.toBe(b);
    expect(vault.decrypt(a)).toBe('x');
    expect(vault.decrypt(b)).toBe('x');
  });

  it('falha ao decifrar com master key diferente', () => {
    const blob = vault.encrypt('segredo');
    const outro = new VaultService(randomBytes(32));
    expect(() => outro.decrypt(blob)).toThrow();
  });

  it('detecta adulteração do ciphertext (GCM auth tag)', () => {
    const blob = vault.encrypt('segredo');
    const json = JSON.parse(Buffer.from(blob.slice(3), 'base64').toString('utf8'));
    const ct = Buffer.from(json.ct, 'base64');
    ct[0] ^= 0xff;
    json.ct = ct.toString('base64');
    const tampered = 'v1:' + Buffer.from(JSON.stringify(json), 'utf8').toString('base64');
    expect(() => vault.decrypt(tampered)).toThrow();
  });

  it('rejeita blob com versão/ível desconhecido', () => {
    expect(() => vault.decrypt('v2:abc')).toThrow();
    expect(() => vault.decrypt('lixo')).toThrow();
  });

  it('loadMasterKeyFromEnv valida tamanho/formato', () => {
    expect(() => VaultService.loadMasterKeyFromEnv({} as NodeJS.ProcessEnv)).toThrow();
    const good = VaultService.generateMasterKey();
    expect(VaultService.loadMasterKeyFromEnv({ PORTAL_MASTER_KEY: good } as NodeJS.ProcessEnv).length).toBe(32);
    expect(() => VaultService.loadMasterKeyFromEnv({ PORTAL_MASTER_KEY: 'curta' } as NodeJS.ProcessEnv)).toThrow();
  });

  it('safeEquals compara em tempo constante', () => {
    expect(VaultService.safeEquals('abc', 'abc')).toBe(true);
    expect(VaultService.safeEquals('abc', 'abd')).toBe(false);
    expect(VaultService.safeEquals('abc', 'abcd')).toBe(false);
  });
});
