// O processo que fala com o ERP lê o cadastro do cliente só quando nasce, e a sessão aberta segue com ele.
// Ação que não tem volta confere o cadastro na hora: se mudou no portal, recusa até a pessoa selecionar de novo.
import { resolveViaOAuthClient, resolveViaPortalClient } from './portal-resolve.js';

export const CONFERE_CADASTRO = new Set(['mge_mde_registrar_evento', 'mge_nota_excluir']);
const DESTINO = ['SANKHYA_BASE_URL', 'SANKHYA_CLIENT_NAME', 'SANKHYA_CLIENT_ENVIRONMENT', 'SANKHYA_MGE_USER', 'SANKHYA_DB_TYPE', 'SANKHYA_TRANSPORT'];

/** Texto da recusa, ou null se a ferramenta não exige a conferência ou nada mudou. */
export async function cadastroMudou(name, identity, acesso) {
    if (!CONFERE_CADASTRO.has(name)) return null;
    let atual;
    try {
        const resolver = identity.kind === 'oauth' ? resolveViaOAuthClient : resolveViaPortalClient;
        atual = await resolver(identity.token, acesso.env.SANKHYA_PROFILE);
    } catch (e) {
        return `RECUSADO: não foi possível conferir o cadastro do cliente no portal (${e.message}). Nada foi enviado.`;
    }
    if (DESTINO.every((k) => (atual.env[k] ?? '') === (acesso.env[k] ?? ''))) return null;
    return 'RECUSADO: o cadastro deste cliente mudou no portal depois que ele foi selecionado. Nada foi enviado. Selecione o cliente de novo (ou reconecte, se a conexão for fixa) e confira a prévia.';
}
