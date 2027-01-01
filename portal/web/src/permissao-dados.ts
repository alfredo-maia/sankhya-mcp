import { req } from './api';

/** O que a pessoa recebe na conversa com a IA em um cliente; sem registro, nada. */
export interface Opcoes {
  dadosPessoais: boolean;
  folha: boolean;
}
export type PermissaoDados = Opcoes & { userId: string; clientId: string };

export const permissaoDados = {
  ler: (userId: string) => req<PermissaoDados[]>('GET', `/grants/user/${userId}/dados`),
  salvar: (userId: string, clientId: string, p: Opcoes) => req<PermissaoDados>('PUT', `/grants/user/${userId}/dados/${clientId}`, p),
};
