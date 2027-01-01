import { friendlyError } from './errors';
// Cliente da API do portal. Em dev, o Vite faz proxy de /api -> NestJS.
const BASE = (import.meta.env.VITE_API_BASE as string) || '/api';
const TOKEN_KEY = 'smcp_jwt';

export type Role = 'admin' | 'gerente' | 'operador' | 'leitor';
import type { SecurityFeature } from './seguranca';
export type { SecurityFeature };
export type ApiType = 'legacy' | 'legacy_token' | 'gateway';

/** Nome do modo de acesso para a tela. */
export function apiTypeLabel(t: string): string {
  if (t === 'gateway') return 'API Gateway';
  if (t === 'legacy_token') return 'Legada + token do Gateway';
  return 'Legada';
}
export type Access = 'read' | 'write';

export interface UserPublic {
  id: string;
  username: string;
  name: string;
  email?: string;
  role: Role;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  /** 2FA configurado. */
  mfaEnabled?: boolean;
  /** Códigos de recuperação ainda não usados. */
  recoveryLeft?: number;
  /** Telefone do WhatsApp com DDI (5562991230496). */
  phone?: string | null;
  /** "Permite WhatsApp": consulta só leitura pelo número da empresa. */
  whatsappAllowed?: boolean;
  cargo?: Cargo | null;
  /** Superior imediato (id de usuário). */
  reportsTo?: string | null;
}

export type Cargo = 'diretor' | 'gerente' | 'supervisor' | 'usuario';
export const CARGO_LABEL: Record<Cargo, string> = {
  diretor: 'Diretor',
  gerente: 'Gerente',
  supervisor: 'Supervisor',
  usuario: 'Usuário',
};

export interface UserProfilePatch {
  name?: string;
  phone?: string | null;
  whatsappAllowed?: boolean;
  cargo?: Cargo | null;
  reportsTo?: string | null;
}

/** "5562991230496" → "+55 62 99123-0496". */
export function formatPhone(d: string | null | undefined): string {
  const n = String(d ?? '').replace(/\D/g, '');
  if (!/^55\d{10,11}$/.test(n)) return d ?? '';
  const local = n.slice(4);
  const cut = local.length - 4;
  return `+55 ${n.slice(2, 4)} ${local.slice(0, cut)}-${local.slice(cut)}`;
}

export interface LoginResult {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: UserPublic;
}

/** 1ª etapa do login: senha certa; falta configurar ('setup') ou digitar ('verify') o código. */
export interface LoginStep {
  mfa: 'setup' | 'verify';
  mfaToken: string;
  expiresIn: number;
}
export interface MfaSetup {
  secret: string;
  otpauthUrl: string;
  qrDataUrl: string;
}
export interface MfaEnabled extends LoginResult {
  recoveryCodes: string[];
}

/** Limites opcionais dos recursos opt-in (vazio/null = sem limite). */
export interface FeatureLimits {
  retentionDays?: number | null;
  briefingMaxChars?: number | null;
  recallLimit?: number | null;
}
/** Recurso de memória: ligado/desligado e sub-opções (só valem com `enabled`). */
export interface MemoryFeature {
  enabled: boolean;
  capture?: boolean;
  team?: boolean;
  briefing?: boolean;
  limits?: FeatureLimits | null;
}
export interface KnowledgeBaseFeature {
  enabled: boolean;
}
/** Assistente no WhatsApp (chat consigo mesmo, reativo, só leitura). */
export interface WhatsappFeature {
  enabled: boolean;
  /** Perguntas por dia por usuário; null = padrão do serviço (60). */
  maxPerDay?: number | null;
  /** Tabelas que o assistente não consulta ("TFP*" = prefixo); null = padrão do sistema. */
  blockedTables?: string[] | null;
  /** Dias que vale o login feito pelo link do WhatsApp (padrão 7). */
  loginValidityDays?: number | null;
  /** Memória de longo prazo por pessoa (opt-in). */
  memoria?: boolean;
  /** Dias que cada lembrança vale (padrão 90). */
  memoriaDias?: number | null;
  /** Relatórios em imagem e PDF pelo WhatsApp (opt-in). */
  graficos?: boolean;
}
/** Pedido de confirmação de acesso de uma rede nova (link do agente). */
export interface AccessChallenge {
  tokenName: string;
  tokenActive: boolean;
  network: string;
  ip: string;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
  status: 'pending' | 'approved' | 'blocked' | 'expired';
}
/** Rede de onde um token já foi usado. */
export interface CredentialNetwork {
  id: string;
  network: string;
  lastIp: string;
  lastUserAgent: string | null;
  firstSeen: string;
  lastSeen: string;
  approvedUntil: string;
  approvedBy: 'auto' | 'owner';
}
/** Identidade visual da página da empresa. */
export interface ClientBranding {
  displayName: string | null;
  primaryColor: string | null;
  logoDataUrl: string | null;
  iconDataUrl: string | null;
  source: string | null;
  updatedAt?: string;
}
/** Recursos opt-in por cliente. Ausente/null = tudo desligado. */
export interface FeaturesConfig {
  knowledgeBase?: KnowledgeBaseFeature | null;
  memory?: MemoryFeature | null;
  whatsapp?: WhatsappFeature | null;
  security?: SecurityFeature | null;
}

