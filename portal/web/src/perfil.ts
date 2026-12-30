import type { ClientPublic, Role } from './api';

/** Quem vê o grupo "Administração". Na tela, `admin` é Master e `gerente` é Administrador, que não sabe que existem Masters nem Cliente Especial. */
export const administra = (r: Role) => r === 'admin' || r === 'gerente';

/** Perfis que a pessoa pode cadastrar. */
export const perfisQueCria = (r: Role): Role[] => ['leitor', 'operador', 'gerente', ...(r === 'admin' ? (['admin'] as const) : [])];

/** Editar o cliente e as integrações dele. */
export const podeEditar = (c: ClientPublic) => c.access !== 'read';
/** Cliente Especial é só do Master: ninguém mais recebe acesso (docs/specs/215-perfil-master.md). */
export const podeConceder = (c: ClientPublic) => podeEditar(c) && !c.especial;
/** Master e Administrador entram nos clientes sem concessão. */
export const precisaDeConcessao = (r: Role) => r !== 'admin' && r !== 'gerente';
