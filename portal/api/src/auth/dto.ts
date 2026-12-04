import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class LoginDto {
  @IsString()
  @MinLength(3)
  @MaxLength(64)
  username!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(256)
  password!: string;
}

export class MfaTokenDto {
  @IsString()
  @MinLength(10)
  @MaxLength(2048)
  mfaToken!: string;
}

export class MfaCodeDto extends MfaTokenDto {
  @IsString()
  @Matches(/^\s*\d{3}\s?\d{3}\s*$/, { message: 'o código tem 6 dígitos' })
  code!: string;
}

export class MfaVerifyDto extends MfaTokenDto {
  @IsOptional()
  @IsString()
  @Matches(/^\s*\d{3}\s?\d{3}\s*$/, { message: 'o código tem 6 dígitos' })
  code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  recoveryCode?: string;
}
