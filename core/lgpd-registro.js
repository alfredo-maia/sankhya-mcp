// O que a auditoria guarda de cada resposta: categorias e quantidades, nunca nome de campo nem valor.
import { categoria, medirTexto } from './lgpd-mask.js';

// Respostas em que a permissão da pessoa liberou valor: sempre registradas, mesmo sem a medição ligada.
// `liberou()` compara com o que sairia sem a permissão, e roda só depois de a resposta sair: null ou
// { escondidos: quantos valores sairiam escondidos, apelidos?: (colunas) => (coluna) => boolean }.
const LIBERADAS = new WeakMap();
export const marcarLiberada = (result, liberou) => { if (result && typeof result === 'object') LIBERADAS.set(result, liberou); return result; };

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
    const total = { ...medirTudo(result, { ...relatorio, outros }), liberado: true };
    // valor que sairia escondido e a contagem por nome não viu (lista sem nome de coluna, VALOR na folha)
    const contados = Object.entries(total.comuns).reduce((s, [k, n]) => s + (k === 'NOME' ? 0 : n), 0);
    const faltam = Math.max(escondidos - contados, contados ? 0 : 1);
    if (faltam > 0) total.comuns.OUTROS = (total.comuns.OUTROS ?? 0) + faltam;
    return total;
}

/** Trecho da auditoria com a medição, ou {} (desligada, sem resultado ou falha): nunca atrapalha a chamada. */
export function medidaPara(features, result, args) {
    const observa = features?.security?.dadosPessoais === 'observar';
    if (!(observa || LIBERADAS.has(result)) || !Array.isArray(result?.content)) return {};
    try {
        const liberada = LIBERADAS.get(result)?.();
        if (!observa && !liberada) return {};
        const relatorio = { ranking: categoria([args?.agruparPor ?? []].flat().at(-1)), divisao: categoria(args?.empilharPor) };
        return { dadosPessoais: liberada ? medirLiberada(result, relatorio, liberada) : medirTudo(result, relatorio) };
    } catch { return {}; }
}

/** O mesmo, depois de liberar a resposta da ferramenta para quem pediu. */
export async function medirDepois(features, result, args) {
    if (!result || (features?.security?.dadosPessoais !== 'observar' && !LIBERADAS.has(result))) return {};
    await new Promise((r) => setImmediate(r));
    return medidaPara(features, result, args);
}
