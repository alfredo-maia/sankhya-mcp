export type Access = 'read' | 'write';

export const ACCESSES: Access[] = ['read', 'write'];

export interface GrantRecord {
  id: string;
  userId: string;
  clientId: string;
  access: Access;
  createdAt: string;
  updatedAt: string;
}
