// O que a auditoria guarda de cada resposta: categorias e quantidades, nunca nome de campo nem valor.
import { categoria, medirTexto } from './lgpd-mask.js';

// Respostas em que a permissão da pessoa liberou valor: sempre registradas, mesmo sem a medição ligada.
// `liberou()` compara com o que sairia sem a permissão: null ou
// { escondidos: quantos valores sairiam escondidos, apelidos?: (colunas) => (coluna) => boolean }.
const LIBERADAS = new WeakMap();
const umaVez = (fn) => { let feito = false; let v; return () => { if (!feito) { v = fn(); feito = true; } return v; }; };
export const marcarLiberada = (result, liberou) => { if (result && typeof result === 'object') LIBERADAS.set(result, umaVez(liberou)); return result; };

function medirTudo(result, relatorio) {
    const total = { comuns: {}, sensiveis: {} };
    for (const c of result.content) {
        if (c?.type !== 'text') continue;
        const m = medirTexto(c.text, relatorio);
        for (const g of ['comuns', 'sensiveis']) for (const [k, n] of Object.entries(m[g])) total[g][k] = (total[g][k] ?? 0) + n;
        if (m.parcial) total.parcial = true;
    }
    return total;
}

function medirLiberada(result, relatorio, { escondidos, apelidos }) {
    let outros = null;
    if (apelidos) {
        const colunas = new Set();
        medirTudo(result, { ...relatorio, outros: (n) => { colunas.add(n); return false; } });
        outros = apelidos([...colunas]);
    }
    const total = medirTudo(result, { ...relatorio, outros });
    // valor que sairia escondido e a contagem por nome não viu (lista sem nome de coluna, VALOR na folha)
    const contados = Object.entries(total.comuns).reduce((s, [k, n]) => s + (k === 'NOME' ? 0 : n), 0);
    // o CNPJ, que sai para todos, também é contado: sozinho não prova que algo foi liberado
    const entregou = escondidos > 0 || total.comuns.OUTROS > 0 || total.parcial;
    // erro em consulta com apelido: o texto do ERP pode citar o valor, e não há coluna que o revele
    const faltam = Math.max(escondidos - contados, (total.parcial && !contados) || (result.isError && !entregou) ? 1 : 0);
    if (faltam > 0) total.comuns.OUTROS = (total.comuns.OUTROS ?? 0) + faltam;
    return entregou || faltam > 0 ? { ...total, liberado: true } : null; // consulta com apelido e nenhuma linha: nada foi entregue
}

/** Trecho da auditoria com a medição, ou {} (desligada, sem resultado ou falha): nunca atrapalha a chamada. */
export function medidaPara(features, result, args) {
    const observa = features?.security?.dadosPessoais === 'observar' && !result?.isError;
    if (!(observa || LIBERADAS.has(result)) || !Array.isArray(result?.content)) return {};
    const relatorio = { ranking: categoria([args?.agruparPor ?? []].flat().at(-1)), divisao: categoria(args?.empilharPor) };
    try {
        const liberada = LIBERADAS.get(result)?.();
        const medida = (liberada && medirLiberada(result, relatorio, liberada)) || (observa && medirTudo(result, relatorio));
        return medida ? { dadosPessoais: medida } : {};
    } catch { return LIBERADAS.has(result) ? { dadosPessoais: { comuns: { OUTROS: 1 }, sensiveis: {}, parcial: true, liberado: true } } : {}; }
}

const SEM_REGISTRO = 'O registro desta consulta na auditoria falhou, e dado pessoal só é mostrado com o registro feito. O pedido já foi executado no Sankhya: se era uma gravação, confira antes de repetir. Se era uma consulta, tente de novo em instantes.';

const temLiberado = (result) => { try { return !!LIBERADAS.get(result)?.(); } catch { return true; } };

/** Texto do erro para a auditoria. Com dado liberado, só os códigos do erro: o texto pode trazer o valor. */
export function detalheDoErro(result) {
    const texto = (result.content ?? []).map((c) => c.text || '').join(' ');
    // quem tem a permissão recebe o texto sem máscara: número longo também não vai para a auditoria
    if (!temLiberado(result)) return (LIBERADAS.has(result) ? texto.replace(/\d{6,}/g, '[número]') : texto).slice(0, 400);
    const codigos = [...new Set(texto.match(/\b(?:ORA-\d{5}|CORE_E\d{1,8})\b/g) ?? [])].slice(0, 5);
    return `Erro com dado pessoal liberado; o texto não é guardado. ${codigos.join(' ')}`.trim();
}

/** Resposta com dado liberado, e todo erro de quem tem a permissão, só sai depois de registrada; as outras não esperam. `registrou`: promessa de true. */
export async function soComRegistro(result, registrou) {
    if (!(result?.isError ? LIBERADAS.has(result) : temLiberado(result)) || await registrou.catch(() => false) === true) return result;
    return { isError: true, content: [{ type: 'text', text: SEM_REGISTRO }] };
}

/** O mesmo, depois de liberar a resposta da ferramenta para quem pediu. */
export async function medirDepois(features, result, args) {
    if (!result || (features?.security?.dadosPessoais !== 'observar' && !LIBERADAS.has(result))) return {};
    await new Promise((r) => setImmediate(r));
    return medidaPara(features, result, args);
}
