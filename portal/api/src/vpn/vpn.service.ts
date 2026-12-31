import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { eventoJunto } from '../audit/audit.service';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import {
  AgentTunnelState,
  TunnelStatus,
  VpnAgentDesired,
  VpnAgentEntry,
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

/** Quem está mudando a rede. `aprovacao`: o que ele muda só conecta depois de o administrador aprovar. */
export interface AutorDaVpn {
  id: string | null;
  aprovacao?: boolean;
}

const evento = (action: string, autor: AutorDaVpn, r: VpnNetworkRecord) =>
  eventoJunto({ actorUserId: autor.id, tokenId: null, clientId: null, action, result: 'ok', detail: `vpn=${r.label} gateway=${r.gateway}${r.pendente ? ' aguardando aprovação' : ''}` });

export interface AgentReport {
  networkId: string;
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
  /** Igual ao `versaoDaSenha` do cadastro a que esta senha pertence. */
  versao?: string;
}

const FINAL_STATES: AgentTunnelState[] = [
  'up',
  'auth_failed',
  'cert_mismatch',
  'unreachable',
  'route_conflict',
  'error',
];

const EMPTY_STATE: VpnStateRecord = { id: 'singleton', active: {}, agents: {} };

/**
 * Lê o documento de estado aceitando o formato antigo (uma VPN por vez:
 * activeNetworkId/requestedAt/agent), gravado antes da issue #121.
 */
function normalizeState(raw: any): VpnStateRecord {
  if (!raw) return { ...EMPTY_STATE, active: {}, agents: {} };
  if (raw.active && typeof raw.active === 'object') {
    return { id: 'singleton', active: { ...raw.active }, agents: { ...(raw.agents ?? {}) } };
  }
  const active: Record<string, string> = {};
  const agents: Record<string, VpnAgentEntry> = {};
  if (raw.activeNetworkId) {
    active[raw.activeNetworkId] = raw.requestedAt ?? new Date(0).toISOString();
    if (raw.agent?.networkId === raw.activeNetworkId) agents[raw.activeNetworkId] = raw.agent;
  }
  return { id: 'singleton', active, agents };
}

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

/** Sempre crescente: duas mudanças no mesmo milissegundo não podem ter a mesma versão. */
const versaoDepoisDe = (r: { updatedAt: string }) => new Date(Math.max(Date.now(), Date.parse(r.updatedAt) + 1 || 0)).toISOString();

/** Vai gravar algo da credencial? */
const trazSenha = (i: VpnCredentialInput) => !!i.username?.trim() || !!i.password || i.trustedCert !== undefined;

/** O cadastro e a senha ficam em coleções separadas: se o portal caiu entre as duas gravações, a senha não é a deste cadastro. */
const senhaIncompleta = (r: VpnNetworkRecord, s: VpnSecretRecord | undefined) => !!r.versaoDaSenha && r.versaoDaSenha !== s?.versao;

const SALVE_DE_NOVO = 'O último salvamento desta VPN não terminou. Edite a VPN e informe o usuário e a senha de novo.';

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

  async create(input: CreateVpnNetworkInput, autor: AutorDaVpn = { id: null }): Promise<VpnNetworkRecord> {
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
      createdBy: autor.id,
      deAdministrador: !!autor.aprovacao,
      pendente: !!autor.aprovacao,
      versaoDaSenha: trazSenha(input) ? now : undefined,
      createdAt: now,
      updatedAt: now,
    };
    await this.store.mutate<VpnNetworkRecord, true>(VPN, (rows) => ({
      rows: [...rows, rec],
      result: true,
      junto: evento('vpn.create', autor, rec),
    }));
    await this.saveCredential(rec.id, input, now);
    return rec;
  }

  async list(): Promise<VpnNetworkRecord[]> {
    return this.store.readAll<VpnNetworkRecord>(VPN);
  }

  async findRecord(id: string): Promise<VpnNetworkRecord | undefined> {
    const rows = await this.store.readAll<VpnNetworkRecord>(VPN);
    return rows.find((r) => r.id === id);
  }

  /**
   * Uma mudança por vez em cada rede: o cadastro e a senha ficam em coleções separadas, e uma aprovação
   * no meio da edição valeria para a senha que ainda não entrou.
   */
  private readonly filas = new Map<string, Promise<unknown>>();
  private naVez<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const minha = (this.filas.get(id) ?? Promise.resolve()).then(fn, fn);
    const fim: Promise<void> = minha.then(() => undefined, () => undefined).then(() => {
      if (this.filas.get(id) === fim) this.filas.delete(id);
    });
    this.filas.set(id, fim);
    return minha;
  }

  /** Muda para onde, ou com que senha, a VPN conecta? Religar conta: quem desligou foi o administrador. */
  private mudaConexao(atual: VpnNetworkRecord, novo: VpnNetworkRecord, input: UpdateVpnNetworkInput): boolean {
    return (
      novo.gateway !== atual.gateway || novo.type !== atual.type || novo.subnets.join() !== (atual.subnets ?? []).join() ||
      (novo.active && !atual.active) || !!input.username?.trim() || !!input.password || input.trustedCert !== undefined
    );
  }

  /** `versao`: o updatedAt que o administrador viu. */
  aprovar(id: string, versao: string, autor: AutorDaVpn): Promise<void> {
    return this.naVez(id, async () => {
      const senha = await this.readSecret(id);
      return this.store.mutate<VpnNetworkRecord, void>(VPN, (rows) => {
        const atual = rows.find((r) => r.id === id);
        if (!atual) throw new NotFoundException('rede VPN não encontrada');
        if (atual.updatedAt !== versao) throw new ConflictException('Esta VPN mudou depois que você abriu a tela. Confira os dados e aprove de novo.');
        if (senhaIncompleta(atual, senha)) throw new ConflictException(SALVE_DE_NOVO);
        const aprovada = { ...atual, pendente: false, updatedAt: versaoDepoisDe(atual) };
        return { rows: rows.map((r) => (r.id === id ? aprovada : r)), result: undefined, junto: evento('vpn.aprovar', autor, aprovada) };
      });
    });
  }

  update(id: string, input: UpdateVpnNetworkInput, autor: AutorDaVpn = { id: null }): Promise<VpnNetworkRecord> {
    return this.naVez(id, () => this.aplicar(id, input, autor));
  }

  private async aplicar(id: string, input: UpdateVpnNetworkInput, autor: AutorDaVpn): Promise<VpnNetworkRecord> {
    this.validate(input);
    const existing = await this.findRecord(id);
    if (!existing) throw new NotFoundException('rede VPN não encontrada');
    const trocaSenha = trazSenha(input);
    if (trocaSenha && !(input.username?.trim() && input.password) && senhaIncompleta(existing, await this.readSecret(id))) throw new BadRequestException(SALVE_DE_NOVO);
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
      updatedAt: versaoDepoisDe(existing),
    };
    const repete = !!autor.aprovacao && this.mudaConexao(existing, updated, input);
    if (repete) updated.pendente = true;
    if (trocaSenha) updated.versaoDaSenha = updated.updatedAt;
    await this.store.mutate<VpnNetworkRecord, true>(VPN, (rows) => {
      const idx = rows.findIndex((r) => r.id === id);
      if (idx < 0) throw new NotFoundException('rede VPN não encontrada');
      const next = [...rows];
      next[idx] = updated;
      return { rows: next, result: true, junto: evento('vpn.update', autor, updated) };
    });
    // Desabilitada ou aguardando aprovação não continua conectada, e cai antes de a senha nova entrar.
    if (updated.active === false || repete) await this.setActive(id, false);
    await this.saveCredential(id, input, updated.updatedAt);
    return updated;
  }

  remove(id: string, autor: AutorDaVpn = { id: null }): Promise<void> {
    return this.naVez(id, () => this.apagar(id, autor));
  }

  private async apagar(id: string, autor: AutorDaVpn): Promise<void> {
    const removed = await this.store.mutate<VpnNetworkRecord, boolean>(VPN, (rows) => {
      const alvo = rows.find((r) => r.id === id);
      return alvo ? { rows: rows.filter((r) => r !== alvo), result: true, junto: evento('vpn.remove', autor, alvo) } : { rows, result: false };
    });
    if (!removed) throw new NotFoundException('rede VPN não encontrada');
    await this.store.mutate<VpnSecretRecord, true>(SECRETS, (rows) => ({
      rows: rows.filter((r) => r.networkId !== id),
      result: true,
    }));
    await this.setActive(id, false);
  }

  // -------------------------------------------------------------- credencial

  /**
   * Grava a credencial da VPN cifrada. Campo vazio ou ausente mantém o valor
   * salvo (a senha é só de escrita: a tela nunca a recebe de volta).
   */
  private async saveCredential(networkId: string, input: VpnCredentialInput, versao: string): Promise<void> {
    const username = input.username?.trim();
    const password = input.password;
    const certGiven = input.trustedCert !== undefined;
    if (!trazSenha(input)) return;
    const now = new Date().toISOString();
    await this.store.mutate<VpnSecretRecord, true>(SECRETS, (rows) => {
      const idx = rows.findIndex((r) => r.networkId === networkId);
      const prev = idx >= 0 ? rows[idx] : undefined;
      const rec: VpnSecretRecord = {
        networkId,
        username: username ? this.vault.encrypt(username) : prev?.username ?? '',
        password: password ? this.vault.encrypt(password) : prev?.password ?? '',
        trustedCert: certGiven ? normalizeCert(input.trustedCert) : prev?.trustedCert ?? null,
        versao,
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

  // ------------------------------------------------------ redes ativas/estado

  async readState(): Promise<VpnStateRecord> {
    const rows = await this.store.readAll<VpnStateRecord>(STATE);
    return normalizeState(rows.find((r) => r.id === 'singleton'));
  }

  private async writeState(fn: (s: VpnStateRecord) => VpnStateRecord): Promise<VpnStateRecord> {
    return this.store.mutate<VpnStateRecord, VpnStateRecord>(STATE, (rows) => {
      const next = fn(normalizeState(rows.find((r) => r.id === 'singleton')));
      return { rows: [next], result: next };
    });
  }

  /**
   * Liga (com novo pedido, que faz o agente reiniciar aquele túnel) ou
   * desliga uma rede. As outras redes ativas não são tocadas.
   */
  private async setActive(networkId: string, on: boolean): Promise<VpnStateRecord> {
    return this.writeState((s) => {
      const active = { ...s.active };
      const agents = { ...s.agents };
      delete agents[networkId];
      if (on) active[networkId] = new Date().toISOString();
      else delete active[networkId];
      return { ...s, active, agents };
    });
  }

  /** Desconecta uma rede (ou todas, sem id); o agente derruba no próximo ciclo. */
  async disconnect(id?: string): Promise<void> {
    if (id) {
      if (!(await this.findRecord(id))) throw new NotFoundException('rede VPN não encontrada');
      await this.setActive(id, false);
      return;
    }
    await this.writeState(() => ({ id: 'singleton', active: {}, agents: {} }));
  }

  /**
   * "Testar": marca esta rede como ativa (o agente sobe ou reinicia o túnel
   * dela, sem derrubar os outros) e espera até ~30 s um estado final.
   * `reiniciar` false: com conexão já pedida, só devolve o estado, mesmo com o informe do agente atrasado.
   */
  async test(id: string, waitMs = TEST_WAIT_MS, reiniciar = true): Promise<VpnTestResult> {
    const rec = await this.findRecord(id);
    if (!rec) throw new NotFoundException('rede VPN não encontrada');
    if (rec.pendente) throw new BadRequestException('Esta VPN aguarda aprovação.');
    if (!rec.active) throw new BadRequestException('rede VPN desabilitada: habilite antes de testar');
    if (!VpnService.hasCredential(await this.readSecret(id))) {
      throw new BadRequestException('informe usuário e senha da VPN antes de testar');
    }
    const antes = await this.readState();
    const soInforma = !reiniciar && !!antes.active[id];
    const st = soInforma ? antes : await this.setActive(id, true);
    const requestedAt = Date.parse(st.active[id]);
    const started = Date.now();
    let cur = st;
    while (!soInforma && Date.now() - started < waitMs) {
      cur = await this.readState();
      const a = cur.agents[id];
      if (a && Date.parse(a.reportedAt) >= requestedAt && FINAL_STATES.includes(a.state)) break;
      await sleep(TEST_POLL_MS);
    }
    const status = this.statusFromState(rec, cur);
    const a = cur.agents[id] ?? null;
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
    if (!st.active[rec.id]) return 'inactive';
    const a = st.agents[rec.id];
    if (!a) return 'unknown';
    if (Date.now() - Date.parse(a.reportedAt) > AGENT_STALE_MS) return 'unknown';
    if (a.state === 'up') return 'up';
    if (a.state === 'connecting') return 'connecting';
    return 'down';
  }

  /** Rotas da rede, que só valem com ela conectada. */
  async rotasDe(id: string): Promise<{ conectada: boolean; rotas: string[] }> {
    const [rec, st] = await Promise.all([this.findRecord(id), this.readState()]);
    const conectada = !!rec && this.statusFromState(rec, st) === 'up';
    return { conectada, rotas: conectada ? st.agents[id]?.routes ?? [] : [] };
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
      const isActive = !!st.active[r.id];
      const a = isActive ? st.agents[r.id] ?? null : null;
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

  /** Redes que o agente deve manter conectadas (credencial em claro). */
  async desiredForAgent(): Promise<VpnAgentDesired[]> {
    const st = await this.readState();
    const [rows, secrets] = await Promise.all([
      this.list(),
      this.store.readAll<VpnSecretRecord>(SECRETS),
    ]);
    const out: VpnAgentDesired[] = [];
    for (const [id, requestedAt] of Object.entries(st.active)) {
      const rec = rows.find((r) => r.id === id);
      const sec = secrets.find((x) => x.networkId === id);
      if (!rec || !rec.active || rec.pendente || senhaIncompleta(rec, sec) || !VpnService.hasCredential(sec)) continue;
      const hp = parseHostPort(rec.gateway);
      if (!hp) continue;
      out.push({
        networkId: rec.id,
        label: rec.label,
        host: hp.host,
        port: hp.port,
        username: this.vault.decrypt(sec!.username),
        password: this.vault.decrypt(sec!.password),
        trustedCert: sec!.trustedCert,
        requestedAt,
      });
    }
    return out;
  }

  /** Grava o estado relatado pelo agente para uma rede (ignora rede inativa). */
  async reportFromAgent(r: AgentReport): Promise<void> {
    if (!r.networkId) return;
    await this.writeState((s) => {
      if (!s.active[r.networkId]) return s;
      return {
        ...s,
        agents: {
          ...s.agents,
          [r.networkId]: {
            networkId: r.networkId,
            state: r.state,
            lastError: r.lastError ? String(r.lastError).slice(0, 500) : null,
            routes: (r.routes ?? []).map(String).slice(0, 50),
            connectedAt: r.connectedAt ?? null,
            reportedAt: new Date().toISOString(),
          },
        },
      };
    });
  }
}
