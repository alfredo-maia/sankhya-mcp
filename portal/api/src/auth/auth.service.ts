import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { toDataURL } from 'qrcode';
import { UsersService } from '../users/users.service';
import { toProprio, UserPublic, UserRecord } from '../users/user.types';
import { hashPassword, verifyPassword } from '../users/password';
import { VaultService } from '../vault/vault.service';
import { AuditService } from '../audit/audit.service';
import { JwtPayload } from './jwt.types';
import { LoginLimiter } from './login-limiter';
import {
  generateRecoveryCodes,
  generateSecret,
  normalizeRecovery,
  otpauthUrl,
  verifyTotp,
} from './totp';

export interface LoginResult {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number; // segundos
  user: UserPublic;
}

/** 1ª etapa: senha certa. Falta o código do autenticador (ou configurá-lo). */
export interface LoginStep {
  mfa: 'setup' | 'verify';
  mfaToken: string;
  expiresIn: number;
}

export interface MfaSetup {
  secret: string;
  otpauthUrl: string;
  qrDataUrl: string;
}

export interface MfaEnabled extends LoginResult {
  recoveryCodes: string[];
}

/** Contexto da requisição para limite de tentativas e auditoria. */
export interface ReqCtx {
  ip: string | null;
}

const MFA_TTL_S = 5 * 60;

@Injectable()
export class AuthService {
  private readonly log = new Logger(AuthService.name);
  private readonly ttl = process.env.PORTAL_JWT_TTL || '12h';
  private readonly limiter = new LoginLimiter();

  constructor(
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    private readonly vault: VaultService,
    private readonly audit: AuditService,
  ) {}

  private keys(username: string, ip: string | null): string[] {
    return [`u:${username.trim().toLowerCase()}`, ...(ip ? [`ip:${ip}`] : [])];
  }

  private async record(userId: string | null, action: string, result: 'ok' | 'denied', ctx: ReqCtx, detail?: string) {
    await this.audit
      .log({ actorUserId: userId, tokenId: null, clientId: null, action, result, detail: [detail, ctx.ip && `ip=${ctx.ip}`].filter(Boolean).join(' ') || undefined })
      .catch(() => undefined);
  }

  /** 1ª etapa: confere a senha e devolve o token curto da 2ª etapa (nunca o acesso). */
  async login(username: string, password: string, ctx: ReqCtx = { ip: null }): Promise<LoginStep> {
    const keys = this.keys(username, ctx.ip);
    this.limiter.check(keys);
    const user = await this.users.validateCredentials(username, password);
    if (!user) {
      this.limiter.fail(keys);
      await this.record(null, 'auth.login', 'denied', ctx, `usuario=${username.trim().toLowerCase().slice(0, 64)}`);
      throw new UnauthorizedException('credenciais inválidas');
    }
    const mfa: LoginStep['mfa'] = user.totpSecretEnc ? 'verify' : 'setup';
    const mfaToken = await this.jwt.signAsync(
      { sub: user.id, purpose: 'mfa' },
      { expiresIn: MFA_TTL_S },
    );
    await this.record(user.id, 'auth.login', 'ok', ctx, `etapa=senha proxima=${mfa}`);
    return { mfa, mfaToken, expiresIn: MFA_TTL_S };
  }

  /** Usuário da 2ª etapa a partir do token curto. */
  private async mfaUser(mfaToken: string): Promise<UserRecord> {
    let payload: { sub?: string; purpose?: string };
    try {
      payload = await this.jwt.verifyAsync(mfaToken);
    } catch {
      throw new UnauthorizedException('A verificação expirou. Entre de novo com usuário e senha.');
    }
    if (payload.purpose !== 'mfa' || !payload.sub) throw new UnauthorizedException('token de verificação inválido');
    const user = await this.users.findById(payload.sub);
    if (!user || !user.active) throw new UnauthorizedException('usuário inexistente ou inativo');
    return user;
  }

  /** Gera (ou repete) o segredo a configurar no autenticador. Só para quem ainda não tem 2FA. */
  async mfaSetup(mfaToken: string): Promise<MfaSetup> {
    const user = await this.mfaUser(mfaToken);
    if (user.totpSecretEnc) throw new BadRequestException('o 2FA já está configurado para esta conta');
    let secret = user.totpPendingEnc ? this.vault.decrypt(user.totpPendingEnc) : null;
    if (!secret) {
      secret = generateSecret();
      await this.users.patchMfa(user.id, { totpPendingEnc: this.vault.encrypt(secret) });
    }
    const url = otpauthUrl(secret, user.username);
    return { secret, otpauthUrl: url, qrDataUrl: await toDataURL(url, { margin: 1, width: 220 }) };
  }

