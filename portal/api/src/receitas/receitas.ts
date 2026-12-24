import { BadRequestException } from '@nestjs/common';
import { temChaveDeAcesso, temSensivel } from '../clients/glossario';

/**
 * Relatórios salvos ("receitas"): procedimento de consulta que a pessoa repete (ex.: faturamento
 * por TOP comparado com o ano anterior), salvo com as armadilhas já aprendidas. Cada passo é uma
 * chamada a uma ferramenta de LEITURA do MCP com os argumentos; quem executa é o modelo, chamando
 * as ferramentas normais (a trava de permissões e a auditoria do gateway seguem valendo).
 * Vai para o prompt do agente como DADO: por isso não pode ter segredo nem dado pessoal.
 */
export type ReceitaEscopo = 'pessoal' | 'empresa';

export interface ReceitaPasso {
  tool: string;
  args: Record<string, unknown>;
}

export interface ReceitaRecord {
  id: string;
  clientId: string;
  /** Dono: quem criou. Pessoal só o dono vê; da empresa, todos da empresa. */
  userId: string;
  nome: string;
  descricao: string;
  escopo: ReceitaEscopo;
  passos: ReceitaPasso[];
  observacoes: string;
  criadaEm: string;
  atualizadaEm: string;
  usos: number;
  ultimoUso: string | null;
}

export const RECEITAS_COLLECTION = 'receitas';
export const RECEITAS_MAX_PESSOAIS = 50;
export const RECEITAS_MAX_EMPRESA = 100;
export const RECEITA_MAX_NOME = 80;
export const RECEITA_MAX_DESCRICAO = 500;
export const RECEITA_MAX_OBSERVACOES = 1000;
export const RECEITA_MAX_PASSOS = 8;
export const RECEITA_MAX_ARGS_BYTES = 8 * 1024;

/**
 * Lista BRANCA das ferramentas que um passo pode chamar: só consultas que montam relatório.
 * Nada de gravação, execução de rotina, ativador, deploy ou botão (nem que o nome pareça leitura):
 * uma receita é repetida sem a pessoa rever cada passo, então ela nunca pode mudar o ERP.
 * Espelhada no gateway (core/receitas.js) só para a recusa sair antes; a regra vale aqui.
 */
export const RECEITA_TOOLS: readonly string[] = Object.freeze([
  'mge_crud_find',
  'mge_crud_load_records',
  'mge_crud_resumir',
  'mge_relatorio_gerar',
  'mge_dbexplorer_query',
  'mge_consulta_produtos',
  'mge_kardex_gerar',
  'mge_dd_listar_tabelas',
  'mge_dd_listar_campos',
]);

const CONTROLE = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

/** Texto numa linha só, sem espaços repetidos. */
function umaLinha(v: unknown): string {
  return String(v ?? '').replace(CONTROLE, ' ').replace(/\s+/g, ' ').trim();
}

/** Texto com linhas: cada linha sem espaços repetidos e sem linhas em branco. */
function linhas(v: unknown): string {
  return String(v ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROLE, ' ')
    .split('\n')
    .map((l) => l.replace(/[ \t\f\v\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

export interface ReceitaInput {
  nome?: unknown;
  descricao?: unknown;
  escopo?: unknown;
  passos?: unknown;
  observacoes?: unknown;
}

export interface ReceitaNormalizada {
  nome: string;
  descricao: string;
  escopo: ReceitaEscopo;
  passos: ReceitaPasso[];
  observacoes: string;
}

/**
 * Limpa e valida a receita. Lança BadRequestException com mensagem clara (que nunca repete o dado
 * recusado) quando passa dos limites, usa ferramenta fora da lista branca ou tem dado sensível.
 */
export function normalizeReceita(raw: ReceitaInput): ReceitaNormalizada {
  const nome = umaLinha(raw.nome);
  const descricao = linhas(raw.descricao);
  const observacoes = linhas(raw.observacoes);
  const escopo = raw.escopo === undefined || raw.escopo === null ? 'pessoal' : raw.escopo;
  if (escopo !== 'pessoal' && escopo !== 'empresa') throw new BadRequestException('Relatório: o escopo é "pessoal" ou "empresa".');
  if (!nome) throw new BadRequestException('Relatório: informe o nome.');
  if (nome.length > RECEITA_MAX_NOME) throw new BadRequestException(`Relatório: o nome passa de ${RECEITA_MAX_NOME} caracteres.`);
  if (!descricao) throw new BadRequestException('Relatório: informe a descrição (quando usar este relatório).');
  if (descricao.length > RECEITA_MAX_DESCRICAO)
    throw new BadRequestException(`Relatório: a descrição passa de ${RECEITA_MAX_DESCRICAO} caracteres.`);
  if (observacoes.length > RECEITA_MAX_OBSERVACOES)
    throw new BadRequestException(`Relatório: as observações passam de ${RECEITA_MAX_OBSERVACOES} caracteres.`);
  for (const [campo, texto] of [['o nome', nome], ['a descrição', descricao], ['as observações', observacoes]] as const) {
    if (temSensivel(texto))
      throw new BadRequestException(
        `Relatório: ${campo} parece ter senha, token, e-mail, CPF, CNPJ ou telefone. Tire esse dado e salve de novo.`,
      );
  }

  if (!Array.isArray(raw.passos) || raw.passos.length === 0)
    throw new BadRequestException('Relatório: informe pelo menos um passo (ferramenta e argumentos).');
  if (raw.passos.length > RECEITA_MAX_PASSOS)
    throw new BadRequestException(`Relatório: no máximo ${RECEITA_MAX_PASSOS} passos.`);
  const passos = raw.passos.map((p: unknown, i: number): ReceitaPasso => {
    const n = i + 1;
    if (!isPlainObject(p)) throw new BadRequestException(`Relatório: o passo ${n} precisa de "tool" e "args".`);
    const tool = String(p.tool ?? '').trim();
    if (!RECEITA_TOOLS.includes(tool))
      throw new BadRequestException(
        `Relatório: o passo ${n} usa uma ferramenta que não pode entrar num relatório salvo. Só consultas: ${RECEITA_TOOLS.join(', ')}.`,
      );
    const args = p.args === undefined ? {} : p.args;
    if (!isPlainObject(args)) throw new BadRequestException(`Relatório: os argumentos do passo ${n} precisam ser um objeto JSON.`);
    let json: string;
    try {
      json = JSON.stringify(args);
    } catch {
      throw new BadRequestException(`Relatório: os argumentos do passo ${n} não são JSON válido.`);
    }
    if (Buffer.byteLength(json, 'utf8') > RECEITA_MAX_ARGS_BYTES)
      throw new BadRequestException(`Relatório: os argumentos do passo ${n} passam de 8 KB.`);
    if (temChaveDeAcesso(json))
      throw new BadRequestException(`Relatório: os argumentos do passo ${n} parecem ter um token ou chave de acesso. Tire esse dado e salve de novo.`);
    return { tool, args: JSON.parse(json) as Record<string, unknown> };
  });
  return { nome, descricao, escopo, passos, observacoes };
}

/** Chave de comparação do nome: sem acento e sem caixa. */
export const chaveDoNome = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
