// Travas do canal WhatsApp aplicadas pelo GATEWAY (não pelo assistente).
//
// O portal devolve `allowedTools` para o token do WhatsApp. Com a lista presente:
//   1. só as ferramentas da lista podem ser chamadas (nada de SQL livre, escrita, memória);
//   2. as expressões de filtro do crud não podem ter subconsulta nem comentário/separador
//      de comando: uma subconsulta leria tabelas sem o controle de acesso do Sankhya;
//   3. filtros não podem citar campo pessoal (CPF, e-mail, telefone...): o resultado é
//      mascarado, mas um filtro como CGC_CPF LIKE '123%' descobriria o valor aos poucos.
// Tudo isso vale mesmo que a IA seja enganada por injeção de prompt, ou que alguém use o
// token do WhatsApp direto no MCP.
import { isPersonalField } from './lgpd-mask.js';
import { isSecretField } from './segredos.js';

// Ferramentas cujo texto vai ao portal, não ao ERP: relatórios salvos e a busca nas conversas anteriores.
const PORTAL_TOOLS = new Set(['sankhya_receitas_listar', 'sankhya_receita_ler', 'sankhya_receita_salvar', 'sankhya_receita_apagar',
    'sankhya_conversas_buscar',
    // ajuda pública do Sankhya: o texto da busca não chega ao ERP ("como fazer update do cadastro" é pergunta, não SQL)
    'sankhya_ajuda_search_knowledge_unified', 'sankhya_ajuda_get_article_details', 'sankhya_ajuda_get_community_post']);

// Argumentos que só ESCOLHEM campos a devolver (o valor sai mascarado).
const SELECTION_ARGS = new Set(['fields', 'fieldset']);

// Textos que só aparecem no relatório (título, rodapé, rótulos): nunca chegam ao ERP e saem mascarados.
const TEXTOS_DO_RELATORIO = new Set(['titulo', 'subtitulo', 'filtros', 'rotuloComparacao', 'rotuloValor', 'rotuloRegistros', 'rotuloGrupo', 'formato', 'unidade',
    'ranking', 'evolucao', 'meta', 'rotuloMeta', 'rotuloEmpilhar']);

const SQL_ESCAPE = /\bselect\b|\bunion\b|\bexec(?:ute)?\b|\binsert\b|\bupdate\b|\bdelete\b|\bmerge\b|\bdrop\b|\balter\b|\bcreate\b|\bgrant\b|\bdbms_\w+|\butl_\w+|;|--|\/\*|\*\//i;
const WORD = /[A-Za-z_][A-Za-z0-9_$#.]*/g;

function texts(v, out = []) {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach((x) => texts(x, out));
    else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) { out.push(k); texts(x, out); }
    }
    return out;
}

const SENHA = 'RECUSADO: pelo WhatsApp não é possível filtrar por senha, token ou chave.';
const chaves = (v) => (v && typeof v === 'object' ? [...(Array.isArray(v) ? [] : Object.keys(v)), ...Object.values(v).flatMap(chaves)] : []);

/** Normaliza a lista do portal; null = sem lista (regras normais). */
export function compileAllowed(list) {
    return Array.isArray(list) ? new Set(list.map(String)) : null;
}

/**
 * @returns null (pode seguir) | texto da recusa
 */
export function checkChannel(name, args, allowed, esconde = true) {
    if (!allowed) return null;
    if (!allowed.has(name)) {
        return `RECUSADO: a ferramenta ${name} não está disponível pelo WhatsApp. Por este canal só é possível consultar cadastros e movimentos pelos serviços do Sankhya.`;
    }
    // Relatórios salvos e histórico de conversas: o texto vai para o portal, não para o ERP.
    // Cada passo de receita, quando executado, passa de novo por esta trava com a ferramenta de verdade.
    if (PORTAL_TOOLS.has(name)) return null;
    const filterArgs = Object.entries(args || {}).filter(([k]) => !SELECTION_ARGS.has(k) && !(name === 'mge_relatorio_gerar' && TEXTOS_DO_RELATORIO.has(k))).map(([, v]) => v);
    if (chaves(filterArgs).some(isSecretField)) return SENHA;
    for (const t of texts(filterArgs)) {
        if (SQL_ESCAPE.test(t)) {
            return 'RECUSADO: pelo WhatsApp o filtro não pode ter subconsulta, comando SQL ou comentário. Use só condições simples sobre os campos da entidade.';
        }
        // '%CONSUMO INTERNO%' é valor procurado; INTERNO = ? é filtro pela senha
        if (/[=<>]|LIKE\b|\b(?:IN|IS|BETWEEN|INSTR|SUBSTR)\b/i.test(t) && (t.replace(/'[^']*'/g, ' ').match(WORD) ?? []).some(isSecretField)) return SENHA;
        for (const w of t.match(WORD) ?? []) {
            if (esconde && isPersonalField(w.split('.').pop(), false, esconde)) {
                return `RECUSADO: pelo WhatsApp não é possível filtrar por dado pessoal (${w.split('.').pop().toUpperCase()}) sem a permissão "Pode ver dados pessoais" neste cliente.`;
            }
        }
    }
    return null;
}
