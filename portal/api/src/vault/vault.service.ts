import { Injectable } from '@nestjs/common';
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

/**
 * Cofre do portal — envelope encryption com AES-256-GCM.
 *
 * Infisical está indisponível, então o portal cifra os segredos em repouso.
 * Cada segredo recebe uma chave de dados (DEK) aleatória; o texto é cifrado com
 * a DEK, e a DEK é "embrulhada" (wrap) pela master key (KEK) que vive SÓ no host
 * (variável de ambiente PORTAL_MASTER_KEY). Nem a DEK em claro nem a master key
 * são persistidas. Rotacionar a master key exige só re-embrulhar as DEKs.
 *
 * Formato do blob (string): "v1:" + base64(JSON{ ct, tag, iv, dek, dekTag, dekIv }).
 * Tudo em base64. `encrypt` é write-only na UI; `decrypt` só roda no servidor.
 */
@Injectable()
export class VaultService {
  private readonly masterKey: Buffer;

  constructor(masterKey?: Buffer) {
    this.masterKey = masterKey ?? VaultService.loadMasterKeyFromEnv();
  }

  /** Lê e valida a master key de PORTAL_MASTER_KEY (base64 ou hex de 32 bytes). */
  static loadMasterKeyFromEnv(env: NodeJS.ProcessEnv = process.env): Buffer {
    const raw = env.PORTAL_MASTER_KEY;
    if (!raw || !raw.trim()) {
      throw new Error('PORTAL_MASTER_KEY ausente. Gere uma com VaultService.generateMasterKey().');
    }
    const key = VaultService.parseKey(raw.trim());
    if (key.length !== 32) {
      throw new Error('PORTAL_MASTER_KEY inválida: precisa de 32 bytes (AES-256). Use base64 ou hex.');
    }
    return key;
  }

  /** Gera uma master key nova (base64) para colocar em PORTAL_MASTER_KEY. */
  static generateMasterKey(): string {
    return randomBytes(32).toString('base64');
  }

  private static parseKey(value: string): Buffer {
    if (/^[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value, 'hex');
    try {
      const b = Buffer.from(value, 'base64');
      if (b.length === 32) return b;
    } catch {
      /* cai no erro abaixo */
    }
    throw new Error('PORTAL_MASTER_KEY inválida: use base64 (32 bytes) ou hex (64 chars).');
  }

  /** Cifra um segredo e devolve o blob serializado. */
  encrypt(plaintext: string): string {
    if (typeof plaintext !== 'string') throw new Error('Segredo deve ser string.');
    const dek = randomBytes(32);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', dek, iv);
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();

    const dekIv = randomBytes(12);
    const wrap = createCipheriv('aes-256-gcm', this.masterKey, dekIv);
    const wrappedDek = Buffer.concat([wrap.update(dek), wrap.final()]);
    const dekTag = wrap.getAuthTag();

    const payload = {
      ct: ct.toString('base64'),
      tag: tag.toString('base64'),
      iv: iv.toString('base64'),
      dek: wrappedDek.toString('base64'),
      dekTag: dekTag.toString('base64'),
      dekIv: dekIv.toString('base64'),
    };
    return 'v1:' + Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
  }

  /** Decifra um blob gerado por encrypt(). Lança se adulterado ou com chave errada. */
  decrypt(blob: string): string {
    if (typeof blob !== 'string' || !blob.startsWith('v1:')) {
      throw new Error('Blob de segredo inválido ou versão desconhecida.');
    }
    let payload: Record<string, string>;
    try {
      payload = JSON.parse(Buffer.from(blob.slice(3), 'base64').toString('utf8'));
    } catch {
      throw new Error('Blob de segredo corrompido.');
    }
    const dekIv = Buffer.from(payload.dekIv, 'base64');
    const unwrap = createDecipheriv('aes-256-gcm', this.masterKey, dekIv);
    unwrap.setAuthTag(Buffer.from(payload.dekTag, 'base64'));
    const dek = Buffer.concat([
      unwrap.update(Buffer.from(payload.dek, 'base64')),
      unwrap.final(),
    ]);

    const iv = Buffer.from(payload.iv, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', dek, iv);
    decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
    const pt = Buffer.concat([
      decipher.update(Buffer.from(payload.ct, 'base64')),
      decipher.final(),
    ]);
    return pt.toString('utf8');
  }

  /** Compara dois segredos em tempo constante (ex.: validar token de serviço). */
  static safeEquals(a: string, b: string): boolean {
    const ab = Buffer.from(a, 'utf8');
    const bb = Buffer.from(b, 'utf8');
    if (ab.length !== bb.length) return false;
    return timingSafeEqual(ab, bb);
  }
}
