import { base32Decode, base32Encode, totpAt, verifyTotp, otpauthUrl, generateRecoveryCodes, normalizeRecovery } from './totp';

describe('TOTP (RFC 6238)', () => {
  // vetor oficial: semente ASCII "12345678901234567890", SHA1; códigos de 8 dígitos
  // truncados para 6 (os 6 finais são o código de 6 dígitos).
  const seed = base32Encode(Buffer.from('12345678901234567890'));
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1234567890, '005924'],
    [2000000000, '279037'],
  ])('T=%i -> %s', (t, code) => {
    expect(totpAt(seed, Math.floor(t / 30))).toBe(code);
  });

  it('base32 ida e volta', () => {
    const buf = Buffer.from('qualquer coisa 123');
    expect(base32Decode(base32Encode(buf)).equals(buf)).toBe(true);
  });

  it('aceita ±1 passo, recusa fora disso e passo já usado', () => {
    const now = 1_800_000_000_000;
    const step = Math.floor(now / 1000 / 30);
    expect(verifyTotp(seed, totpAt(seed, step), null, now)).toBe(step);
    expect(verifyTotp(seed, totpAt(seed, step - 1), null, now)).toBe(step - 1);
    expect(verifyTotp(seed, totpAt(seed, step + 2), null, now)).toBeNull();
    expect(verifyTotp(seed, totpAt(seed, step), step, now)).toBeNull();
    expect(verifyTotp(seed, 'abcdef', null, now)).toBeNull();
  });

  it('URI do autenticador e códigos de recuperação', () => {
    expect(otpauthUrl('ABC', 'maria')).toBe('otpauth://totp/Sankhya%20MCP%3Amaria?secret=ABC&issuer=Sankhya+MCP&algorithm=SHA1&digits=6&period=30');
    const codes = generateRecoveryCodes();
    expect(new Set(codes).size).toBe(8);
    codes.forEach((c) => expect(c).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/));
    expect(normalizeRecovery('7kq4m-2xhpa ')).toBe('7KQ4M2XHPA');
  });
});
