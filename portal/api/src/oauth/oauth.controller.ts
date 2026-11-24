import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { OauthService } from './oauth.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/jwt.types';

/** Base pública do portal (issuer OAuth + origem da SPA). */
function publicBase(req: Request): string {
  const env = process.env.PORTAL_PUBLIC_URL;
  if (env && env.trim()) return env.trim().replace(/\/+$/, '');
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
  const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || '';
  return `${proto}://${host}`.replace(/\/+$/, '');
}

/** Metadados de descoberta — precisam ficar na raiz do domínio público. */
@Controller()
export class OauthMetadataController {
  constructor(private readonly oauth: OauthService) {}

  @Get('.well-known/oauth-authorization-server')
  authServer(@Req() req: Request): Record<string, unknown> {
    return this.oauth.metadata(publicBase(req));
  }

  @Get('.well-known/openid-configuration')
  openid(@Req() req: Request): Record<string, unknown> {
    return this.oauth.metadata(publicBase(req));
  }
}

@Controller('oauth')
export class OauthController {
  constructor(private readonly oauth: OauthService) {}

  // DCR (RFC 7591) — público
  @Post('register')
  @HttpCode(201)
  register(@Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.oauth.register(body || {});
  }

  // Início do fluxo (navegador do conector) — redireciona à tela de consentimento
  @Get('authorize')
  async authorize(
    @Query() q: Record<string, unknown>,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const requestId = await this.oauth.createAuthRequest(q || {});
    const base = publicBase(req);
    res.redirect(`${base}/?oauth_authorize=${encodeURIComponent(requestId)}`);
  }

  // Dados do pedido para a SPA (exige login no portal)
  @Get('authorize/pending')
  @UseGuards(JwtAuthGuard)
  pending(@Query('request_id') requestId: string) {
    return this.oauth.getPending(String(requestId || ''));
  }

  // Decisão do usuário (autorizar/negar + escolha do cliente Sankhya)
  @Post('authorize/decision')
  @UseGuards(JwtAuthGuard)
  @HttpCode(200)
  decision(
    @CurrentUser() user: AuthUser,
    @Body()
    body: {
      requestId?: string;
      clientId?: string;
      allClients?: boolean;
      approve?: boolean;
      /** 'read' = conector só de leitura; omitido/'write' segue a concessão. */
      access?: string;
    },
  ): Promise<{ redirectTo: string }> {
    // allClients=true → escopo amplo (null): o alvo é escolhido na sessão.
    // Caso contrário, exige um clientId concreto (comportamento padrão/mínimo).
    const target = body?.allClients === true ? null : String(body?.clientId || '');
    return this.oauth.decide(
      String(body?.requestId || ''),
      { sub: user.sub, role: user.role },
      target,
      body?.approve === true,
      body?.access === 'read' ? 'read' : null,
    );
  }

  // Troca de code / refresh — público (cliente público + PKCE)
  @Post('token')
  @HttpCode(200)
  token(@Body() body: Record<string, unknown>) {
    return this.oauth.token(body || {});
  }

  @Post('revoke')
  @HttpCode(200)
  async revoke(@Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    await this.oauth.revoke(String(body?.token || ''));
    return {};
  }
}
