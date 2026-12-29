// Apoio dos testes das telas: o portal de mentira responde como o servidor real responde a cada perfil.
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { api, type ClientPublic, type GrantRecord, type UserPublic, type VpnNetwork } from '../api';

const AGORA = '2026-12-29T12:00:00.000Z';
export const pessoa = (id: string, role: UserPublic['role'], mais: Partial<UserPublic> = {}): UserPublic => ({
  id, username: id, name: id, role, active: true, mfaEnabled: true, createdAt: AGORA, updatedAt: AGORA, ...mais,
});
export const cliente = (id: string, mais: Partial<ClientPublic> = {}): ClientPublic => ({
  id, name: `Empresa ${id}`, environment: 'teste', baseUrl: `http://${id}.exemplo.com`, apiType: 'legacy', databaseType: 'oracle',
  active: true, secretFields: ['erpUser', 'erpPassword'], createdAt: AGORA, updatedAt: AGORA, ...mais,
});
export const acesso = (userId: string, clientId: string, mais: Partial<GrantRecord> = {}): GrantRecord => ({
  id: `${userId}-${clientId}`, userId, clientId, access: 'read', createdAt: AGORA, updatedAt: AGORA, ...mais,
});
export const rede = (id: string, mais: Partial<VpnNetwork> = {}): VpnNetwork => ({
  id, label: id, type: 'fortinet-ssl', gateway: 'vpn.exemplo.com:443', subnets: [], active: true, hasCredential: true,
  isActive: true, status: 'up', createdAt: AGORA, updatedAt: AGORA, ...mais,
});

export function portal(d: { usuarios?: UserPublic[]; clientes?: ClientPublic[]; acessos?: GrantRecord[]; redes?: VpnNetwork[] } = {}) {
  const { usuarios = [], clientes = [], acessos = [], redes = [] } = d;
  vi.spyOn(api, 'listUsers').mockResolvedValue(usuarios);
  vi.spyOn(api, 'listClients').mockResolvedValue(clientes);
  vi.spyOn(api, 'listGrants').mockResolvedValue(acessos);
  vi.spyOn(api, 'listGrantsByUser').mockImplementation(async (id) => acessos.filter((g) => g.userId === id));
  vi.spyOn(api, 'listVpn').mockResolvedValue(redes);
  vi.spyOn(api, 'clientTests').mockResolvedValue({ history: [], snapshot: null } as never);
  vi.spyOn(api, 'auditEvents').mockResolvedValue([]);
}

beforeEach(() => {
  // o jsdom não desenha a página
  Element.prototype.scrollIntoView = () => {};
  window.scrollTo = () => {};
  window.location.hash = '';
  // rede de verdade em teste de tela é erro
  vi.stubGlobal('fetch', () => Promise.reject(new Error('sem rede nos testes')));
});
afterEach(cleanup);
