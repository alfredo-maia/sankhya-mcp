// Tool: mge_nota_excluir (botão "Excluir" da Central de Notas e do Portal de Compras).
// CRUDServiceProvider.removeRecord em CabecalhoNota volta status 0 sem mensagem e não exclui: não usar.
import { ALLOW_WRITE, log } from '../core/config.js';
import { callJson, errorResult, jsonResult } from '../core/http.js';
import { ambiente, consultar, inteiro, mensagemDoErp, texto } from '../core/nota-consulta.js';

const SERVICO = 'CACSP.excluirNotas';

const excluida = (nunota) => consultar(`SELECT NUNOTA, STATUSNOTA, DHEXCLUSAO FROM TGFCAB_EXC WHERE NUNOTA = ${nunota} ORDER BY DHEXCLUSAO DESC`);
const existe = async (nunota) => Number((await consultar(`SELECT COUNT(*) N FROM TGFCAB WHERE NUNOTA = ${nunota}`))[0]?.N) > 0;

async function ler(nunota) {
    const [cab, origem, destino, titulos, livro, itens] = await Promise.all([
        consultar(`SELECT C.NUNOTA, C.CODEMP, C.CODTIPOPER, C.TIPMOV, C.NUMNOTA, C.STATUSNOTA, C.STATUSNFE, C.SERIENOTA, C.VLRNOTA, E.NFE FROM TGFCAB C LEFT JOIN TGFEMP E ON E.CODEMP = C.CODEMP WHERE C.NUNOTA = ${nunota}`),
        consultar(`SELECT DISTINCT NUNOTA FROM TGFVAR WHERE NUNOTAORIG = ${nunota} AND NUNOTA <> ${nunota}`),
        consultar(`SELECT DISTINCT NUNOTAORIG FROM TGFVAR WHERE NUNOTA = ${nunota} AND NUNOTAORIG <> ${nunota}`),
        consultar(`SELECT NUFIN, RECDESP, PROVISAO, VLRDESDOB, DTVENC, DHBAIXA FROM TGFFIN WHERE NUNOTA = ${nunota} ORDER BY NUFIN`),
        consultar(`SELECT COUNT(*) N FROM TGFLIV WHERE NUNOTA = ${nunota}`),
        consultar(`SELECT SEQUENCIA, CODPROD, QTDNEG, CODLOCALORIG, ATUALESTOQUE, RESERVA FROM TGFITE WHERE NUNOTA = ${nunota} ORDER BY SEQUENCIA`),
    ]);
    return { nota: cab[0], origem, destino, titulos, livro: Number(livro[0]?.N), itens };
}

function recusa({ nota, livro }) {
    if (String(nota.STATUSNFE ?? '').trim() === 'A') return 'A NF-e está autorizada (STATUSNFE = A). O certo é cancelar, não excluir.';
    if (livro > 0) return `A nota tem ${livro} linha(s) no livro fiscal (TGFLIV).`;
    return null;
}

// TRG_DLT_TGFCAB só copia para TGFCAB_EXC a nota confirmada ou o cupom; a pendente some sem registro.
const deixaRegistro = (nota) => nota.STATUSNOTA === 'L' || nota.SERIENOTA === 'CF';

function resumo(d) {
    const { nota } = d;
    const motivo = recusa(d);
    const baixados = d.titulos.filter((t) => t.DHBAIXA).length;
    return {
        NUNOTA: nota.NUNOTA, CODEMP: nota.CODEMP, CODTIPOPER: nota.CODTIPOPER, TIPMOV: nota.TIPMOV, NUMNOTA: nota.NUMNOTA, STATUSNOTA: nota.STATUSNOTA, STATUSNFE: nota.STATUSNFE, VLRNOTA: nota.VLRNOTA,
        vinculosTGFVAR: { comoOrigemDe: d.origem.map((l) => l.NUNOTA), comoDestinoDe: d.destino.map((l) => l.NUNOTAORIG) },
        titulosTGFFIN: d.titulos, ...(baixados ? { avisoFinanceiro: `${baixados} título(s) já baixado(s).` } : {}),
        linhasTGFLIV: d.livro, totalItens: d.itens.length, itensQueMexemNoEstoque: d.itens.filter((i) => Number(i.ATUALESTOQUE) !== 0),
        ficaEmTGFCAB_EXC: deixaRegistro(nota), podeExcluir: !motivo, ...(motivo ? { motivo } : {}),
    };
}