export type WhatsappStatus = 'pending' | 'connected' | 'disconnected';
export interface WhatsappLink {
  phoneMasked: string;
  clientIds: string[];
  status: WhatsappStatus;
  createdAt: string;
  connectedAt: string | null;
  lastMessageAt: string | null;
}
export interface MyWhatsapp {
  link: WhatsappLink | null;
  eligibleClients: { id: string; name: string; environment: string }[];
}
export interface WhatsappPairing {
  pairingCode: string | null;
  qr: string | null;
}
/** Página do link de login do WhatsApp (pública): empresas da pessoa, com a marca de cada uma. */
export interface WaLoginCompany {
  id: string;
  nome: string;
  environment: string;
  /** host:porta do Sankhya onde a pessoa entra (null = endereço não mostrado). */
  sankhya: string | null;
  primaryColor: string | null;
  logoDataUrl: string | null;
}
export interface WaLoginView {
  empresas: WaLoginCompany[];
  pessoa: string;
  telefone: string | null;
  /** 'portal' = confirmação depois do login no portal (MCP); os outros vêm do WhatsApp. */
  modo?: 'company' | 'personal' | 'portal';
}
export interface WaLoginDone {
  empresa: string;
  nomeUsu: string;
  codUsu: number;
  /** null na confirmação pelo portal (não vence). */
  expiresAt: string | null;
  modo?: 'company' | 'personal' | 'portal';
}
/** Usuário do Sankhya confirmado por empresa (vale para o MCP normal). */
export interface SankhyaStatus {
  pendentes: { id: string; nome: string }[];
  confirmadas: { id: string; nome: string; codUsu: number; nomeUsu: string }[];
}
/** Número de WhatsApp da empresa (Integrações): estado do pareamento e quem divide o chip. */
export interface WaNumberStatus {
  phone: string | null;
  status: 'pending' | 'connected' | 'disconnected' | null;
  connectedAt: string | null;
  sharedWith: string[];
}

/** Termo do glossário da empresa (ex.: "vendas" = TOPs 55, 97...). */
export interface GlossarioItem {
  termo: string;
  definicao: string;
}

/** Relatório salvo de uma empresa, como a aba "Relatórios salvos" mostra (sem passos nem observações). */
export interface ReceitaAdmin {
  id: string;
  nome: string;
  escopo: 'pessoal' | 'empresa';
  /** Usuário do portal que criou. */
  dono: string;
  usos: number;
  ultimoUso: string | null;
  atualizadaEm: string;
}

/** Limites do glossário (os mesmos do portal: clients/glossario.ts). */
export const GLOSSARIO_LIMITES = { termos: 40, termo: 60, definicao: 500, total: 6000 } as const;

