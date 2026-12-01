/** Estado do vínculo: aguardando o código ser digitado, conectado ou sessão caída. */
export type WhatsappStatus = 'pending' | 'connected' | 'disconnected';

/**
 * Vínculo do usuário com o assistente no WhatsApp (um por usuário). O token de
 * agente é criado pelo portal (só leitura, escopo = empresas do vínculo) e fica
 * SEMPRE cifrado no cofre: o usuário nunca o vê; só o serviço `whatsapp` o recebe.
 */
export interface WhatsappLinkRecord {
  userId: string;
  clientIds: string[];
  /** Número com DDI, só dígitos (ex.: 5511912345678). */
  phone: string;
  /** Instância no Evolution (snkia-<id>). */
  instance: string;
  tokenId: string;
  tokenEnc: string;
  status: WhatsappStatus;
  createdAt: string;
  updatedAt: string;
  connectedAt: string | null;
  lastMessageAt?: string | null;
}

/** Visão para o próprio usuário: número mascarado, sem token nem instância. */
export interface WhatsappLinkPublic {
  phoneMasked: string;
  clientIds: string[];
  status: WhatsappStatus;
  createdAt: string;
  connectedAt: string | null;
  lastMessageAt: string | null;
}

/** Empresa em que o usuário pode ligar o assistente (concedida + recurso liberado). */
export interface WhatsappEligibleClient {
  id: string;
  name: string;
  environment: string;
}

/** O que o serviço `whatsapp` recebe por vínculo (API interna). */
export interface WhatsappServiceLink {
  instance: string;
  ownerNumber: string;
  ownerName: string;
  empresa: string;
  clientId: string | null;
  token: string;
  maxPerDay: number | null;
}

/** "5511912345678" -> "+55 11 9····-5678". */
export function maskPhone(phone: string): string {
  const d = phone.replace(/\D/g, '');
  if (d.length < 8) return '····';
  const ddi = d.slice(0, 2);
  const ddd = d.slice(2, 4);
  const rest = d.slice(4);
  return `+${ddi} ${ddd} ${rest.slice(0, 1)}····-${rest.slice(-4)}`;
}

export function toLinkPublic(r: WhatsappLinkRecord): WhatsappLinkPublic {
  return {
    phoneMasked: maskPhone(r.phone),
    clientIds: r.clientIds,
    status: r.status,
    createdAt: r.createdAt,
    connectedAt: r.connectedAt,
    lastMessageAt: r.lastMessageAt ?? null,
  };
}

/**
 * Normaliza o número digitado. Aceita com ou sem +55, com máscara.
 * Brasil: DDD (2) + 8 ou 9 dígitos. Devolve null se inválido.
 */
export function normalizePhone(input: string): string | null {
  let d = String(input ?? '').replace(/\D/g, '');
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  if (!/^55\d{10,11}$/.test(d)) return null;
  return d;
}
