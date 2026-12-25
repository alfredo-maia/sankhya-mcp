// Paginação do CRUDServiceProvider.loadRecords no modo API Gateway (#143).
//
// O Gateway recusa loadRecords sem offsetPage (GTW2509 "O atributo offsetPage é
// obrigatório para este tipo de consulta"). Com offsetPage o Sankhya devolve páginas
// fixas de 50 linhas, na ordem da chave, com hasMoreResult (prova na SV Assistec em
// 19/12/2026: 7 páginas de 50 + 18, sem repetição). Para as ferramentas receberem o
// mesmo que no legado, quando o pedido não traz offsetPage o MCP busca as páginas e
// junta as linhas numa resposta só, com o mesmo teto do legado: 500 linhas, ou até
// 2.000 com useDefaultRowsLimit="false", ou o <limit> do pedido. Passando do teto, a
// resposta leva limitedResultSize, como o legado faz no corte.
// Pedido que já traz offsetPage (paginação pedida pela ferramenta) passa sem mudança.

export const PAGINA = 50;
const TETO_PADRAO = 500;
const TETO_SEM_LIMITE = 2000;

/** O pedido XML é um loadRecords que precisa de paginação feita pelo MCP? */
export function precisaPaginar(serviceName, xmlBody) {
    if (serviceName !== 'CRUDServiceProvider.loadRecords') return false;
    const ds = /<dataSet\b[^>]*>/.exec(String(xmlBody ?? ''))?.[0];
    return !!ds && !/\boffsetPage\s*=/.test(ds);
}

function teto(xmlBody) {
    const s = String(xmlBody);
    const limit = Number(/<limit>\s*(\d+)\s*<\/limit>/.exec(s)?.[1]);
    // <limit> vindo da ferramenta não passa do teto maior (evita milhares de chamadas)
    if (Number.isInteger(limit) && limit > 0) return Math.min(limit, TETO_SEM_LIMITE);
    const ds = /<dataSet\b[^>]*>/.exec(s)?.[0] ?? '';
    return /\buseDefaultRowsLimit\s*=\s*"false"/.test(ds) ? TETO_SEM_LIMITE : TETO_PADRAO;
}

function comPagina(xmlBody, n) {
    // offsetPage só no <dataSet> raiz; o <limit> é do legado e o Gateway pagina por conta própria
    return String(xmlBody)
        .replace(/<dataSet\b/, `<dataSet offsetPage="${n}"`)
        .replace(/<limit>\s*\d+\s*<\/limit>/, '');
}

/**
 * Trechos [início, fim] de cada <entity>...</entity>, sem se perder com "</entity>" dentro de CDATA.
 * Leitura direta, sem expressão regular: uma resposta cortada no meio não pode travar o processo.
 */
function trechos(s) {
    const out = [];
    for (let i = s.indexOf('<entity>'); i >= 0; i = s.indexOf('<entity>', i)) {
        let j = i + 8;
        for (;;) {
            const fim = s.indexOf('</entity>', j);
            if (fim < 0) throw new Error('O Gateway devolveu uma resposta incompleta. Repita a consulta.');
            const cdata = s.indexOf('<![CDATA[', j);
            if (cdata < 0 || cdata > fim) { i = out[out.push([i, fim + 9]) - 1][1]; break; }
            const fecha = s.indexOf(']]>', cdata);
            if (fecha < 0) throw new Error('O Gateway devolveu uma resposta incompleta. Repita a consulta.');
            j = fecha + 3;
        }
    }
    return out;
}

const entidades = (s) => trechos(s).map(([a, b]) => s.slice(a, b));
function semLinhas(s) {
    let out = ''; let de = 0;
    for (const [a, b] of trechos(s)) { out += s.slice(de, a); de = b; }
    return out + s.slice(de);
}

/**
 * Busca as páginas com fetchPage(xml) → string da resposta e devolve uma resposta só.
 * Erro do Sankhya numa página (status diferente de 1) volta como veio.
 */
export async function paginarLoadRecords(xmlBody, fetchPage) {
    const max = teto(xmlBody);
    let primeira = null;
    const linhas = [];
    let cortado = false;
    // páginas de 50: nunca mais que o teto pede (e uma de folga), mesmo se o Gateway
    // repetir a página ou mandar página vazia dizendo que há mais
    const maxPaginas = Math.ceil(max / PAGINA) + 1;
    for (let n = 0; n < maxPaginas; n++) {
        const resp = String(await fetchPage(comPagina(xmlBody, n)));
        const status = /<serviceResponse\b[^>]*\bstatus="(\d+)"/.exec(resp)?.[1];
        if (status !== undefined && status !== '1') return resp;
        if (primeira === null) primeira = resp;
        const desta = entidades(resp);
        linhas.push(...desta);
        const head = /<entities\b([^>]*)>/.exec(resp)?.[1] ?? '';
        const mais = /\bhasMoreResult="true"/.test(head);
        if (linhas.length >= max) { cortado = mais || linhas.length > max; break; }
        if (!mais || desta.length === 0) break;
    }
    const finais = linhas.slice(0, max);
    if (!/<entities\b/.test(primeira)) return primeira;
    // cabeçalho como o do legado: total das linhas juntas, sem os atributos de página
    const attrs = ` total="${finais.length}"${cortado ? ` limitedResultSize="${max}"` : ''}`;
    const semEntidades = semLinhas(primeira);
    if (/<entities\b[^>]*\/>/.test(semEntidades)) {
        return semEntidades.replace(/<entities\b[^>]*\/>/, () => `<entities${attrs}>${finais.join('')}</entities>`);
    }
    return semEntidades
        .replace(/<entities\b[^>]*>/, `<entities${attrs}>`)
        .replace(/<\/entities>/, () => `${finais.join('')}</entities>`);
}
