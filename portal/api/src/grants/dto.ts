import { IsIn, IsString, IsUUID } from 'class-validator';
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
