// Modelo de "rede VPN" — entidade própria (não por cliente), vinculada aos
// clientes por `vpnNetworkId`. Várias VPNs podem ficar conectadas (issue #121):
// o admin clica em Testar numa rede, o portal a marca como ativa e o serviço
// vpn-agent (openfortivpn no host) sobe um túnel para ela, sem derrubar os
// outros. As rotas da LAN vêm do próprio FortiGate (por isso `subnets` é
// opcional); se as rotas de um túnel novo se sobrepõem às de um que já está de
// pé, o agente derruba o novo (estado `route_conflict`). A
// credencial da VPN fica cifrada no cofre (coleção `vpn_secrets`) e só sai
// decifrada para o vpn-agent, pela API interna.

export type VpnType = 'fortinet-ssl' | 'ipsec';
export const VPN_TYPES: VpnType[] = ['fortinet-ssl', 'ipsec'];

export function isVpnType(v: unknown): v is VpnType {
  return typeof v === 'string' && (VPN_TYPES as string[]).includes(v);
}

/** Metadado persistido de uma rede VPN (coleção `vpn_networks`). */
export interface VpnNetworkRecord {
  id: string;
  label: string; // nome curto ex.: "social-lan"
  type: VpnType;
  gateway: string; // host:porta público do FortiGate (ex.: vpn.cliente.com:443)
  subnets: string[]; // opcional (pode ser []): as rotas vêm do FortiGate
  probeTarget?: string | null; // opcional: host:porta DENTRO da LAN p/ conferir alcance
  active: boolean; // cadastro habilitado (não confundir com a rede ATIVA no túnel)
  notes?: string | null;
  /** Quem cadastrou. Ausente = administrador. */
  createdBy?: string | null;
  /** Cadastrada por quem era Administrador na hora: o perfil do autor pode mudar depois. Ausente = Master. */
  deAdministrador?: boolean;
  /** Cadastrada ou mudada por gerente e ainda não aprovada pelo administrador: não conecta. */
  pendente?: boolean;
  /** Versão da senha que vale para este cadastro. Se a gravada é outra, o salvamento parou no meio: não conecta. */
  versaoDaSenha?: string;
  createdAt: string;
  updatedAt: string;
}

/** Estado do túnel informado pelo vpn-agent. */
export type AgentTunnelState =
  | 'idle' // nenhuma rede pedida, nada conectado
  | 'connecting'
  | 'up'
  | 'auth_failed' // usuário/senha recusados (parou de tentar)
  | 'cert_mismatch' // certificado do gateway diferente do cadastrado
  | 'unreachable' // gateway não responde
  | 'route_conflict' // rotas sobrepostas às de outra VPN conectada (parou)
  | 'error';

export const AGENT_TUNNEL_STATES: AgentTunnelState[] = [
  'idle',
  'connecting',
  'up',
  'auth_failed',
  'cert_mismatch',
  'unreachable',
  'route_conflict',
  'error',
];

/**
 * Status de uma rede na visão do portal:
 * - inactive: a rede não está ativa (ninguém pediu para conectá-la);
 * - up/connecting/down: está ativa, conforme o último relato do agente;
 * - unknown: está ativa, mas o agente não relatou nada recente.
 */
export type TunnelStatus = 'up' | 'connecting' | 'down' | 'inactive' | 'unknown';

/** Relato do agente sobre o túnel de uma rede. */
export interface VpnAgentEntry {
  networkId: string;
  state: AgentTunnelState;
  lastError: string | null;
  routes: string[];
  connectedAt: string | null;
  reportedAt: string;
}

/**
 * Documento único (coleção `vpn_state`): redes ativas (id → quando o admin
 * pediu, em Testar) e o último relato do agente por rede.
 */
export interface VpnStateRecord {
  id: 'singleton';
  active: Record<string, string>;
  agents: Record<string, VpnAgentEntry>;
}

/** Visão pública: sem segredo; só diz se há credencial. */
export interface VpnNetworkPublic extends VpnNetworkRecord {
  hasCredential: boolean;
  isActive: boolean; // está entre as redes ativas
  status?: TunnelStatus;
  tunnelState?: AgentTunnelState | null; // detalhe do agente (só p/ ativa)
  lastError?: string | null;
  routes?: string[];
  connectedAt?: string | null;
  checkedAt?: string; // ISO: quando o status foi calculado
}

/** O que o vpn-agent recebe para conectar (credencial em claro). */
export interface VpnAgentDesired {
  networkId: string;
  label: string;
  host: string;
  port: number;
  username: string;
  password: string;
  trustedCert: string | null;
  requestedAt: string;
}

// ---- utilitários de CIDR IPv4 (sem dependência externa) ----

function ipv4ToInt(ip: string): number | null {
  const m = ip.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1, 5).map((n) => Number(n));
  if (parts.some((n) => n < 0 || n > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

/** True se `ip` (host sem porta) cai em `cidr` (ex.: "192.168.100.0/24"). */
export function ipInCidr(ip: string, cidr: string): boolean {
  const [net, bitsRaw] = cidr.trim().split('/');
  const bits = Number(bitsRaw);
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const ipInt = ipv4ToInt(ip);
  const netInt = ipv4ToInt(net);
  if (ipInt === null || netInt === null) return false;
  if (bits === 0) return true;
  const mask = (0xffffffff << (32 - bits)) >>> 0;
  return (ipInt & mask) === (netInt & mask);
}

/** Extrai só o host (sem porta) de um host[:porta] ou de uma URL. */
export function hostOf(hostOrUrl: string): string {
  let h = String(hostOrUrl || '').trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(h)) {
    try {
      h = new URL(h).hostname;
    } catch {
      /* cai no split abaixo */
    }
  }
  // remove porta de "host:porta" (não mexe em IPv6 porque só tratamos IPv4/LAN)
  const colon = h.lastIndexOf(':');
  if (colon > 0 && /^\d+$/.test(h.slice(colon + 1))) h = h.slice(0, colon);
  return h;
}

/** Decide se um host (IP literal) pertence a alguma subnet da rede. */
export function networkCoversHost(net: VpnNetworkRecord, host: string): boolean {
  return (net.subnets || []).some((c) => ipInCidr(host, c));
}

/** Intervalo [início, fim] de endereços de um CIDR IPv4, ou null se inválido. */
export function cidrRange(cidr: string): [number, number] | null {
  const [netStr, bitsRaw] = cidr.trim().split('/');
  const bits = Number(bitsRaw);
  const netInt = ipv4ToInt(netStr);
  if (netInt === null || !Number.isInteger(bits) || bits < 0 || bits > 32) {
    return null;
  }
  const size = bits === 0 ? 0x100000000 : 2 ** (32 - bits);
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  const start = (netInt & mask) >>> 0;
  return [start, start + size - 1];
}

/** True se dois CIDRs IPv4 compartilham ao menos um endereço (se sobrepõem). */
export function cidrsOverlap(a: string, b: string): boolean {
  const ra = cidrRange(a);
  const rb = cidrRange(b);
  if (!ra || !rb) return false;
  return ra[0] <= rb[1] && rb[0] <= ra[1];
}