  /** Confirma o primeiro código, liga o 2FA, gera os códigos de recuperação e entra. */
  async mfaEnable(mfaToken: string, code: string, ctx: ReqCtx = { ip: null }): Promise<MfaEnabled> {
    const user = await this.mfaUser(mfaToken);
    const keys = this.keys(user.username, ctx.ip);
    this.limiter.check(keys);
    if (user.totpSecretEnc) throw new BadRequestException('o 2FA já está configurado para esta conta');
    if (!user.totpPendingEnc) throw new BadRequestException('gere o QR Code antes de confirmar');
    const secret = this.vault.decrypt(user.totpPendingEnc);
    const step = verifyTotp(secret, code, null);
    if (step === null) {
      this.limiter.fail(keys);
      await this.record(user.id, 'auth.mfa_enable', 'denied', ctx);
      throw new UnauthorizedException('Código incorreto. Confira o horário do celular e use o código atual.');
    }
    const recoveryCodes = generateRecoveryCodes();
    const recoveryHashes = await Promise.all(recoveryCodes.map((c) => hashPassword(normalizeRecovery(c))));
    const updated = await this.users.patchMfa(user.id, {
      totpSecretEnc: user.totpPendingEnc,
      totpPendingEnc: null,
      totpEnabledAt: new Date().toISOString(),
      totpLastStep: step,
      recoveryHashes,
    });
    this.limiter.reset(keys[0]);
    await this.record(user.id, 'auth.mfa_enable', 'ok', ctx);
    return { ...(await this.issue(updated)), recoveryCodes };
  }

  /** 2ª etapa: código do autenticador OU um código de recuperação (vale uma vez). */
  async mfaVerify(
    mfaToken: string,
    input: { code?: string; recoveryCode?: string },
    ctx: ReqCtx = { ip: null },
  ): Promise<LoginResult> {
    const user = await this.mfaUser(mfaToken);
    const keys = this.keys(user.username, ctx.ip);
    this.limiter.check(keys);
    if (!user.totpSecretEnc) throw new BadRequestException('configure o 2FA antes de entrar');

    if (input.recoveryCode) {
      const typed = normalizeRecovery(input.recoveryCode);
      const hashes = user.recoveryHashes ?? [];
      let hit = -1;
      for (let i = 0; i < hashes.length && hit < 0; i++) {
        if (await verifyPassword(typed, hashes[i])) hit = i;
      }
      if (hit < 0) {
        this.limiter.fail(keys);
        await this.record(user.id, 'auth.mfa', 'denied', ctx, 'via=recuperacao');
        throw new UnauthorizedException('Código de recuperação incorreto ou já usado.');
      }
      const updated = await this.users.patchMfa(user.id, { recoveryHashes: hashes.filter((_, i) => i !== hit) });
      this.limiter.reset(keys[0]);
      await this.record(user.id, 'auth.mfa', 'ok', ctx, `via=recuperacao restantes=${hashes.length - 1}`);
      return this.issue(updated);
    }

    const step = verifyTotp(this.vault.decrypt(user.totpSecretEnc), input.code ?? '', user.totpLastStep);
    if (step === null) {
      this.limiter.fail(keys);
      await this.record(user.id, 'auth.mfa', 'denied', ctx, 'via=app');
      throw new UnauthorizedException('Código incorreto ou já usado. Espere o próximo código do aplicativo.');
    }
    const updated = await this.users.patchMfa(user.id, { totpLastStep: step });
    this.limiter.reset(keys[0]);
    await this.record(user.id, 'auth.mfa', 'ok', ctx, 'via=app');
    return this.issue(updated);
  }

  /** Token de acesso do portal: só sai depois do 2FA (amr = 'mfa'). */
  private async issue(user: UserRecord): Promise<LoginResult> {
    const payload: JwtPayload = { sub: user.id, username: user.username, role: user.role, amr: 'mfa' };
    const accessToken = await this.jwt.signAsync(payload, { expiresIn: this.ttl });
    const decoded = this.jwt.decode(accessToken) as { exp?: number; iat?: number };
    const expiresIn = decoded?.exp && decoded?.iat ? decoded.exp - decoded.iat : 0;
    this.log.log(`login: ${user.username} (${user.role})`);
    return { accessToken, tokenType: 'Bearer', expiresIn, user: toProprio(user) };
  }

  /** Verifica um token de ACESSO; recusa o token curto da 2ª etapa e tokens sem 2FA. */
  async verify(token: string): Promise<JwtPayload> {
    let payload: JwtPayload & { purpose?: string };
    try {
      payload = await this.jwt.verifyAsync<JwtPayload & { purpose?: string }>(token);
    } catch {
      throw new UnauthorizedException('token inválido ou expirado');
    }
    if (payload.purpose || payload.amr !== 'mfa') {
      throw new UnauthorizedException('sessão sem verificação em duas etapas; entre de novo');
    }
    return payload;
  }
}