export default [
  {
    definition: {
    name: 'mge_nota_excluir',
    description: 'Exclui uma nota (cabeçalho e itens) pela rotina da Central de Notas. NÃO TEM DESFAZER: sem confirm=true só lê e mostra a nota, vínculos, títulos, livro fiscal e efeito no estoque. Recusa NF-e autorizada (o certo é cancelar) e nota com livro fiscal. Confere no banco se a nota saiu mesmo.',
    inputSchema: {
        type: 'object',
        properties: {
            nunota: { type: 'integer', description: 'NUNOTA da nota a excluir.' },
            confirm: { type: 'boolean', description: 'true para excluir. Sem ele, só a prévia.' },
        },
        required: ['nunota'],
    },
    },
    handler: async (args) => {
        let nunota;
        try { nunota = inteiro(args.nunota, 'nunota'); } catch (e) { return errorResult(`${e.message} Nada foi excluído.`); }
        const antes = await ler(nunota);
        if (!antes.nota) {
            const [ja] = await excluida(nunota);
            return errorResult(ja ? `A nota ${nunota} já foi excluída em ${ja.DHEXCLUSAO}.` : `Nota não encontrada: NUNOTA ${nunota}. Nada foi excluído.`);
        }
        const onde = ambiente(antes.nota); const previa = resumo(antes);
        if (args.confirm !== true) {
            return jsonResult({ dryRun: true, message: 'Nada foi excluído. Confira o ambiente e os vínculos; para excluir, chame de novo com confirm=true.', ambiente: onde, servico: SERVICO, nota: previa });
        }
        if (!ALLOW_WRITE) return errorResult('Escritas estão desabilitadas neste servidor (SANKHYA_ALLOW_WRITE=false). Nada foi excluído.');
        if (!previa.podeExcluir) return { ...jsonResult({ excluida: false, situacao: 'RECUSADA', motivo: previa.motivo, ambiente: onde, nota: previa }), isError: true };
        log({ level: 'warn', msg: 'EXECUTANDO mge_nota_excluir', nunota });
        const registrosAntes = (await excluida(nunota)).length;
        let resposta = null; let falha = null;
        try {
            resposta = await callJson(SERVICO, { notas: { ownerServiceCall: 'CentralNotas', nota: { NUNOTA: String(nunota) } }, clientEventList: {} }, { module: 'mgecom' });
        } catch (e) { falha = e.message; }
        const eventos = resposta?.data?.clientEvents;
        const mensagemErp = falha ?? (mensagemDoErp(resposta?.data) || texto(resposta?.data?.responseBody?.mensagem) || resposta?.error || '');
        const base = { ambiente: onde, statusErp: resposta?.data?.status ?? null, mensagemErp: mensagemErp || '(o ERP respondeu sem mensagem)', ...(eventos ? { perguntaDoErp: eventos } : {}), notaAntes: previa };
        let ainda; let registros;
        try { [ainda, registros] = await Promise.all([existe(nunota), excluida(nunota)]); } catch (e) {
            return { ...jsonResult({ excluida: false, situacao: 'NAO_CONFERIDA', detalhe: `O pedido foi enviado, mas o banco não pôde ser relido (${e.message}). Consulte TGFCAB antes de repetir.`, ...base }), isError: true };
        }
        const guardada = registros.length > registrosAntes;
        if (!ainda && (guardada || !previa.ficaEmTGFCAB_EXC)) return jsonResult({
            excluida: true, situacao: 'EXCLUIDA', conferencia: { saiuDeTGFCAB: true, TGFCAB_EXC: guardada ? registros[0] : null },
            ...(guardada ? {} : { observacao: 'A nota não estava confirmada: o Sankhya só guarda em TGFCAB_EXC nota confirmada ou cupom. Os dados dela estão em notaAntes.' }), ...base,
        });
        const situacao = !ainda ? 'EXCLUIDA_SEM_REGISTRO' : falha ? 'SEM_RESPOSTA' : 'NAO_EXCLUIDA';
        const detalhe = !ainda ? 'A nota confirmada saiu de TGFCAB, mas não apareceu em TGFCAB_EXC.'
            : falha ? 'A nota continua em TGFCAB, mas a exclusão pode estar em andamento. Confira de novo antes de repetir.'
            : 'A nota continua em TGFCAB: nada foi excluído.';
        return { ...jsonResult({ excluida: !ainda, situacao, detalhe, conferencia: { saiuDeTGFCAB: !ainda, TGFCAB_EXC: guardada ? registros[0] : null }, ...base }), isError: true };
    },
  },
];
