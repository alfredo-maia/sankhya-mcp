import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

/**
 * Identidade de todas as rotas internas de relatórios salvos: o token da sessão do gateway e a
 * empresa ativa. Não há campo de usuário: o portal descobre a pessoa pelo token (com o
 * ValidationPipe global, um userId no corpo é recusado).
 */
export class ReceitaIdentDto {
  @IsOptional() @IsString() @MinLength(8) @MaxLength(400) agentToken?: string;
  @IsOptional() @IsString() @MinLength(8) @MaxLength(400) oauthToken?: string;
  @IsString() @IsUUID() clientId!: string;
}

export class ReceitaIdDto extends ReceitaIdentDto {
  @IsString() @IsUUID('all', { message: 'Relatório: id inválido (use o id de sankhya_receitas_listar).' }) id!: string;
}

/**
 * Criar (sem id) ou atualizar (com id). Os limites finos (nome 80, descrição 500, observações 1000,
 * 8 passos, args de 8 KB, lista branca de ferramentas, dado sensível) valem no service, depois da
 * limpeza (receitas/receitas.ts); aqui só o teto grosso do corpo.
 */
export class ReceitaSalvarDto extends ReceitaIdentDto {
  @IsOptional() @IsString() @IsUUID('all', { message: 'Relatório: id inválido (use o id de sankhya_receitas_listar).' }) id?: string;
  @IsString() @MaxLength(200) nome!: string;
  @IsString() @MaxLength(2000) descricao!: string;
  @IsOptional() @IsIn(['pessoal', 'empresa']) escopo?: 'pessoal' | 'empresa';
  @IsArray() @ArrayMaxSize(20) passos!: unknown[];
  @IsOptional() @IsString() @MaxLength(4000) observacoes?: string;
}
