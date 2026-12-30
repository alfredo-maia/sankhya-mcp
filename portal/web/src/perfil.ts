import type { ClientPublic, GrantRecord, Role, UserPublic } from './api';

/** Quem vê o grupo "Administração". O gerente vê as mesmas telas, sem os clientes especiais. */
export const administra = (r: Role) => r === 'admin' || r === 'gerente';

/** Perfis que a pessoa pode cadastrar. */
export const perfisQueCria = (r: Role): Role[] => (r === 'admin' ? ['leitor', 'operador', 'gerente', 'admin'] : ['leitor', 'operador']);

// O servidor só manda `access` e `proprio` ao gerente: sem eles, quem olha é o administrador.
/** Editar o cliente e as integrações dele. */
export const podeEditar = (c: ClientPublic) => c.access !== 'read';
/** Excluir: só o cliente que a pessoa cadastrou. */
export const ehDono = (c: ClientPublic) => podeEditar(c) && c.proprio !== false;
/** Cliente especial é só do administrador: ninguém mais recebe acesso (docs/specs/213-cliente-especial.md). */
export const podeConceder = (c: ClientPublic) => podeEditar(c) && !c.especial;
/** Administrador e gerente entram nos clientes sem concessão. */
export const precisaDeConcessao = (r: Role) => r !== 'admin' && r !== 'gerente';
/** O gerente só muda o acesso que ele mesmo deu. */
export const podeMudarAcesso = (g: GrantRecord | undefined, eu: UserPublic) => !g || eu.role === 'admin' || g.grantedBy === eu.id;
