import { IsBoolean, IsIn, IsString, IsUUID } from 'class-validator';
import { Access, ACCESSES } from './grant.types';

export class CreateGrantDto {
  @IsString()
  @IsUUID()
  userId!: string;

  @IsString()
  @IsUUID()
  clientId!: string;

  @IsIn(ACCESSES)
  access!: Access;
}

export class PermissaoDadosDto {
  @IsBoolean()
  dadosPessoais!: boolean;

  @IsBoolean()
  folha!: boolean;
}
