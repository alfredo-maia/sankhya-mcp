import type { ConsultasFilter } from './api';

/** Quanto dado pessoal o MCP entregou à IA numa empresa. Só números (docs/lgpd.md). */
export interface ResumoDados {
  clientId: string | null;
  clientName: string | null;
  chamadasMedidas: number;
  comDadoPessoal: number;
  comDadoSensivel: number;
  /** Resultados grandes demais, contados só em parte. */
  chamadasParciais: number;
  comuns: Record<string, number>;
  sensiveis: Record<string, number>;
}
export interface RespostaDados {
  empresas: ResumoDados[];
  chamadasLidas: number;
  /** O período tem mais chamadas do que o resumo soma: só as mais recentes entraram. */
  haMais: boolean;
}

const NOMES: Record<string, string> = {
  CPF_CNPJ: 'CPF ou CNPJ',
  NOME: 'Nome',
  EMAIL: 'E-mail',
  TELEFONE: 'Telefone',
  ENDERECO: 'Endereço',
  SALARIO: 'Salário',
  OUTROS: 'Outros dados pessoais',
  SAUDE: 'Saúde',
  SINDICATO: 'Sindicato',
  RACA_ETNIA: 'Raça ou etnia',
  RELIGIAO: 'Religião',
  BIOMETRIA: 'Biometria',
  POLITICA: 'Política',
};

export interface LinhaDados {
  id: string;
  nome: string;
  sensivel: boolean;
  total: number;
}

/** Categorias com valor, sensíveis primeiro e, em cada grupo, da maior para a menor. */
export function linhas(r: ResumoDados): LinhaDados[] {
  const grupo = (g: Record<string, number>, sensivel: boolean) =>
    Object.entries(g)
      .filter(([, total]) => total > 0)
      .map(([id, total]) => ({ id, nome: NOMES[id] ?? id, sensivel, total }))
      .sort((a, b) => b.total - a.total);
  return [...grupo(r.sensiveis, true), ...grupo(r.comuns, false)];
}

/** Percentual sem esconder o que existe: nunca 0% com algum caso, nem 100% faltando um. */
export function percentual(parte: number, total: number): string {
  if (!total || !parte) return '0%';
  if (parte >= total) return '100%';
  const p = (parte / total) * 100;
  return p < 1 ? 'menos de 1%' : `${Math.min(99, Math.round(p))}%`;
}

export type Periodo = '1' | '7' | '30';

/** Filtro das últimas 24 horas, 7 ou 30 dias. */
export function filtro(empresa: string, dias: Periodo, agora = Date.now()): ConsultasFilter {
  return { empresa, de: new Date(agora - Number(dias) * 86_400_000).toISOString() };
}
