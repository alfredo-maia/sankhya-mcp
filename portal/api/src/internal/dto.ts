import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class ResolveDto {
  @IsString()
  @MinLength(8)
  @MaxLength(400)
  agentToken!: string;

  @IsString()
  @IsUUID()
  clientId!: string;
}

export class ResolveOAuthDto {
  @IsString()
  @MinLength(8)
  @MaxLength(400)
  oauthToken!: string;
}
