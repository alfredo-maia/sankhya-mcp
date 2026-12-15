import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import {
  AgentTunnelState,
  TunnelStatus,
  VpnAgentDesired,
  VpnNetworkPublic,
  VpnNetworkRecord,
  VpnStateRecord,
  VpnType,
  isVpnType,
} from './vpn.types';

const VPN = 'vpn_networks';
const SECRETS = 'vpn_secrets';
const STATE = 'vpn_state';

/** Relato do agente mais velho que isto não vale mais como estado atual. */
const AGENT_STALE_MS = 30_000;
/** Quanto o "Testar" espera o agente chegar a um estado final. */
const TEST_WAIT_MS = 30_000;
const TEST_POLL_MS = 500;

export interface VpnCredentialInput {
  username?: string;
  password?: string;
  trustedCert?: string | null;
}

export interface CreateVpnNetworkInput extends VpnCredentialInput {
  label: string;
  type: VpnType;
  gateway: string;
  subnets?: string[];
  probeTarget?: string | null;
  notes?: string | null;
}

export type UpdateVpnNetworkInput = Partial<CreateVpnNetworkInput> & {
  active?: boolean;
};

export interface AgentReport {
  networkId: string | null;
  state: AgentTunnelState;
  lastError?: string | null;
  routes?: string[];
  connectedAt?: string | null;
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

interface VpnSecretRecord {
  networkId: string;
  username: string; // cifrado
  password: string; // cifrado
  trustedCert: string | null; // em claro (é o hash público do certificado)
  updatedAt: string;
}

const FINAL_STATES: AgentTunnelState[] = [
  'up',
  'auth_failed',
  'cert_mismatch',
  'unreachable',
  'error',
];

export function parseHostPort(hp: string): { host: string; port: number } | null {
  const s = String(hp || '').trim();
  const colon = s.lastIndexOf(':');
  if (colon <= 0) return null;
  const host = s.slice(0, colon);
  const port = Number(s.slice(colon + 1));
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port };
}

