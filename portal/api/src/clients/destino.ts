import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { lookup } from 'dns/promises';
import { BlockList, isIP } from 'net';
import { networkInterfaces } from 'os';
import { ipInCidr } from '../vpn/vpn.types';
import { isBlockedIp } from './branding/safe-fetch';

/** A máquina e o DNS, trocáveis nos testes. */
export const redeLocal = {
  /** Redes em que o próprio portal está. */
  faixas: (): string[] => Object.values(networkInterfaces()).flatMap((l) => l ?? []).map((i) => i.cidr).filter((c): c is string => !!c),
  resolver: async (nome: string): Promise<string[]> => (await lookup(nome, { all: true })).map((a) => a.address),
};

/** Redes de empresa: só se chega nelas por uma VPN. */
const INTERNAS = new BlockList();
for (const [rede, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['100.64.0.0', 10]] as [string, number][]) INTERNAS.addSubnet(rede, bits);

const PROPRIO = 'Este endereço é do próprio servidor do portal ou não é acessível de fora. Informe o endereço do Sankhya da empresa.';

/** VPN do cliente: as rotas valem só com ela conectada. */
export interface RedeDoCliente {
  conectada: boolean;
  rotas: string[];
}

/** Endereços do servidor do portal na internet. Sem conseguir saber quais são, não há como conferir: recusa. */
async function publicosDoPortal(): Promise<string[]> {
  let ips: string[] = [];
  try {
    ips = await redeLocal.resolver(new URL(process.env.PORTAL_PUBLIC_URL ?? '').hostname);
  } catch { /* sem o endereço configurado ou sem DNS: recusa abaixo */ }
  if (ips.length === 0) throw new ServiceUnavailableException('Não consegui conferir este endereço agora. Tente de novo em instantes.');
  return ips;
}

function recusaDoIp(ip: string, publicos: string[], vpn: RedeDoCliente | null): string | null {
  if (publicos.includes(ip)) return PROPRIO;
  // IPv6: só internet. As outras faixas incluem o IPv4 disfarçado (::ffff:a.b.c.d, 64:ff9b::, 2002::)
  if (isIP(ip) === 6) return /^[23]/.test(ip) && !ip.startsWith('2002:') && !isBlockedIp(ip) ? null : PROPRIO;
  if (redeLocal.faixas().some((f) => ipInCidr(ip, f))) return PROPRIO;
  if (!INTERNAS.check(ip)) return isBlockedIp(ip) ? PROPRIO : null;
  if (!vpn) return 'Este endereço é de rede interna: escolha a VPN da empresa no cadastro do cliente.';
  if (!vpn.conectada) return 'Este endereço é de rede interna, e a VPN do cliente não está conectada. Conecte a VPN e tente de novo.';
  return vpn.rotas.some((r) => ipInCidr(ip, r)) ? null : 'A VPN do cliente não alcança este endereço. Confira o endereço e a VPN.';
}

/**
 * Confere para onde o portal vai mandar a senha, quando quem definiu o endereço foi o gerente
 * (docs/specs/206-perfil-gerente-vpn.md, AC-03). Todos os IPs do nome precisam passar.
 */
export async function conferirDestino(alvo: string, vpn: RedeDoCliente | null): Promise<void> {
  let url: URL;
  try {
    url = new URL(alvo.trim());
  } catch {
    throw new BadRequestException('Endereço inválido: use http:// ou https://.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new BadRequestException('Endereço inválido: use http:// ou https://.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if ((process.env.PORTAL_ENDERECOS_LIBERADOS ?? '').split(',').map((h) => h.trim()).filter(Boolean).includes(host)) return;
  const ips = isIP(host) ? [host] : await redeLocal.resolver(host).catch(() => [] as string[]);
  if (ips.length === 0) throw new BadRequestException(`Não encontrei o endereço ${host}. Confira se está escrito certo.`);
  const publicos = await publicosDoPortal();
  for (const ip of ips) {
    const recusa = recusaDoIp(ip, publicos, vpn);
    if (recusa) throw new BadRequestException(recusa);
  }
}
