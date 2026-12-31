import {
  IsUUID,
  ValidateIf,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Cargo, CARGOS, Role, ROLES } from './user.types';

/** Sem a lista de perfis: ela diria a quem não é Master que esse perfil existe. */
export const PERFIL_INVALIDO = { message: 'perfil inválido' };

export class CreateUserDto {
  @IsString()
  @MinLength(3)
  @MaxLength(64)
  username!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsIn(ROLES, PERFIL_INVALIDO)
  role?: Role;

  @IsString()
  @MinLength(8)
  @MaxLength(256)
  password!: string;

  @IsOptional() @IsString() @MaxLength(30) phone?: string | null;
  @IsOptional() @IsBoolean() whatsappAllowed?: boolean;
  @IsOptional() @IsIn(CARGOS) cargo?: Cargo | null;
  @IsOptional() @IsUUID('all') reportsTo?: string | null;
}

/** Perfil editável pelo admin (vazio/null limpa o campo). */
export class UpdateProfileDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string | null;
  @IsOptional() @IsBoolean() whatsappAllowed?: boolean;
  @IsOptional() @IsIn([...CARGOS, null]) cargo?: Cargo | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID('all') reportsTo?: string | null;
}

export class SetRoleDto {
  @IsIn(ROLES, PERFIL_INVALIDO)
  role!: Role;

  /** O perfil que a pessoa viu ao abrir a tela. */
  @IsOptional()
  @IsIn(ROLES, PERFIL_INVALIDO)
  de?: Role;
}

export class SetActiveDto {
  @IsBoolean()
  active!: boolean;
}

export class SetPasswordDto {
  @IsString()
  @MinLength(8)
  @MaxLength(256)
  password!: string;
}
