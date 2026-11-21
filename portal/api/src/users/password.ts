import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'crypto';
import { promisify } from 'util';

const scrypt = promisify(scryptCb) as (
  password: string | Buffer,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

const KEYLEN = 32;
const SALT_LEN = 16;

/**
 * Hash de senha com scrypt (nativo do Node, sem dependência a compilar).
 * Formato: `scrypt$<saltB64>$<hashB64>`.
 */
export async function hashPassword(plain: string): Promise<string> {
  if (typeof plain !== 'string' || plain.length === 0) {
    throw new Error('senha vazia');
  }
  const salt = randomBytes(SALT_LEN);
  const derived = await scrypt(plain, salt, KEYLEN);
  return `scrypt$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export async function verifyPassword(
  plain: string,
  stored: string,
): Promise<boolean> {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(parts[1], 'base64');
    expected = Buffer.from(parts[2], 'base64');
  } catch {
    return false;
  }
  if (expected.length !== KEYLEN) return false;
  const derived = await scrypt(plain, salt, KEYLEN);
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}
