import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Role, ROLES } from './user.types';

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
  @IsIn(ROLES)
  role?: Role;

  @IsString()
  @MinLength(8)
  @MaxLength(256)
  password!: string;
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