/** Hash do certificado como o openfortivpn imprime (SHA-256 em hex). */
function normalizeCert(v: string | null | undefined): string | null {
  const s = String(v ?? '').trim().toLowerCase().replace(/:/g, '');
  return s || null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

@Injectable()
export class VpnService {
  constructor(
    private readonly store: StoreService,
    private readonly vault: VaultService,
  ) {}

  // ---------------------------------------------------------------- cadastro

  private validate(input: Partial<CreateVpnNetworkInput>): void {
    if (input.type !== undefined && !isVpnType(input.type)) {
      throw new BadRequestException(`type inválido: ${String(input.type)}`);
    }
    if (input.gateway !== undefined && !parseHostPort(input.gateway)) {
      throw new BadRequestException('gateway deve ser host:porta (ex.: vpn.cliente.com:443)');
    }
    if (input.subnets !== undefined) {
      if (!Array.isArray(input.subnets)) {
        throw new BadRequestException('subnets deve ser uma lista de CIDR IPv4');
      }
      for (const c of input.subnets) {
        if (!/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(String(c).trim())) {
          throw new BadRequestException(`subnet inválida (use CIDR IPv4): ${c}`);
        }
      }
    }
    if (input.probeTarget != null && input.probeTarget !== '' && !parseHostPort(input.probeTarget)) {
      throw new BadRequestException('probeTarget deve ser host:porta');
    }
    const cert = normalizeCert(input.trustedCert);
    if (cert && !/^[0-9a-f]{64}$/.test(cert)) {
      throw new BadRequestException(
        'trustedCert deve ser o SHA-256 do certificado (64 caracteres hex), como o openfortivpn mostra',
      );
    }
  }

  async create(input: CreateVpnNetworkInput): Promise<VpnNetworkRecord> {
    this.validate(input);
    if (!input.label?.trim()) throw new BadRequestException('label obrigatório');
    const now = new Date().toISOString();
    const rec: VpnNetworkRecord = {
      id: randomUUID(),
      label: input.label.trim(),
      type: input.type,
      gateway: input.gateway.trim(),
      subnets: (input.subnets ?? []).map((s) => s.trim()).filter(Boolean),
      probeTarget: input.probeTarget?.trim() || null,
      active: true,
      notes: input.notes?.trim() || null,
      createdAt: now,
      updatedAt: now,
    };
    await this.store.mutate<VpnNetworkRecord, true>(VPN, (rows) => ({
      rows: [...rows, rec],
      result: true,
    }));
    await this.saveCredential(rec.id, input);
    return rec;
  }

  async list(): Promise<VpnNetworkRecord[]> {
    return this.store.readAll<VpnNetworkRecord>(VPN);
  }

  async findRecord(id: string): Promise<VpnNetworkRecord | undefined> {
    const rows = await this.store.readAll<VpnNetworkRecord>(VPN);
    return rows.find((r) => r.id === id);
  }

  async update(id: string, input: UpdateVpnNetworkInput): Promise<VpnNetworkRecord> {
    this.validate(input);
    const existing = await this.findRecord(id);
    if (!existing) throw new NotFoundException('rede VPN não encontrada');
    const updated: VpnNetworkRecord = {
      ...existing,
      label: input.label?.trim() ?? existing.label,
      type: input.type ?? existing.type,
      gateway: input.gateway?.trim() ?? existing.gateway,
      subnets:
        input.subnets === undefined
          ? existing.subnets ?? []
          : input.subnets.map((s) => s.trim()).filter(Boolean),
      probeTarget:
        input.probeTarget === undefined
          ? existing.probeTarget
          : input.probeTarget?.trim() || null,
      active: input.active ?? existing.active,
      notes: input.notes === undefined ? existing.notes : input.notes?.trim() || null,
      updatedAt: new Date().toISOString(),
    };
    await this.store.mutate<VpnNetworkRecord, true>(VPN, (rows) => {
      const idx = rows.findIndex((r) => r.id === id);
      if (idx < 0) throw new NotFoundException('rede VPN não encontrada');
      const next = [...rows];
      next[idx] = updated;
      return { rows: next, result: true };
    });
    await this.saveCredential(id, input);
    // Cadastro desabilitado não pode continuar conectado.
    if (updated.active === false) {
      const st = await this.readState();
      if (st.activeNetworkId === id) await this.setActive(null);
    }
    return updated;
  }

  async remove(id: string): Promise<void> {
    const removed = await this.store.mutate<VpnNetworkRecord, boolean>(VPN, (rows) => {
      const next = rows.filter((r) => r.id !== id);
      return { rows: next, result: next.length !== rows.length };
    });
    if (!removed) throw new NotFoundException('rede VPN não encontrada');
    await this.store.mutate<VpnSecretRecord, true>(SECRETS, (rows) => ({
      rows: rows.filter((r) => r.networkId !== id),
      result: true,
    }));
    const st = await this.readState();
    if (st.activeNetworkId === id) await this.setActive(null);
  }

  // -------------------------------------------------------------- credencial

  /**
   * Grava a credencial da VPN cifrada. Campo vazio ou ausente mantém o valor
   * salvo (a senha é só de escrita: a tela nunca a recebe de volta).
   */
  private async saveCredential(networkId: string, input: VpnCredentialInput): Promise<void> {
    const username = input.username?.trim();
    const password = input.password;
    const certGiven = input.trustedCert !== undefined;
    if (!username && !password && !certGiven) return;
    const now = new Date().toISOString();
    await this.store.mutate<VpnSecretRecord, true>(SECRETS, (rows) => {
      const idx = rows.findIndex((r) => r.networkId === networkId);
      const prev = idx >= 0 ? rows[idx] : undefined;
      const rec: VpnSecretRecord = {
        networkId,
        username: username ? this.vault.encrypt(username) : prev?.username ?? '',
        password: password ? this.vault.encrypt(password) : prev?.password ?? '',
        trustedCert: certGiven ? normalizeCert(input.trustedCert) : prev?.trustedCert ?? null,
        updatedAt: now,
      };
      const next = [...rows];
      if (idx >= 0) next[idx] = rec;
      else next.push(rec);
      return { rows: next, result: true };
    });
  }

  private async readSecret(networkId: string): Promise<VpnSecretRecord | undefined> {
    const rows = await this.store.readAll<VpnSecretRecord>(SECRETS);
    return rows.find((r) => r.networkId === networkId);
  }

  private static hasCredential(s: VpnSecretRecord | undefined): boolean {
    return !!(s && s.username && s.password);
  }

  // ------------------------------------------------------- rede ativa/estado

  async readState(): Promise<VpnStateRecord> {
    const rows = await this.store.readAll<VpnStateRecord>(STATE);
    return (
      rows.find((r) => r.id === 'singleton') ?? {
        id: 'singleton',
        activeNetworkId: null,
        requestedAt: null,
        agent: null,
      }
    );
  }

  private async writeState(fn: (s: VpnStateRecord) => VpnStateRecord): Promise<VpnStateRecord> {
    return this.store.mutate<VpnStateRecord, VpnStateRecord>(STATE, (rows) => {
      const cur =
        rows.find((r) => r.id === 'singleton') ?? {
          id: 'singleton' as const,
          activeNetworkId: null,
          requestedAt: null,
          agent: null,
        };
      const next = fn(cur);
      return { rows: [next], result: next };
    });
  }

  private async setActive(networkId: string | null): Promise<VpnStateRecord> {
    return this.writeState((s) => ({
      ...s,
      activeNetworkId: networkId,
      requestedAt: new Date().toISOString(),
    }));
  }

  /** Desconecta a VPN ativa (o agente derruba o túnel no próximo ciclo). */
  async disconnect(): Promise<void> {
    await this.setActive(null);
  }

  /**
   * "Testar": torna esta rede a ativa (o agente derruba qualquer túnel e sobe
   * este) e espera até ~30 s o agente relatar um estado final.
   */
  async test(id: string, waitMs = TEST_WAIT_MS): Promise<VpnTestResult> {
    const rec = await this.findRecord(id);
    if (!rec) throw new NotFoundException('rede VPN não encontrada');
    if (!rec.active) throw new BadRequestException('rede VPN desabilitada: habilite antes de testar');
    if (!VpnService.hasCredential(await this.readSecret(id))) {
      throw new BadRequestException('informe usuário e senha da VPN antes de testar');
    }
    const st = await this.setActive(id);
    const requestedAt = Date.parse(st.requestedAt!);
    const started = Date.now();
    let cur = st;
    while (Date.now() - started < waitMs) {
      cur = await this.readState();
      const a = cur.agent;
      if (
        a &&
        a.networkId === id &&
        Date.parse(a.reportedAt) >= requestedAt &&
        FINAL_STATES.includes(a.state)
      ) {
        break;
      }
      await sleep(TEST_POLL_MS);
    }
    const status = this.statusFromState(rec, cur);
    const a = cur.agent && cur.agent.networkId === id ? cur.agent : null;
    return {
      networkId: id,
      label: rec.label,
      ok: status === 'up',
      status,
      tunnelState: a?.state ?? null,
      lastError:
        a?.lastError ??
        (a ? null : 'o serviço vpn-agent não respondeu (verifique se ele está rodando)'),
      routes: a?.routes ?? [],
      waitedMs: Date.now() - started,
    };
  }

  private statusFromState(rec: VpnNetworkRecord, st: VpnStateRecord): TunnelStatus {
    if (st.activeNetworkId !== rec.id) return 'inactive';
    const a = st.agent;
    if (!a || a.networkId !== rec.id) return 'unknown';
    if (Date.now() - Date.parse(a.reportedAt) > AGENT_STALE_MS) return 'unknown';
    if (a.state === 'up') return 'up';
    if (a.state === 'connecting') return 'connecting';
    return 'down';
  }

  async status(id: string): Promise<TunnelStatus> {
    const rec = await this.findRecord(id);
    if (!rec) throw new NotFoundException('rede VPN não encontrada');
    return this.statusOf(rec);
  }

  async statusOf(rec: VpnNetworkRecord): Promise<TunnelStatus> {
    return this.statusFromState(rec, await this.readState());
  }

  async listPublicWithStatus(): Promise<VpnNetworkPublic[]> {
    const [rows, st, secrets] = await Promise.all([
      this.list(),
      this.readState(),
      this.store.readAll<VpnSecretRecord>(SECRETS),
    ]);
    const checkedAt = new Date().toISOString();
    return rows.map((r) => {
      const isActive = st.activeNetworkId === r.id;
      const a = isActive && st.agent?.networkId === r.id ? st.agent : null;
      return {
        ...r,
        subnets: r.subnets ?? [],
        hasCredential: VpnService.hasCredential(secrets.find((s) => s.networkId === r.id)),
        isActive,
        status: this.statusFromState(r, st),
        tunnelState: a?.state ?? null,
        lastError: a?.lastError ?? null,
        routes: a?.routes ?? [],
        connectedAt: a?.connectedAt ?? null,
        checkedAt,
      };
    });
  }

  // ------------------------------------------------------------ vpn-agent

  /** O que o agente deve conectar agora (credencial em claro), ou null. */
  async desiredForAgent(): Promise<VpnAgentDesired | null> {
    const st = await this.readState();
    if (!st.activeNetworkId) return null;
    const rec = await this.findRecord(st.activeNetworkId);
    const sec = await this.readSecret(st.activeNetworkId);
    if (!rec || !rec.active || !VpnService.hasCredential(sec)) return null;
    const hp = parseHostPort(rec.gateway);
    if (!hp) return null;
    return {
      networkId: rec.id,
      label: rec.label,
      host: hp.host,
      port: hp.port,
      username: this.vault.decrypt(sec!.username),
      password: this.vault.decrypt(sec!.password),
      trustedCert: sec!.trustedCert,
      requestedAt: st.requestedAt,
    };
  }

  /** Grava o estado relatado pelo agente. */
  async reportFromAgent(r: AgentReport): Promise<void> {
    await this.writeState((s) => ({
      ...s,
      agent: {
        networkId: r.networkId ?? null,
        state: r.state,
        lastError: r.lastError ? String(r.lastError).slice(0, 500) : null,
        routes: (r.routes ?? []).map(String).slice(0, 50),
        connectedAt: r.connectedAt ?? null,
        reportedAt: new Date().toISOString(),
      },
    }));
  }
}
