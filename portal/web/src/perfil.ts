import type { ClientPublic, FeaturesConfig, GrantRecord, Role, UserPublic } from './api';

/** Quem vê o grupo "Administração". O gerente vê as mesmas telas, só com o que é dele. */
export const administra = (r: Role) => r === 'admin' || r === 'gerente';

/** Perfis que a pessoa pode cadastrar. */
export const perfisQueCria = (r: Role): Role[] => (r === 'admin' ? ['leitor', 'operador', 'gerente', 'admin'] : ['leitor', 'operador']);

// O servidor só manda `access` e `proprio` ao gerente: sem eles, quem olha é o administrador.
/** Editar o cliente e as integrações dele. */
export const podeEditar = (c: ClientPublic) => c.access !== 'read';
/** Conceder acesso e excluir: só no cliente que a pessoa cadastrou. */
export const ehDono = (c: ClientPublic) => podeEditar(c) && c.proprio !== false;
/** Cliente recebido do administrador: a segurança dele não muda. */
export const segurancaTravada = (c: ClientPublic) => c.proprio === false;
/** O gerente só muda o acesso que ele mesmo deu. */
export const podeMudarAcesso = (g: GrantRecord | undefined, eu: UserPublic) => !g || eu.role === 'admin' || g.grantedBy === eu.id;

/** Devolve a segurança como está no cadastro, mesmo que o formulário a omita (ex.: assistente desligado). */
export function manterSeguranca(novas: FeaturesConfig, atuais: FeaturesConfig | null | undefined): FeaturesConfig {
  return {
    ...novas,
    security: atuais?.security,
    whatsapp: {
      ...(novas.whatsapp ?? { enabled: false }),
      blockedTables: atuais?.whatsapp?.blockedTables,
      loginValidityDays: atuais?.whatsapp?.loginValidityDays,
    },
  };
}
