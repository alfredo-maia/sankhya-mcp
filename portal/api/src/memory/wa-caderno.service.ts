import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { ClientsService } from '../clients/clients.service';
import { StoreService } from '../store/store.service';
import { WaLoginService } from '../wa-login/wa-login.service';

export const WA_CADERNO = 'wa_caderno';
/** Caminhos por empresa; cheio, sai o menos usado. */
export const WA_CADERNO_MAX = 20;
export const WA_CADERNO_CAMPOS = 8;
export const CADERNO_NOME = /^[A-Za-z_]\w{0,59}$/;
export const CADERNO_CAMPO = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*){0,3}(?::(?:dia|mes|ano))?$/;
export type CadernoMotivo = 'subconsulta' | 'campo';

export interface CadernoCaminho { entidade: string; filtrar: string[]; agrupar: string[]; somar: string[]; motivo: CadernoMotivo }
export interface CadernoItem extends CadernoCaminho { id: string; usos: number; criadoEm: string; ultimoUso: string }
interface CadernoRecord extends CadernoItem { clientId: string }
interface Quem { instance: string; phone: string; empresa: string }

const chave = (c: CadernoCaminho) => JSON.stringify([c.entidade, c.filtrar, c.agrupar, c.somar]).toUpperCase();
const publico = ({ clientId: _c, ...item }: CadernoRecord): CadernoItem => item;

/**
 * Caderno de aprendizados da empresa: campos de consulta que funcionaram depois de outro caminho
 * falhar. Compartilhado entre as pessoas da empresa, por isso só aceita nomes de entidade e campo (o
 * DTO recusa texto livre). A empresa sai da sessão da pessoa no portal. Mesmo opt-in da memória.
 */
@Injectable()
export class WaCadernoService {
  constructor(
    private readonly wa: WaLoginService,
    private readonly clients: ClientsService,
    private readonly store: StoreService,
    private readonly audit: AuditService,
  ) {}

  private async escopo(q: Quem) {
    const who = await this.wa.speaker({ instance: q.instance, phone: q.phone });
    if (!who || who.clientId !== q.empresa) return null; // trocou de empresa no meio
    const w = (await this.clients.findRecord(who.clientId)) ?? null;
    return w?.active && w.features?.whatsapp?.enabled === true && w.features?.whatsapp?.memoria === true ? who : null;
  }

  private async daEmpresa(clientId: string): Promise<CadernoItem[]> {
    return (await this.store.readAll<CadernoRecord>(WA_CADERNO)).filter((r) => r.clientId === clientId)
      .sort((a, b) => b.usos - a.usos || b.ultimoUso.localeCompare(a.ultimoUso)).map(publico);
  }

  private trilha(actorUserId: string, clientId: string, action: string, id: string) {
    return this.audit.log({ actorUserId, tokenId: null, clientId, action, result: 'ok', detail: `id=${id}` });
  }

  async ler(q: Quem): Promise<{ itens: CadernoItem[] }> {
    const s = await this.escopo(q);
    return { itens: s ? await this.daEmpresa(s.clientId) : [] };
  }

  async anotar(q: Quem, c: CadernoCaminho): Promise<{ gravado: boolean; novo: boolean }> {
    const s = await this.escopo(q);
    if (!s) return { gravado: false, novo: false };
    const agora = new Date().toISOString();
    const r = await this.store.mutate<CadernoRecord, { id: string; novo: boolean }>(WA_CADERNO, (rows) => {
      const igual = rows.find((x) => x.clientId === s.clientId && chave(x) === chave(c));
      if (igual) {
        return { rows: rows.map((x) => (x === igual ? { ...x, usos: x.usos + 1, ultimoUso: agora } : x)), result: { id: igual.id, novo: false } };
      }
      const item: CadernoRecord = {
        id: randomUUID(), clientId: s.clientId, entidade: c.entidade, filtrar: c.filtrar, agrupar: c.agrupar, somar: c.somar,
        motivo: c.motivo, usos: 0, criadoEm: agora, ultimoUso: agora,
      };
      const minhas = rows.filter((x) => x.clientId === s.clientId).sort((a, b) => b.usos - a.usos || b.ultimoUso.localeCompare(a.ultimoUso));
      const saem = new Set(minhas.slice(WA_CADERNO_MAX - 1).map((x) => x.id));
      return { rows: [...rows.filter((x) => !saem.has(x.id)), item], result: { id: item.id, novo: true } };
    });
    if (r.novo) await this.trilha(s.userId, s.clientId, 'wa.caderno.anotar', r.id);
    return { gravado: true, novo: r.novo };
  }

  private tirar(clientId: string, id: string): Promise<boolean> {
    return this.store.mutate<CadernoRecord, boolean>(WA_CADERNO, (rows) => {
      const fica = rows.filter((x) => !(x.id === id && x.clientId === clientId));
      return { rows: fica, result: fica.length !== rows.length };
    });
  }

  /** O caminho deixou de funcionar. */
  async descartar(q: Quem, id: string): Promise<{ apagado: boolean }> {
    const s = await this.escopo(q);
    if (!s) return { apagado: false };
    const apagado = await this.tirar(s.clientId, id);
    if (apagado) await this.trilha(s.userId, s.clientId, 'wa.caderno.descartar', id);
    return { apagado };
  }

  listarDaEmpresa(clientId: string): Promise<CadernoItem[]> {
    return this.daEmpresa(clientId);
  }

  async apagarDaEmpresa(actorId: string, clientId: string, id: string): Promise<{ apagado: true }> {
    if (!(await this.tirar(clientId, id))) throw new NotFoundException('aprendizado não encontrado');
    await this.trilha(actorId, clientId, 'wa.caderno.apagar', id);
    return { apagado: true };
  }
}
