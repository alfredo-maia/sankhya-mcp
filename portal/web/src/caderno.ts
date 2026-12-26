import { req } from './api';

/** Campos de consulta que o assistente do WhatsApp aprendeu na empresa (aba "Aprendizados"). */
export interface CadernoItem {
  id: string;
  entidade: string;
  filtrar: string[];
  agrupar: string[];
  somar: string[];
  /** O que tinha falhado antes. */
  motivo: 'subconsulta' | 'campo';
  usos: number;
  criadoEm: string;
  ultimoUso: string;
}

export const caderno = {
  listCaderno: (clientId: string) => req<CadernoItem[]>('GET', `/clients/${clientId}/caderno`),
  deleteCaderno: (clientId: string, id: string) =>
    req<{ apagado: true }>('DELETE', `/clients/${clientId}/caderno/${id}`),
};
