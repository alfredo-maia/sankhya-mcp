// Trava de permissões do Sankhya no gateway (canal WhatsApp, P3).
//
// O Sankhya não aplica o acesso do usuário nas leituras pela API (spike P3.0, 06/12/2026): o
// loadRecords e o crud.find devolvem para qualquer usuário o mesmo que para o SUP. Aqui o gateway
// toma a decisão que o Sankhya tomaria na tela: a pessoa só lê uma entidade se tiver "Consultar"
// em pelo menos uma tela que mostra aquela tabela (core/sankhya-perm.js), com o usuário do
// Sankhya que ela provou ser dela no login do WhatsApp.
//
// Vale também para cada entidade de ligação citada nos campos ou no filtro (this.Parceiro.NOMEPARC):
// cada uma precisa de acesso próprio. Subconsulta já é recusada antes (core/channel-guard.js).
// Ferramenta que lê dados e não está mapeada aqui é recusada: nada passa sem checagem.
import { decidirLeitura } from './sankhya-perm.js';

const ENTITY_ARG = { mge_crud_find: 'entityName', mge_crud_load_records: 'rootEntity', mge_crud_resumir: 'rootEntity' };
/** Ferramentas que não leem dados do ERP (guias, estado da sessão). */
const SEM_DADOS = new Set(['mge_guia', 'mge_session_status']);
/** Argumentos onde aparecem caminhos de ligação (Ligacao.CAMPO). */
const ARGS_CAMPOS = ['fields', 'fieldset', 'criteriaExpression', 'filtroPersonalizado', 'criterioFields', 'orderBy', 'ordenarPor', 'groupBy', 'agruparPor', 'somar', 'contar'];
const CAMINHO = /[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+/g;

function textos(v, out = []) {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach((x) => textos(x, out));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); textos(x, out); }
    return out;
}

/** Nomes de ligação citados (sem "this" e sem o campo final), na ordem em que aparecem. */
export function ligacoesCitadas(args) {
    const out = new Set();
    for (const k of ARGS_CAMPOS) {
        for (const t of textos(args?.[k])) {
            const semLiterais = String(t).replace(/'(?:[^']|'')*'/g, "''");
            for (const m of semLiterais.match(CAMINHO) ?? []) {
                const partes = m.split('.');
                if (partes[0].toLowerCase() === 'this') partes.shift();
                partes.pop();
                for (const p of partes) out.add(p);
            }
        }
    }
    return [...out];
}

const TEXTO = {
    'sem-vinculo': () => 'RECUSADO: o seu usuário do Sankhya não está confirmado neste acesso. Diga à pessoa para entrar de novo pelo link de login do WhatsApp.',
    'usuario-inativo': () => 'RECUSADO: o usuário do Sankhya desta pessoa está inativo ou com o acesso vencido. Diga que fale com o administrador do Sankhya.',
    'sem-tela': (o) => `RECUSADO: ${o} não aparece em nenhuma tela do Sankhya, por isso não pode ser consultado pelo WhatsApp.`,
    'sem-acesso': (o) => `RECUSADO: o usuário do Sankhya desta pessoa não tem acesso de consulta à tela que mostra ${o}. Diga que, se precisar, peça a liberação ao administrador do Sankhya.`,
};

/**
 * @param {string} name ferramenta
 * @param {object} args argumentos
 * @param {{codUsu:number|null, fonte:ReturnType<import('./sankhya-perm-source.js').criarFontePermissoes>}} o
 * @returns {Promise<null|string>} null = pode; texto = recusa
 */
export async function checkPerm(name, args, { codUsu, fonte }) {
    if (SEM_DADOS.has(name)) return null;
    const arg = ENTITY_ARG[name];
    if (!arg) return `RECUSADO: a ferramenta ${name} não tem checagem de permissão do Sankhya e não está disponível por este canal.`;
    if (!Number.isInteger(codUsu)) return TEXTO['sem-vinculo']();
    const raiz = String(args?.[arg] ?? '');
    const entidades = [raiz, ...ligacoesCitadas(args).filter((l) => l !== raiz)];
    try {
        const u = await fonte.usuario(codUsu);
        if (!u) return TEXTO['usuario-inativo']();
        for (const ent of entidades) {
            const tab = await fonte.tabelaDaEntidade(ent);
            if (!tab) {
                return ent === raiz
                    ? `RECUSADO: a entidade ${ent || '(vazia)'} não existe no dicionário do Sankhya deste cliente.`
                    : `RECUSADO: não foi possível confirmar o acesso à ligação ${ent}. Consulte a entidade ${ent} diretamente, se for o caso.`;
            }
            const { telas, legado } = await fonte.telasDaTabela(tab);
            const linhas = await fonte.linhas(u, [...telas, ...Object.values(legado)]);
            const d = decidirLeitura({ tabela: tab, mapa: new Map([[tab, new Set(telas)]]), usuario: u, linhas, legado });
            if (!d.ok) return (TEXTO[d.motivo] ?? TEXTO['sem-acesso'])(`${ent} (${tab})`);
        }
    } catch {
        return 'RECUSADO: não foi possível confirmar agora o acesso desta pessoa no Sankhya. Diga para tentar de novo em instantes.';
    }
    return null;
}
