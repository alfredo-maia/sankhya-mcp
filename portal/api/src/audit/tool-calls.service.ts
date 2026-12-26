import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import { DadosMedidos, medidaLimpa } from './dados-pessoais';

export const TOOL_CALLS = 'tool_calls';

/** Uma chamada de ferramenta feita por um agente (MCP) ou pelo assistente do WhatsApp. */
export interface ToolCallRecord {
  id: string;
  at: string;
  userId: string;
  tokenId: string;
  /** 'whatsapp' = token do assistente; 'mcp' = agente (token fixo ou login). */
  channel: 'mcp' | 'whatsapp';
  via: 'agent-token' | 'oauth';
  clientId: string | null;
  tool: string;
  outcome: 'ok' | 'erro' | 'recusa';
  /** Motivo curto da recusa ou do erro (sem dados do ERP). */
  detail: string | null;
  /** Argumentos (o que foi consultado), cifrados no cofre. */
  argsEnc: string | null;
  rows: number | null;
  ms: number | null;
  sessionId: string | null;
  /** Modo API Gateway: CODUSU de integração que executou a chamada (ausente em registros antigos). */
  integracaoCodUsu?: number | null;
  /** Observação da Central de Certificações (issue #161): o que seria filtrado; ausente = não observada. */
  certificacao?: CertificacaoObservada;
  /** Dados pessoais entregues à IA, em números; ausente = não medido. */
  dadosPessoais?: DadosMedidos;
}

/** Observar: filtraria, liberaria, nao-conferido. Aplicar: filtrada, recusada. Nos dois: sem-regra. */
const STATUS_CERTIFICACAO = ['filtraria', 'liberaria', 'sem-regra', 'nao-conferido', 'filtrada', 'recusada'] as const;
type StatusCertificacao = (typeof STATUS_CERTIFICACAO)[number];

/** Só nomes de tabelas e instâncias: nenhum código, valor ou linha do ERP. */
export interface CertificacaoObservada {
  status: StatusCertificacao;
  motivo?: string;
  versao?: string;
  codUsu?: number;
  ms?: number;
  tabelas?: { tabela: string; instancias: string[] }[];
}

/** Aceita só os campos conhecidos, com tamanho limitado. */
export function certificacaoLimpa(v: unknown): CertificacaoObservada | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  if (!STATUS_CERTIFICACAO.includes(o.status as StatusCertificacao)) return undefined;
  const texto = (x: unknown, n: number) => (typeof x === 'string' && x ? x.slice(0, n) : undefined);
  const inteiro = (x: unknown) => (Number.isInteger(x) && (x as number) >= 0 ? (x as number) : undefined);
  const out: CertificacaoObservada = { status: o.status as StatusCertificacao };
  const motivo = texto(o.motivo, 80);
  const versao = texto(o.versao, 20);
  const codUsu = inteiro(o.codUsu);
  const ms = inteiro(o.ms);
  if (motivo) out.motivo = motivo;
  if (versao) out.versao = versao;
  if (codUsu !== undefined) out.codUsu = codUsu;
  if (ms !== undefined) out.ms = ms;
  if (Array.isArray(o.tabelas)) {
    out.tabelas = o.tabelas.slice(0, 40).flatMap((x) => {
      const t = x as { tabela?: unknown; instancias?: unknown } | null;
      const tabela = texto(t?.tabela, 40);
      if (!tabela) return [];
      const instancias = Array.isArray(t?.instancias) ? t.instancias.slice(0, 20).flatMap((i) => texto(i, 60) ?? []) : [];
      return [{ tabela, instancias }];
    });
  }
  return out;
}

export interface ToolCallInput {
  userId: string;
  tokenId: string;
  channel: ToolCallRecord['channel'];
  via: ToolCallRecord['via'];
  clientId: string | null;
  tool: string;
  outcome: ToolCallRecord['outcome'];
  detail?: string | null;
  args?: unknown;
  rows?: number | null;
  ms?: number | null;
  sessionId?: string | null;
  integracaoCodUsu?: number | null;
  certificacao?: unknown;
  dadosPessoais?: unknown;
}

const MAX_ARGS = 4000;

/**
 * Auditoria por chamada de ferramenta: quem (usuário e token), em que empresa, qual
 * ferramenta, com que argumentos (cifrados), resultado e tempo. Só acréscimo.
 */
@Injectable()
export class ToolCallsService {
  constructor(
    private readonly store: StoreService,
    private readonly vault: VaultService,
  ) {}

  async record(input: ToolCallInput): Promise<ToolCallRecord> {
    let argsEnc: string | null = null;
    if (input.args !== undefined && input.args !== null) {
      const raw = JSON.stringify(input.args);
      argsEnc = this.vault.encrypt(raw.length > MAX_ARGS ? `${raw.slice(0, MAX_ARGS)}…` : raw);
    }
    const rec: ToolCallRecord = {
      id: randomUUID(),
      at: new Date().toISOString(),
      userId: input.userId,
      tokenId: input.tokenId,
      channel: input.channel,
      via: input.via,
      clientId: input.clientId,
      tool: String(input.tool).slice(0, 80),
      outcome: input.outcome,
      detail: input.detail ? String(input.detail).slice(0, 200) : null,
      argsEnc,
      rows: typeof input.rows === 'number' && Number.isFinite(input.rows) ? input.rows : null,
      ms: typeof input.ms === 'number' && Number.isFinite(input.ms) ? Math.round(input.ms) : null,
      sessionId: input.sessionId ? String(input.sessionId).slice(0, 80) : null,
      integracaoCodUsu: Number.isInteger(input.integracaoCodUsu) ? input.integracaoCodUsu : null,
    };
    const certificacao = certificacaoLimpa(input.certificacao);
    if (certificacao) rec.certificacao = certificacao;
    const dadosPessoais = medidaLimpa(input.dadosPessoais);
    if (dadosPessoais) rec.dadosPessoais = dadosPessoais;
    await this.store.append(TOOL_CALLS, rec);
    return rec;
  }

  /** Consulta para a auditoria: filtros por usuário/empresa e período. */
  query(q: { userIds?: string[]; clientIds?: string[]; channels?: string[]; from?: string; to?: string; limit?: number }): Promise<ToolCallRecord[]> {
    const filter: Record<string, string[]> = {};
    if (q.userIds) filter.userId = q.userIds;
    if (q.clientIds) filter.clientId = q.clientIds;
    if (q.channels) filter.channel = q.channels;
    return this.store.query<ToolCallRecord>(TOOL_CALLS, {
      in: filter,
      range: q.from || q.to ? { field: 'at', from: q.from, to: q.to } : undefined,
      limit: Math.min(Math.max(q.limit ?? 200, 1), 1000),
    });
  }

  /** Argumentos em claro (para quem pode ver a auditoria). */
  argsOf(rec: ToolCallRecord): unknown {
    if (!rec.argsEnc) return null;
    try {
      return JSON.parse(this.vault.decrypt(rec.argsEnc));
    } catch {
      return null;
    }
  }
}
