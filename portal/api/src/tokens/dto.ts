import {
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateTokenDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  /** Opcional: restringe a estes clientes (subconjunto dos concedidos). */
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  clientIds?: string[];

  /** Opcional: 'read' cria um token só de leitura mesmo com concessão de escrita. */
  @IsOptional()
  @IsIn(['read', 'write'])
  access?: 'read' | 'write';

  /** Validade em dias (1 a 90). Ausente = 90. Token fixo sem validade não é mais criado. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(90)
  expiresInDays?: number;
}
