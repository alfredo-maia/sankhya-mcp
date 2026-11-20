import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'crypto';

export const TOKEN_PREFIX = 'smcp';

export interface NewToken {
  id: string;
  secret: string;
  plaintext: string; // smcp_<id>_<secret> — mostrado UMA vez
}

function b64url(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** Gera um token de agente de alta entropia. O segredo nunca é persistido. */
export function generateToken(): NewToken {
  const id = randomUUID();
  const secret = b64url(randomBytes(32));
  return { id, secret, plaintext: `${TOKEN_PREFIX}_${id}_${secret}` };
}

/**
 * Hash do segredo para armazenar. O segredo tem 256 bits de entropia, então
 * SHA-256 basta (não precisa de KDF lento como em senha humana).
 */
export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}

export function parseToken(
  plaintext: string,
): { id: string; secret: string } | null {
  if (typeof plaintext !== 'string') return null;
  const parts = plaintext.split('_');
  if (parts.length < 3 || parts[0] !== TOKEN_PREFIX) return null;
  const id = parts[1];
  const secret = parts.slice(2).join('_');
  if (!id || !secret) return null;
  return { id, secret };
}

/** Compara dois hashes hex em tempo constante. */
export function safeHashEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}
