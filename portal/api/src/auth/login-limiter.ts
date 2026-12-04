import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Limite de tentativas de login (senha e código), em memória: N falhas numa janela
 * bloqueiam a chave (usuário e IP, separadamente) até a janela passar. Um acerto limpa
 * a chave do usuário. Uma instância do portal-api por servidor, então memória basta.
 */
export class LoginLimiter {
  private readonly fails = new Map<string, number[]>();

  constructor(
    private readonly max = Number(process.env.PORTAL_LOGIN_MAX_FAILS || 5),
    private readonly windowMs = Number(process.env.PORTAL_LOGIN_WINDOW_MS || 15 * 60_000),
  ) {}

  private recent(key: string, now: number): number[] {
    const list = (this.fails.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length) this.fails.set(key, list);
    else this.fails.delete(key);
    return list;
  }

  /** Lança 429 se alguma das chaves estiver bloqueada. */
  check(keys: string[], now = Date.now()): void {
    for (const key of keys) {
      const list = this.recent(key, now);
      if (list.length >= this.max) {
        const waitMin = Math.max(1, Math.ceil((this.windowMs - (now - list[0])) / 60_000));
        throw new HttpException(
          `Muitas tentativas sem sucesso. Tente de novo em ${waitMin} min.`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }
  }

  fail(keys: string[], now = Date.now()): void {
    for (const key of keys) this.fails.set(key, [...this.recent(key, now), now]);
  }

  reset(key: string): void {
    this.fails.delete(key);
  }
}
