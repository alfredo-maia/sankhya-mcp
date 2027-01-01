/** Medição de dados pessoais entregues à IA (core/lgpd-mask.js no gateway). Só categorias e números. */
export const CATEGORIAS = {
  comuns: ['CPF_CNPJ', 'NOME', 'EMAIL', 'TELEFONE', 'ENDERECO', 'SALARIO', 'OUTROS'],
  sensiveis: ['SAUDE', 'SINDICATO', 'RACA_ETNIA', 'RELIGIAO', 'BIOMETRIA', 'POLITICA'],
} as const;

export interface DadosMedidos {
  comuns: Record<string, number>;
  sensiveis: Record<string, number>;
  /** true = o resultado era grande demais e só o começo foi contado. */
  parcial?: true;
  /** true = a pessoa tem a permissão e recebeu os valores completos. */
  liberado?: true;
}

/** Aceita só categorias conhecidas e inteiros positivos: nenhum valor do ERP entra na auditoria. */
export function medidaLimpa(v: unknown): DadosMedidos | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const numeros = (g: keyof typeof CATEGORIAS) => {
    const src = (o[g] && typeof o[g] === 'object' ? o[g] : {}) as Record<string, unknown>;
    return Object.fromEntries(CATEGORIAS[g].flatMap((c) => (Number.isSafeInteger(src[c]) && (src[c] as number) > 0 ? [[c, src[c] as number]] : [])));
  };
  return { comuns: numeros('comuns'), sensiveis: numeros('sensiveis'), ...(o.parcial === true ? { parcial: true as const } : {}), ...(o.liberado === true ? { liberado: true as const } : {}) };
}

export interface ResumoDados {
  clientId: string | null;
  chamadasMedidas: number;
  comDadoPessoal: number;
  comDadoSensivel: number;
  /** Resultados grandes demais, contados só em parte: com algum aqui, zero não quer dizer ausência. */
  chamadasParciais: number;
  comuns: Record<string, number>;
  sensiveis: Record<string, number>;
}

/** Soma por empresa. Chamadas sem medição ficam fora. */
export function somarPorEmpresa(rows: { clientId: string | null; dadosPessoais?: DadosMedidos }[]): ResumoDados[] {
  const por = new Map<string | null, ResumoDados>();
  for (const { clientId, dadosPessoais: d } of rows) {
    if (!d) continue;
    const r = por.get(clientId) ?? { clientId, chamadasMedidas: 0, comDadoPessoal: 0, comDadoSensivel: 0, chamadasParciais: 0, comuns: {}, sensiveis: {} };
    por.set(clientId, r);
    r.chamadasMedidas++;
    if (d.parcial) r.chamadasParciais++;
    const sensivel = Object.keys(d.sensiveis).length > 0;
    if (sensivel) r.comDadoSensivel++;
    if (sensivel || Object.keys(d.comuns).length > 0) r.comDadoPessoal++;
    for (const g of ['comuns', 'sensiveis'] as const) for (const [k, n] of Object.entries(d[g])) r[g][k] = (r[g][k] ?? 0) + n;
  }
  return [...por.values()];
}
