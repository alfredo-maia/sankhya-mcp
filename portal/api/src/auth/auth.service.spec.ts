import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { randomBytes } from 'crypto';
import { JwtService } from '@nestjs/jwt';
import { BadRequestException, HttpException, UnauthorizedException } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { UsersService } from '../users/users.service';
import { VaultService } from '../vault/vault.service';
import { AuditService } from '../audit/audit.service';
import { AuthService } from './auth.service';
import { currentStep, totpAt } from './totp';

describe('AuthService (senha + 2FA obrigatório)', () => {
  let dir: string;
  let users: UsersService;
  let auth: AuthService;
  let jwt: JwtService;
  let audit: AuditService;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portal-auth-'));
    process.env.PORTAL_DATA_DIR = dir;
    const store = new StoreService();
    await store.onModuleInit();
    users = new UsersService(store);
    jwt = new JwtService({
      secret: 'segredo-de-teste-bem-grande-1234',
      signOptions: { issuer: 'sankhya-mcp-portal' },
    });
    audit = new AuditService(store);
    auth = new AuthService(users, jwt, new VaultService(randomBytes(32)), audit);
    await users.create({ username: 'admin', password: 'admin-forte-123', role: 'admin' });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.PORTAL_DATA_DIR;
  });

  /** Primeiro acesso completo: senha → QR → código → acesso. */
  async function enroll() {
    const step = await auth.login('admin', 'admin-forte-123');
    const setup = await auth.mfaSetup(step.mfaToken);
    const enabled = await auth.mfaEnable(step.mfaToken, totpAt(setup.secret, currentStep()));
    return { setup, enabled };
  }

  it('senha certa NÃO dá acesso: só o token curto da 2ª etapa', async () => {
    const step = await auth.login('admin', 'admin-forte-123');
    expect(step.mfa).toBe('setup');
    expect(step.expiresIn).toBe(300);
    expect((step as any).accessToken).toBeUndefined();
    await expect(auth.verify(step.mfaToken)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('primeiro acesso: QR, confirma código, recebe 8 códigos de recuperação e o acesso', async () => {
    const { setup, enabled } = await enroll();
    expect(setup.otpauthUrl).toMatch(/^otpauth:\/\/totp\/Sankhya%20MCP%3Aadmin\?secret=/);
    expect(setup.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(enabled.recoveryCodes).toHaveLength(8);
    const payload = await auth.verify(enabled.accessToken);
    expect(payload).toMatchObject({ username: 'admin', role: 'admin', amr: 'mfa' });
    expect(enabled.user).toMatchObject({ mfaEnabled: true, recoveryLeft: 8 });
    expect((enabled.user as any).totpSecretEnc).toBeUndefined();
    // depois de configurado, o próximo login pede verificação
    expect((await auth.login('admin', 'admin-forte-123')).mfa).toBe('verify');
  });

  it('código errado na configuração é recusado e não liga o 2FA', async () => {
    const step = await auth.login('admin', 'admin-forte-123');
    await auth.mfaSetup(step.mfaToken);
    await expect(auth.mfaEnable(step.mfaToken, '000000')).rejects.toBeInstanceOf(UnauthorizedException);
    expect((await users.findByUsername('admin'))?.totpSecretEnc ?? null).toBeNull();
  });

  it('2ª etapa: código do app entra; o mesmo código não vale duas vezes', async () => {
    const { setup } = await enroll();
    const step = await auth.login('admin', 'admin-forte-123');
    const next = currentStep() + 1; // o passo atual já foi usado na configuração
    const res = await auth.mfaVerify(step.mfaToken, { code: totpAt(setup.secret, next) });
    expect((await auth.verify(res.accessToken)).amr).toBe('mfa');
    const again = await auth.login('admin', 'admin-forte-123');
    await expect(auth.mfaVerify(again.mfaToken, { code: totpAt(setup.secret, next) })).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('código de recuperação vale uma vez só', async () => {
    const { enabled } = await enroll();
    const code = enabled.recoveryCodes[0].toLowerCase(); // aceita minúsculas
    const s1 = await auth.login('admin', 'admin-forte-123');
    const res = await auth.mfaVerify(s1.mfaToken, { recoveryCode: code });
    expect(res.user.recoveryLeft).toBe(7);
    const s2 = await auth.login('admin', 'admin-forte-123');
    await expect(auth.mfaVerify(s2.mfaToken, { recoveryCode: code })).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('token antigo (sem 2FA) e token adulterado não valem mais', async () => {
    const legacy = await jwt.signAsync({ sub: 'x', username: 'admin', role: 'admin' }, { expiresIn: '1h' });
    await expect(auth.verify(legacy)).rejects.toBeInstanceOf(UnauthorizedException);
    const { enabled } = await enroll();
    await expect(auth.verify(enabled.accessToken.slice(0, -2) + 'xy')).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('senha errada é recusada e, após 5 falhas, bloqueia por tempo', async () => {
    for (let i = 0; i < 5; i++) {
      await expect(auth.login('admin', 'errada', { ip: '1.2.3.4' })).rejects.toBeInstanceOf(UnauthorizedException);
    }
    const blocked = auth.login('admin', 'admin-forte-123', { ip: '9.9.9.9' });
    await expect(blocked).rejects.toBeInstanceOf(HttpException);
    await expect(blocked).rejects.toMatchObject({ status: 429 });
  });

  it('não reconfigura 2FA já ligado; redefinir pelo admin volta para a configuração', async () => {
    await enroll();
    const step = await auth.login('admin', 'admin-forte-123');
    await expect(auth.mfaSetup(step.mfaToken)).rejects.toBeInstanceOf(BadRequestException);
    const u = await users.findByUsername('admin');
    const pub = await users.resetMfa(u!.id);
    expect(pub.mfaEnabled).toBe(false);
    expect((await auth.login('admin', 'admin-forte-123')).mfa).toBe('setup');
  });

  it('audita login e 2FA com o IP', async () => {
    await expect(auth.login('admin', 'errada', { ip: '10.0.0.7' })).rejects.toBeDefined();
    const rows = await audit.recent(10);
    const hit = rows.find((r) => r.action === 'auth.login' && r.result === 'denied');
    expect(hit?.detail).toContain('ip=10.0.0.7');
  });
});
