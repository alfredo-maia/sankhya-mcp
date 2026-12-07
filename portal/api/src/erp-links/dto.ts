import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class LinkErpDto {
  @IsUUID('all') clientId!: string;
  @IsString() @MinLength(1) @MaxLength(40) login!: string;
  // a senha só passa por aqui: não é guardada, logada nem auditada
  @IsString() @MinLength(1) @MaxLength(200) password!: string;
}