export interface ClientPublic {
  id: string;
  name: string;
  environment: string;
  baseUrl: string;
  apiType: ApiType;
  /** Banco do ERP; o MCP precisa dele para gravar botão, evento e JAR. */
  databaseType?: 'oracle' | 'sqlserver' | null;
  active: boolean;
  vpnNetworkId?: string | null;
  relayActionId?: string | null;
  writeStrategy?: 'auto' | 'relay' | 'direct' | null;
  activator?: {
    actionId: string;
    moduleId: string;
    masterEntity: string;
    resourceId?: string | null;
    cluster: boolean;
    enabled: boolean;
    attempts?: 1 | 2;
    expectedNodes: string[];
    clusterInvalidation?: 'activate' | 'internal';
  } | null;
  /** Recursos opt-in (base de conhecimento, memória). Ausente/null = tudo desligado. */
  features?: FeaturesConfig | null;
  /** Site da empresa (fonte da identidade visual). */
  website?: string | null;
  branding?: ClientBranding | null;
  /** Endereço curto da página da empresa. */
  slug?: string | null;
  /** WhatsApp da empresa, com DDI. */
  whatsappNumber?: string | null;
  /** Glossário da empresa: definições de negócio para o assistente e o MCP. null = sem glossário. */
  glossario?: GlossarioItem[] | null;
  secretFields: string[];
  /** Cliente Especial: só o Master vê o cliente e a marca. */
  especial?: boolean;
  /** Quem cadastrou (só para o Master); null = o Master. */
  createdBy?: string | null;
  /** Só para o gerente: o acesso dele. */
  access?: Access;
  createdAt: string;
  updatedAt: string;
}

export interface LocateButtonResult {
  found: boolean;
  actionId?: string;
  moduleId?: string;
  nomeInstancia?: string;
  matches: number;
  detail: string;
}

/** Classes dos Botões de Ação do projeto (para o guia de instalação). */
export const ACTIVATOR_CLASSES = {
  McpRelayAction: 'br.com.dm.sankhya.mcp.McpRelayAction',
  ModuleActivationAction: 'br.com.dm.sankhya.mcp.ModuleActivationAction',
} as const;

export interface ActivatorInfo {
  version: string;
  fileName: string;
  sha256: string | null;
  bytes: number;
}

export interface TrainingEpisode {
  id: string;
  title: string;
  desc?: string;
  video?: string | null;
  durationSec?: number;
  status?: 'pronto' | 'planejado';
  kind?: 'video' | 'overview';
}
export interface TrainingCategory {
  id: string;
  title: string;
  episodes: TrainingEpisode[];
}
export interface TrainingManifest {
  categories: TrainingCategory[];
  updatedAt?: string;
}

export type VpnType = 'fortinet-ssl' | 'ipsec';
export type TunnelStatus = 'up' | 'connecting' | 'down' | 'inactive' | 'unknown';
export type AgentTunnelState =
  | 'idle'
  | 'connecting'
  | 'up'
  | 'auth_failed'
  | 'cert_mismatch'
  | 'unreachable'
  | 'route_conflict'
  | 'error';

