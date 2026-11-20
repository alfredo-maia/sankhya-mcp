import { hashPassword, verifyPassword } from './password';

describe('password (scrypt)', () => {
  it('faz round-trip de uma senha correta', async () => {
    const h = await hashPassword('s3nh4-correta!');
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('s3nh4-correta!', h)).toBe(true);
  });

  it('rejeita senha errada', async () => {
    const h = await hashPassword('s3nh4-correta!');
    expect(await verifyPassword('outra', h)).toBe(false);
  });

  it('usa salt aleatório (hashes diferentes para a mesma senha)', async () => {
    const a = await hashPassword('igual');
    const b = await hashPassword('igual');
    expect(a).not.toBe(b);
    expect(await verifyPassword('igual', a)).toBe(true);
    expect(await verifyPassword('igual', b)).toBe(true);
  });

  it('rejeita formato inválido sem lançar', async () => {
    expect(await verifyPassword('x', 'nao-e-um-hash')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$só-duas')).toBe(false);
    expect(await verifyPassword('x', '')).toBe(false);
  });

  it('não gera hash de senha vazia', async () => {
    await expect(hashPassword('')).rejects.toThrow();
  });
});
