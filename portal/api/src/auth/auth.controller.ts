import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthService, LoginResult, LoginStep, MfaEnabled, MfaSetup } from './auth.service';
import { LoginDto, MfaCodeDto, MfaTokenDto, MfaVerifyDto } from './dto';
import { JwtAuthGuard } from './jwt-auth.guard';
import { CurrentUser } from './current-user.decorator';
import { AuthUser } from './jwt.types';
import { UsersService } from '../users/users.service';
import { toProprio, UserPublic } from '../users/user.types';
import { clientIp } from '../common/client-ip';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly users: UsersService,
  ) {}

  /** 1ª etapa: usuário e senha. Devolve o token curto da 2ª etapa, nunca o acesso. */
  @Post('login')
  @HttpCode(200)
  login(@Body() dto: LoginDto, @Req() req: Request): Promise<LoginStep> {
    return this.auth.login(dto.username, dto.password, { ip: clientIp(req) });
  }

  /** Configuração do autenticador (primeiro acesso ou após redefinição). */
  @Post('mfa/setup')
  @HttpCode(200)
  mfaSetup(@Body() dto: MfaTokenDto): Promise<MfaSetup> {
    return this.auth.mfaSetup(dto.mfaToken);
  }

  @Post('mfa/enable')
  @HttpCode(200)
  mfaEnable(@Body() dto: MfaCodeDto, @Req() req: Request): Promise<MfaEnabled> {
    return this.auth.mfaEnable(dto.mfaToken, dto.code, { ip: clientIp(req) });
  }

  /** 2ª etapa: código do aplicativo ou de recuperação. */
  @Post('mfa/verify')
  @HttpCode(200)
  mfaVerify(@Body() dto: MfaVerifyDto, @Req() req: Request): Promise<LoginResult> {
    if (!dto.code === !dto.recoveryCode) {
      throw new BadRequestException('informe o código do aplicativo ou um código de recuperação');
    }
    return this.auth.mfaVerify(dto.mfaToken, { code: dto.code, recoveryCode: dto.recoveryCode }, { ip: clientIp(req) });
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async me(@CurrentUser() current: AuthUser): Promise<UserPublic> {
    const user = await this.users.findById(current.sub);
    // guard garante existência/ativo; non-null assertion segura aqui
    return toProprio(user!);
  }
}