export interface VpnNetwork {
  id: string;
  label: string;
  type: VpnType;
  gateway: string;
  subnets: string[];
  probeTarget?: string | null;
  active: boolean;
  notes?: string | null;
  /** Há usuário e senha salvos (a senha nunca volta da API). */
  hasCredential: boolean;
  /** Só para o gerente: false quando a VPN atende também empresa de fora do alcance dele. */
  podeDesconectar?: boolean;
  /** Só para o gerente: false na que atende também empresa de fora do alcance dele. */
  podeEditar?: boolean;
  /** Cadastrada ou mudada por gerente: só conecta depois que o administrador aprovar. */
  pendente?: boolean;
  /** Quem cadastrou (só o administrador vê). */
  createdBy?: string | null;
  /** Está entre as VPNs ativas (conectadas ou conectando). */
  isActive: boolean;
  status?: TunnelStatus;
  tunnelState?: AgentTunnelState | null;
  lastError?: string | null;
  /** Rotas que o FortiGate enviou (só da rede ativa). */
  routes?: string[];
  connectedAt?: string | null;
  /** ISO: quando a API calculou `status`. */
  checkedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface VpnTestResult {
  networkId: string;
  label: string;
  ok: boolean;
  status: TunnelStatus;
  tunnelState: AgentTunnelState | null;
  lastError: string | null;
  routes: string[];
  waitedMs: number;
}

export interface MyClient extends ClientPublic {
  access: Access;
}

export interface TestStep {
  name: string;
  ok: boolean;
  detail: string;
}

export type ToolAccess = 'read' | 'write' | 'local';
export type ToolStatus = 'ok' | 'fail' | 'skip';

export interface ToolReport {
  name: string;
  group: string;
  access: ToolAccess;
  status: ToolStatus;
  detail: string;
}

export interface TestSummary {
  total: number;
  ok: number;
  fail: number;
  skip: number;
  read: number;
  write: number;
}

export interface TestResult {
  ok: boolean;
  apiType: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  steps: TestStep[];
  tools: ToolReport[];
  summary: TestSummary;
}

export interface ClientTestRecord {
  id: string;
  clientId: string;
  at: string;
  ok: boolean;
  apiType: string;
  durationMs: number;
  result: TestResult;
}

export interface ClientToolSnapshot {
  clientId: string;
  updatedAt: string;
  apiType: string;
  ok: boolean;
  summary: TestSummary;
  tools: ToolReport[];
}

export interface TestHistory {
  snapshot: ClientToolSnapshot | null;
  history: ClientTestRecord[];
}

export interface OAuthPending {
  oauthClientId: string;
  clientName: string;
  scope: string;
}

export interface ApiLogEntry {
  id: string;
  at: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  userId: string | null;
  role: string | null;
  ip: string | null;
}

export interface AuditEvent {
  id: string;
  at: string;
  actorUserId: string | null;
  tokenId: string | null;
  clientId: string | null;
  action: string;
  result: 'ok' | 'denied' | 'error';
  detail?: string;
  /** Token identificado: nome dado pela pessoa (agente) ou nome do conector (OAuth). */
  token?: { kind: 'agent' | 'oauth'; name: string; readOnly: boolean } | null;
}

export interface AllTests {
  history: ClientTestRecord[];
  snapshots: ClientToolSnapshot[];
}

export interface RetentionInfo {
  days: number;
  cutoff: string;
  /** Dias de retenção da auditoria (eventos), maior que a do log de API. */
  auditDays?: number;
  /** Sem `apiLog` para o gerente. */
  counts: { apiLog?: number; audit: number; tests: number };
}

export interface ApiLogFilter {
  limit?: number;
  method?: string;
  status?: number;
  statusClass?: number;
  userId?: string;
  q?: string;
}

/** O que a pessoa recebe na conversa com a IA em um cliente; sem registro, nada. */
export interface PermissaoDados {
  userId: string;
  clientId: string;
  dadosPessoais: boolean;
  folha: boolean;
}

export interface GrantRecord {
  id: string;
  userId: string;
  clientId: string;
  access: Access;
  /** Quem concedeu; ausente = administrador. */
  grantedBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentTokenPublic {
  id: string;
  userId: string;
  name: string;
  clientIds: string[] | null;
  /** 'read' = token só de leitura (teto); null = segue a concessão. */
  maxAccess?: 'read' | null;
  expiresAt: string | null;
  active: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface CreatedToken {
  token: AgentTokenPublic;
  plaintext: string;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}
export function setToken(t: string | null): void {
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

// Sessão vencida (o token dura 12 h): quem cuida da tela é o AuthProvider. Sem este aviso, a tela
// seguia aberta e as chamadas seguintes saíam sem token.
let onExpired: (() => void) | null = null;
export function setOnSessionExpired(fn: (() => void) | null): void {
  onExpired = fn;
}
/** 401 numa chamada feita com `sent`. Se outra aba já entrou de novo, o token novo fica. */
function sessionRejected(sent: string | null): void {
  if (getToken() !== sent) return;
  setToken(null);
  onExpired?.();
}


// ─── aba Consultas (auditoria por chamada, com hierarquia) ───
export interface TeamMember {
  id: string;
  username: string;
  name: string;
  cargo: Cargo | null;
  reportsTo: string | null;
  self: boolean;
  active: boolean;
}
export interface ConsultasTeam {
  members: TeamMember[];
  empresas: { id: string; name: string; environment: string }[];
  admin: boolean;
}
export interface ConsultaRow {
  id: string;
  at: string;
  userId: string;
  userName: string;
  channel: 'mcp' | 'whatsapp';
  clientId: string | null;
  clientName: string | null;
  clientEnvironment: string | null;
  tool: string;
  outcome: 'ok' | 'erro' | 'recusa';
  detail: string | null;
  rows: number | null;
  ms: number | null;
  /** Modo API Gateway: CODUSU de integração que executou a chamada. */
  integracaoCodUsu?: number | null;
  args: unknown;
}
export interface ConsultasFilter {
  usuario?: string;
  empresa?: string;
  canal?: 'mcp' | 'whatsapp' | '';
  de?: string;
  ate?: string;
}

export async function req<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    // rede caiu, DNS, VPN: sem resposta nenhuma do portal
    throw new ApiError(0, friendlyError(0, null));
  }

  if (res.status === 401) sessionRejected(token);
  if (res.status === 204) return undefined as T;

  let data: any = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) throw new ApiError(res.status, friendlyError(res.status, data));
  return data as T;
}

/** Chamada pública: sem o token do portal e sem mexer na sessão de quem estiver logado. */
async function publicReq<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, friendlyError(0, null));
  }
  const text = await res.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) throw new ApiError(res.status, friendlyError(res.status, data));
  return data as T;
}

