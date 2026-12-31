import type { FeaturesConfig } from './api';

/** Horas do login do agente quando a empresa não escolhe; igual a DEFAULT_SESSION_HOURS do portal. */
export const SESSAO_PADRAO_HORAS = 12;


/** Segurança de acesso da empresa. */
export interface SecurityFeature {
  /** Horas que um login de agente (OAuth) vale; null = SESSAO_PADRAO_HORAS. */
  sessionHours?: number | null;
  /** true = recusa token fixo (smcp_); só agentes conectados por login. */
  oauthOnly?: boolean;
  /** false = desliga a trava de permissões do Sankhya no MCP normal; ausente = ligada. */
  erpPermissions?: boolean;
  /** 'observar' = anota na auditoria o que a Central de Certificações filtraria; ausente = desligada. */
  centralCertificacao?: 'desligada' | 'observar' | 'aplicar';
  /** 'observar' = conta os dados pessoais entregues à IA; ausente = desligada. */
  dadosPessoais?: 'desligada' | 'observar';
  /** Troca CPF, telefone, e-mail, endereço e salário por [protegido]; ausente = desligada. */
  mascararDados?: boolean;
  /** Não entrega dado sensível à IA; ausente = desligado. */
  bloquearSensiveis?: boolean;
  /** false = senhas, tokens e chaves do ERP podem chegar à IA; ausente = protegidos. Só o Master muda. */
  protegerSegredos?: boolean;
}

/** Campos de segurança no formulário da empresa (Integrações). */
export interface SegurancaForm {
  /** Horas da sessão por login; vazio = SESSAO_PADRAO_HORAS. */
  secSessionHours: string;
  secOauthOnly: boolean;
  secErpPermissions: boolean;
  secCentral: 'desligada' | 'observar' | 'aplicar';
  /** Medição de dados pessoais entregues à IA. */
  secDados: boolean;
  secMascarar: boolean;
  secBloquear: boolean;
  secSegredos: boolean;
}

export const dadosLigados = (f: FeaturesConfig | null | undefined) => f?.security?.dadosPessoais === 'observar';

export function segurancaDoCadastro(f: FeaturesConfig | null | undefined): SegurancaForm {
  const x = f?.security;
  return {
    secSessionHours: x?.sessionHours == null ? '' : String(x.sessionHours),
    secOauthOnly: x?.oauthOnly ?? false,
    secErpPermissions: x?.erpPermissions !== false,
    secCentral: x?.centralCertificacao ?? 'desligada',
    secDados: dadosLigados(f),
    secMascarar: x?.mascararDados === true,
    secBloquear: x?.bloquearSensiveis === true,
    secSegredos: x?.protegerSegredos !== false,
  };
}

export function segurancaParaSalvar(form: SegurancaForm): SecurityFeature {
  const horas = form.secSessionHours.trim();
  return {
    sessionHours: horas && Number.isFinite(Number(horas)) ? Number(horas) : null,
    oauthOnly: form.secOauthOnly,
    erpPermissions: form.secErpPermissions,
    centralCertificacao: form.secCentral,
    // sempre explícito: ausente, a API mantém o que estava e não daria para desligar
    dadosPessoais: form.secDados ? 'observar' : 'desligada',
    mascararDados: form.secMascarar,
    bloquearSensiveis: form.secBloquear,
    protegerSegredos: form.secSegredos,
  };
}
