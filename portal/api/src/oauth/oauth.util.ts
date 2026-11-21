import { createHash, randomBytes, randomUUID } from 'crypto';

/** Tokens OAuth opacos, no mesmo espírito dos tokens de agente (smcp_…). */
export const ACCESS_PREFIX = 'smcpoauth';
export const REFRESH_PREFIX = 'smcpoauthr';

export function b64url(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function randomId(): string {
  return randomUUID();
}

/** Segredo/opaco de alta entropia (codes, request ids, client ids). */
export function randomOpaque(bytes = 32): string {
  return b64url(randomBytes(bytes));
}

export function makeAccess(id: string, secret: string): string {
  return `${ACCESS_PREFIX}_${id}_${secret}`;
}
export function makeRefresh(id: string, secret: string): string {
  return `${REFRESH_PREFIX}_${id}_${secret}`;
}

/** Faz o parse de um token prefixado "<prefix>_<id>_<secret>". */
export function parsePrefixed(
  prefix: string,
  plaintext: string,
): { id: string; secret: string } | null {
  if (typeof plaintext !== 'string') return null;
  const parts = plaintext.split('_');
  if (parts.length < 3 || parts[0] !== prefix) return null;
  const id = parts[1];
  const secret = parts.slice(2).join('_');
  if (!id || !secret) return null;
  return { id, secret };
}

/** PKCE S256: challenge == base64url(sha256(verifier)). */
export function verifyPkceS256(verifier: string, challenge: string): boolean {
  if (!verifier || !challenge) return false;
  const h = b64url(createHash('sha256').update(verifier, 'ascii').digest());
  return h === challenge;
}
