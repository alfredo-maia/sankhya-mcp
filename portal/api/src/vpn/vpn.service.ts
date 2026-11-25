import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import net from 'node:net';
import { StoreService } from '../store/store.service';
import {
  TunnelStatus,
  VpnNetworkPublic,
  VpnNetworkRecord,
  VpnType,
  cidrsOverlap,
  hostOf,
  isVpnType,
  networkCoversHost,
} from './vpn.types';

const VPN = 'vpn_networks';

export interface CreateVpnNetworkInput {
  label: string;
  type: VpnType;
  gateway: string;
  subnets: string[];
  probeTarget?: string | null;
  notes?: string | null;
}

export type UpdateVpnNetworkInput = Partial<CreateVpnNetworkInput> & {
  active?: boolean;
};

/** Faz um connect TCP curto; devolve se abriu o socket (prova de alcance). */
function tcpOpen(host: string, port: number, timeoutMs = 4000): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    try {
      sock.connect(port, host);
    } catch {
      finish(false);
    }
  });
}

function parseHostPort(hp: string): { host: string; port: number } | null {
  const s = String(hp || '').trim();
  const colon = s.lastIndexOf(':');
  if (colon <= 0) return null;
  const host = s.slice(0, colon);
  const port = Number(s.slice(colon + 1));
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port };
}

@Injectable()
export class VpnService {
  constructor(private readonly store: StoreService) {}

  private validate(input: Partial<CreateVpnNetworkInput>): void {
    if (input.type !== undefined && !isVpnType(input.type)) {
      throw new BadRequestException(`type inválido: ${String(input.type)}`);
    }
    if (input.gateway !== undefined && !parseHostPort(input.gateway)) {
      throw new BadRequestException('gateway deve ser host:porta (ex.: vpn.cliente.com:443)');
    }
    if (input.subnets !== undefined) {
      if (!Array.isArray(input.subnets) || input.subnets.length === 0) {
        throw new BadRequestException('informe ao menos uma subnet (CIDR IPv4)');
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
  }

  /**
   * Garante que as subnets não colidem com as de OUTRA rede já cadastrada: o
   * host tem uma só tabela de rotas, então faixas iguais não são distinguíveis
   * (o tráfego iria para um único túnel). Isto bloqueia o erro no cadastro.
   */
  private async assertNoOverlap(
    subnets: string[],
    excludeId?: string,
  ): Promise<void> {
    const others = (await this.list()).filter((n) => n.id !== excludeId);
    for (const s of subnets) {
      for (const o of others) {
        for (const os of o.subnets || []) {
          if (cidrsOverlap(s, os)) {
            throw new BadRequestException(
              `subnet ${s} sobrepõe a rede "${o.label}" (${os}). ` +
                'O roteamento do host não distingue faixas iguais — use CIDRs distintos.',
            );
          }
        }
      }
    }
  }

  async create(input: CreateVpnNetworkInput): Promise<VpnNetworkRecord> {
    this.validate(input);
    if (!input.label?.trim()) throw new BadRequestException('label obrigatório');
    await this.assertNoOverlap(input.subnets.map((s) => s.trim()));
    const now = new Date().toISOString();
    const rec: VpnNetworkRecord = {
      id: randomUUID(),
      label: input.label.trim(),
      type: input.type,
      gateway: input.gateway.trim(),
      subnets: input.subnets.map((s) => s.trim()),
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
    const nextSubnets = input.subnets?.map((s) => s.trim()) ?? existing.subnets;
    await this.assertNoOverlap(nextSubnets, id);
    const updated: VpnNetworkRecord = {
      ...existing,
      label: input.label?.trim() ?? existing.label,
      type: input.type ?? existing.type,
      gateway: input.gateway?.trim() ?? existing.gateway,
      subnets: nextSubnets,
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
    return updated;
  }

  async remove(id: string): Promise<void> {
    const removed = await this.store.mutate<VpnNetworkRecord, boolean>(VPN, (rows) => {
      const next = rows.filter((r) => r.id !== id);
      return { rows: next, result: next.length !== rows.length };
    });
    if (!removed) throw new NotFoundException('rede VPN não encontrada');
  }

  /**
   * Status do túnel: TCP connect no probeTarget (host DENTRO da LAN). Se abrir,
   * o túnel está de pé a partir deste container; se não, está 'down'. Sem
   * probeTarget configurado, 'unknown'.
   */
  async status(id: string): Promise<TunnelStatus> {
    const rec = await this.findRecord(id);
    if (!rec) throw new NotFoundException('rede VPN não encontrada');
    return this.statusOf(rec);
  }

  async statusOf(rec: VpnNetworkRecord): Promise<TunnelStatus> {
    const hp = rec.probeTarget ? parseHostPort(rec.probeTarget) : null;
    if (!hp) return 'unknown';
    const ok = await tcpOpen(hp.host, hp.port);
    return ok ? 'up' : 'down';
  }

  async listPublicWithStatus(): Promise<VpnNetworkPublic[]> {
    const rows = await this.list();
    return Promise.all(
      rows.map(async (r) => {
        const status = await this.statusOf(r);
        return { ...r, status, checkedAt: new Date().toISOString() };
      }),
    );
  }

  /** Rede VPN cujo conjunto de subnets cobre o host (IP literal) do baseUrl. */
  async networkForHost(host: string): Promise<VpnNetworkRecord | undefined> {
    const rows = await this.list();
    return rows.find((r) => networkCoversHost(r, host));
  }

  /** Dado o baseUrl de um cliente, devolve a rede VPN exigida (por subnet). */
  async requiredForBaseUrl(baseUrl: string): Promise<VpnNetworkRecord | undefined> {
    return this.networkForHost(hostOf(baseUrl));
  }
}
