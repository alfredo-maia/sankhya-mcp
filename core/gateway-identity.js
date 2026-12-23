// Quem age no ERP no modo API Gateway (#142).
//
// Nesse modo não há usuário e senha no cadastro: toda chamada roda como o usuário de integração
// ligado ao X-Token. O próprio ERP diz quem é, pela função STP_GET_CODUSULOGADO da sessão. O
// gateway usa esse CODUSU na trava de telas, na seleção do cliente e na auditoria.
import { linhasDaConsulta } from './sankhya-perm-source.js';

const TTL_MS = 10 * 60 * 1000;
const TTL_FALHA_MS = 20 * 1000; // não martela o ERP fora do ar a cada chamada

export function sqlUsuarioIntegracao(databaseType) {
    const quem = databaseType === 'sqlserver' ? 'sankhya.STP_GET_CODUSULOGADO()' : '(SELECT STP_GET_CODUSULOGADO FROM DUAL)';
    return `SELECT CODUSU, NOMEUSU FROM TSIUSU WHERE CODUSU = ${quem}`;
}

export const rotuloIntegracao = (id) => `${id.nome || 'sem nome'} (CODUSU ${id.codUsu}, integração do API Gateway)`;

/**
 * @returns {(agentAccess:object, upstream:object)=>Promise<null|{codUsu:number, nome:string}>}
 *   null = não é o modo gateway, ou o ERP não disse quem é (quem confere permissão NEGA).
 */
export function criarIdentidadeGateway({ agora = () => Date.now() } = {}) {
    // Por processo filho: trocar as credenciais no cadastro troca o filho e, com ele, a identidade.
    const cache = new WeakMap();
    async function ler(agentAccess, upstream) {
        try {
            const sql = sqlUsuarioIntegracao(agentAccess.profile.databaseType);
            const [u] = linhasDaConsulta(await upstream.callTool({ name: 'mge_dbexplorer_query', arguments: { sql } }, undefined, { timeout: 20000 }));
            const bruto = u?.CODUSU;
            const codUsu = bruto === null || bruto === undefined || bruto === '' ? NaN : Number(bruto);
            return Number.isInteger(codUsu) && codUsu >= 0 ? { codUsu, nome: String(u.NOMEUSU ?? '').trim() } : null;
        } catch {
            return null;
        }
    }
    return async function identidade(agentAccess, upstream) {
        if (agentAccess?.profile?.apiType !== 'gateway' || !upstream) return null;
        let c = cache.get(upstream);
        if (!c || agora() > c.ate) {
            c = { ate: Infinity };
            c.valor = ler(agentAccess, upstream).then((v) => { c.ate = agora() + (v ? TTL_MS : TTL_FALHA_MS); return v; });
            cache.set(upstream, c);
        }
        const id = await c.valor;
        agentAccess.profile.user = id ? rotuloIntegracao(id) : 'integração do API Gateway (não identificado)';
        return id;
    };
}

/** Recusas da trava falam do "usuário desta pessoa"; aqui quem vale é o de integração. */
export function textoIntegracao(negado, id) {
    if (!negado) return negado;
    if (!id) return 'RECUSADO: não foi possível descobrir agora qual é o usuário de integração do API Gateway neste cliente, e as consultas seguem as permissões dele. Tente de novo em instantes.';
    return negado.replace(/o usuário do Sankhya desta pessoa|o acesso desta pessoa no Sankhya/g, (t) => `${t.startsWith('o acesso') ? 'o acesso do' : 'o'} usuário ${rotuloIntegracao(id)}`);
}

export const RECUSA_WHATSAPP_GATEWAY = 'RECUSADO: esta empresa usa só o API Gateway, que não confirma o usuário do Sankhya de cada pessoa. Por isso a consulta pelo WhatsApp não está disponível nela.';