export const api = {
  consultasEquipe: () => req<ConsultasTeam>('GET', '/me/consultas/equipe'),
  consultas: (f: ConsultasFilter = {}, before?: string) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v) qs.set(k, String(v));
    // "ate" do filtro é o dia final; a página seguinte usa o cursor exato
    if (before) qs.set('ate', before);
    const q = qs.toString();
    return req<{ rows: ConsultaRow[]; nextBefore: string | null }>('GET', `/me/consultas${q ? `?${q}` : ''}`);
  },
  // auth
  login: (username: string, password: string) =>
    req<LoginStep>('POST', '/auth/login', { username, password }),
  mfaSetup: (mfaToken: string) => req<MfaSetup>('POST', '/auth/mfa/setup', { mfaToken }),
  mfaEnable: (mfaToken: string, code: string) =>
    req<MfaEnabled>('POST', '/auth/mfa/enable', { mfaToken, code }),
  mfaVerify: (mfaToken: string, input: { code?: string; recoveryCode?: string }) =>
    req<LoginResult>('POST', '/auth/mfa/verify', { mfaToken, ...input }),
  resetUserMfa: (id: string) => req<UserPublic>('POST', `/users/${id}/mfa/reset`),
  me: () => req<UserPublic>('GET', '/auth/me'),

  // users (admin)
  listUsers: () => req<UserPublic[]>('GET', '/users'),
  createUser: (dto: {
    username: string;
    password: string;
    role?: Role;
    name?: string;
    email?: string;
    phone?: string | null;
    whatsappAllowed?: boolean;
    cargo?: Cargo | null;
  }) => req<UserPublic>('POST', '/users', dto),
  setUserProfile: (id: string, patch: UserProfilePatch) =>
    req<UserPublic>('PATCH', `/users/${id}/profile`, patch),
  setUserActive: (id: string, active: boolean) =>
    req<UserPublic>('PATCH', `/users/${id}/active`, { active }),
  /** `de`: o perfil que a tela mostrava; se já mudou, o portal recusa (409). */
  setUserRole: (id: string, role: Role, de: Role) => req<UserPublic>('PATCH', `/users/${id}/role`, { role, de }),
  setUserPassword: (id: string, password: string) =>
    req<void>('PATCH', `/users/${id}/password`, { password }),
  deleteUser: (id: string) => req<void>('DELETE', `/users/${id}`),

  // clients (admin)
  listClients: () => req<ClientPublic[]>('GET', '/clients'),
  createClient: (dto: Record<string, unknown>) =>
    req<ClientPublic>('POST', '/clients', dto),
  suggestBranding: (id: string, website?: string) =>
    req<ClientBranding & { warnings: string[] }>('POST', `/clients/${id}/branding/suggest`, website ? { website } : {}),
  updateClient: (id: string, dto: Record<string, unknown>) =>
    req<ClientPublic>('PATCH', `/clients/${id}`, dto),
  deleteClient: (id: string) => req<void>('DELETE', `/clients/${id}`),
  locateButton: (body: {
    className: 'McpRelayAction' | 'ModuleActivationAction';
    clientId?: string;
    baseUrl?: string;
    erpUser?: string;
    erpPassword?: string;
  }) => req<LocateButtonResult>('POST', '/clients/locate-button', body),
  listReceitas: (clientId: string) => req<ReceitaAdmin[]>('GET', `/clients/${clientId}/receitas`),
  deleteReceita: (clientId: string, id: string) =>
    req<{ apagada: true }>('DELETE', `/clients/${clientId}/receitas/${id}`),
  testClient: (id: string) => req<TestResult>('POST', `/clients/${id}/test`),
  clientTests: (id: string) => req<TestHistory>('GET', `/clients/${id}/tests`),

  // grants (admin)
  createGrant: (userId: string, clientId: string, access: Access) =>
    req<GrantRecord>('POST', '/grants', { userId, clientId, access }),
  listGrants: () => req<GrantRecord[]>('GET', '/grants'),
  listGrantsByClient: (clientId: string) =>
    req<GrantRecord[]>('GET', `/grants/client/${clientId}`),
  listGrantsByUser: (userId: string) =>
    req<GrantRecord[]>('GET', `/grants/user/${userId}`),
  permissoesDados: (userId: string) => req<PermissaoDados[]>('GET', `/grants/user/${userId}/dados`),
  salvarPermissaoDados: (userId: string, clientId: string, p: { dadosPessoais: boolean; folha: boolean }) =>
    req<PermissaoDados>('PUT', `/grants/user/${userId}/dados/${clientId}`, p),
  deleteGrant: (id: string) => req<void>('DELETE', `/grants/${id}`),

  // oauth (consentimento do conector)
  oauthPending: (requestId: string) =>
    req<OAuthPending>(
      'GET',
      `/oauth/authorize/pending?request_id=${encodeURIComponent(requestId)}`,
    ),
  oauthDecision: (
    requestId: string,
    clientId: string,
    approve: boolean,
    allClients = false,
    access: 'read' | 'write' = 'write',
  ) =>
    req<{ redirectTo: string }>('POST', '/oauth/authorize/decision', {
      requestId,
      clientId,
      allClients,
      approve,
      access,
    }),

  // me
  myClients: () => req<MyClient[]>('GET', '/me/clients'),
  listTokens: () => req<AgentTokenPublic[]>('GET', '/me/tokens'),
  createTokenForMe: (dto: {
    name: string;
    clientIds?: string[];
    expiresInDays?: number;
    access?: 'read' | 'write';
  }) => req<CreatedToken>('POST', '/me/tokens', dto),
  revokeToken: (id: string) => req<void>('DELETE', `/me/tokens/${id}`),

  // acesso de rede nova (F5): link de confirmação e redes conhecidas dos tokens
  accessChallenge: (id: string) =>
    req<AccessChallenge>('GET', `/me/access/challenges/${encodeURIComponent(id)}`),
  approveAccess: (id: string) =>
    req<{ network: string; approvedUntil: string }>('POST', `/me/access/challenges/${encodeURIComponent(id)}/approve`),
  blockAccess: (id: string) =>
    req<{ revoked: true }>('POST', `/me/access/challenges/${encodeURIComponent(id)}/block`),
  tokenNetworks: (tokenId: string) =>
    req<CredentialNetwork[]>('GET', `/me/access/tokens/${encodeURIComponent(tokenId)}/networks`),
  forgetNetwork: (id: string) => req<void>('DELETE', `/me/access/networks/${encodeURIComponent(id)}`),

  // assistente no WhatsApp (vínculo do próprio usuário)
  myWhatsapp: () => req<MyWhatsapp>('GET', '/me/whatsapp'),
  linkWhatsapp: (dto: { phone: string; clientIds: string[] }) =>
    req<WhatsappPairing & { link: WhatsappLink }>('POST', '/me/whatsapp', dto),
  whatsappCode: () => req<WhatsappPairing>('POST', '/me/whatsapp/code'),
  whatsappQr: () => req<{ qr: string | null; connected: boolean }>('POST', '/me/whatsapp/qr'),
  unlinkWhatsapp: () => req<void>('DELETE', '/me/whatsapp'),
  // número de WhatsApp da empresa (admin)
  waNumber: (clientId: string) => req<WaNumberStatus>('GET', `/clients/${encodeURIComponent(clientId)}/whatsapp-number`),
  waNumberPair: (clientId: string) => req<WhatsappPairing>('POST', `/clients/${encodeURIComponent(clientId)}/whatsapp-number/pair`),
  waNumberQr: (clientId: string) =>
    req<{ qr: string | null; connected: boolean }>('POST', `/clients/${encodeURIComponent(clientId)}/whatsapp-number/qr`),

  // link de login enviado no WhatsApp (página pública, sem sessão do portal)
  sankhyaStatus: () => req<SankhyaStatus>('GET', '/me/sankhya'),
  sankhyaLink: (clientIds?: string[]) => req<{ entrar: string }>('POST', '/me/sankhya/link', { clientIds }),
  waLoginView: (id: string) => publicReq<WaLoginView>('GET', `/public/wa-login/${encodeURIComponent(id)}`),
  waLogin: (id: string, dto: { clientId: string; login: string; password: string }) =>
    publicReq<WaLoginDone>('POST', `/public/wa-login/${encodeURIComponent(id)}`, dto),

  // segurança / auditoria (admin)
  apiLog: (f: ApiLogFilter = {}) => {
    const qs = new URLSearchParams();
    if (f.limit) qs.set('limit', String(f.limit));
    if (f.method) qs.set('method', f.method);
    if (f.status) qs.set('status', String(f.status));
    if (f.statusClass) qs.set('statusClass', String(f.statusClass));
    if (f.userId) qs.set('userId', f.userId);
    if (f.q) qs.set('q', f.q);
    const s = qs.toString();
    return req<ApiLogEntry[]>('GET', `/audit/api-log${s ? `?${s}` : ''}`);
  },
  auditEvents: (limit = 200) =>
    req<AuditEvent[]>('GET', `/audit/events?limit=${limit}`),
  allTests: (limit = 300) =>
    req<AllTests>('GET', `/audit/tests?limit=${limit}`),
  retentionInfo: () => req<RetentionInfo>('GET', '/audit/retention'),

  // ativador (JAR servido pelo próprio portal, sem GitHub)
  activatorInfo: () => req<ActivatorInfo>('GET', '/activator/info'),
  // baixa o JAR autenticado (Bearer) e dispara o download no navegador.
  downloadActivatorJar: async (): Promise<void> => {
    const headers: Record<string, string> = {};
    const token = getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(`${BASE}/activator/download`, { headers });
    if (res.status === 401) sessionRejected(token);
    if (!res.ok)
      throw new ApiError(
        res.status,
        res.status === 404 ? 'O JAR do ativador não está disponível no servidor.' : friendlyError(res.status, null),
      );
    const blob = await res.blob();
    const cd = res.headers.get('Content-Disposition') || '';
    const m = /filename="?([^"]+)"?/.exec(cd);
    const name = m ? m[1] : 'dm-mcp-module-activator.jar';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  // treinamentos
  trainingManifest: () => req<TrainingManifest>('GET', '/trainings/manifest'),
  // baixa o vídeo autenticado (com Bearer) e devolve uma object URL p/ o <video>.
  trainingMediaUrl: async (file: string): Promise<string> => {
    const headers: Record<string, string> = {};
    const token = getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(`${BASE}/trainings/media/${encodeURIComponent(file)}`, { headers });
    if (res.status === 401) sessionRejected(token);
    if (!res.ok)
      throw new ApiError(
        res.status,
        res.status === 404 ? 'Este vídeo ainda não está disponível.' : friendlyError(res.status, null),
      );
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  // redes VPN (admin)
  listVpn: () => req<VpnNetwork[]>('GET', '/vpn-networks'),
  createVpn: (dto: Record<string, unknown>) =>
    req<VpnNetwork>('POST', '/vpn-networks', dto),
  updateVpn: (id: string, dto: Record<string, unknown>) =>
    req<VpnNetwork>('PATCH', `/vpn-networks/${id}`, dto),
  /** `versao`: o updatedAt que a tela mostrava; se a rede já mudou, o portal recusa (409). */
  aprovarVpn: (id: string, versao: string) => req<VpnNetwork>('POST', `/vpn-networks/${id}/aprovar`, { versao }),
  deleteVpn: (id: string) => req<void>('DELETE', `/vpn-networks/${id}`),
  testVpn: (id: string) => req<VpnTestResult>('POST', `/vpn-networks/${id}/test`),
  disconnectVpn: (id: string) => req<void>('POST', `/vpn-networks/${id}/disconnect`),
  vpnStatus: (id: string) =>
    req<{ status: TunnelStatus }>('GET', `/vpn-networks/${id}/status`),
};
