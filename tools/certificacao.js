// Regras da Central de Certificações de um usuário (issue #161). Só leitura, por SELECT: funciona nos
// modos legado e API Gateway. Cálculo em core/central-certificacao.js.
import { smartQuery } from "../core/relay.js";
import { errorResult, jsonResult } from "../core/http.js";
import { linhasDaConsulta } from "../core/sankhya-perm-source.js";
import { criarFonteCertificacao } from "../core/central-certificacao-source.js";
import { PARCIAIS, colunasDaTabela, escondeLinhas, filtroDaTabela } from "../core/central-certificacao.js";

const MAX_ITENS = 200;
const TABELA = /^[A-Z][A-Z0-9_$#]{0,29}$/;

const consultar = async (sql) => linhasDaConsulta(jsonResult(await smartQuery(sql)));

function porQueNaoEsconde(r) {
    if (!r.ativo) return "vínculo com o usuário inativo";
    if (!r.itensAtivos) return "regra sem item ativo";
    if (!r.filtrar) return "\"Não Visualizar\" desmarcado: só valida lançamentos";
    return null;
}

export async function regrasDoUsuario({ codUsu, tabela }, sel = consultar) {
    const fonte = criarFonteCertificacao(sel);
    const par = await fonte.parametros();
    const regras = await fonte.regras(codUsu);
    const itens = await fonte.itens(regras.map((r) => r.codRegra));
    const out = {
        codUsu,
        versao: par.versao,
        calculo: par.variante ?? "não confirmado para esta versão",
        parametros: { APCERTINSTDUP: par.composta, VISREGCOLNULA: par.visualizaNulo },
        totalRegras: regras.length,
        regras: regras.map((r) => {
            const meus = itens.filter((i) => i.codRegra === r.codRegra);
            const motivo = porQueNaoEsconde(r);
            const dupla = r.instSec ? "duas instâncias: só esconde notas, financeiro e liberações na 4.35/4.36 com APCERTINSTDUP ligado" : null;
            return {
                codRegra: r.codRegra, descricao: r.descricao, permissao: r.tipo === "P" ? "permitido" : "proibido",
                instanciaPrincipal: r.instPrinc, ...(r.instSec ? { instanciaSecundaria: r.instSec } : {}),
                escondeLinhas: escondeLinhas(r) && !r.instSec,
                ...(motivo || dupla ? { observacao: motivo ?? dupla } : {}),
                itens: meus.slice(0, MAX_ITENS).map((i) => ({ de: i.de, ate: i.ate, ...(r.instSec ? { secDe: i.secDe, secAte: i.secAte } : {}), ativo: i.ativo })),
                ...(meus.length > MAX_ITENS ? { itensOmitidos: meus.length - MAX_ITENS } : {}),
            };
        }),
        aviso: "As outras consultas só aplicam estas regras nas empresas com a Central em Aplicar no portal; quando aplicam, a resposta termina com um AVISO.",
    };
    if (tabela) {
        const f = { tabela, coberta: colunasDaTabela(tabela, "sql").length > 0 };
        if (!f.coberta) f.observacao = "esta tabela não está na lista de tabelas certificadas do Sankhya";
        else if (!par.variante) f.observacao = "versão do ERP não confirmada: filtro não calculado";
        else {
            const o = { variante: par.variante, composta: par.composta, visualizaNulo: par.visualizaNulo };
            f.filtroCadastro = filtroDaTabela(tabela, regras, { ...o, modo: "cadastro", alias: "T" });
            f.filtroConsulta = filtroDaTabela(tabela, regras, { ...o, modo: "sql", alias: "T" });
            if (PARCIAIS[tabela]) f.observacao = `cálculo parcial: ${PARCIAIS[tabela]}`;
        }
        out.filtro = f;
    }
    return out;
}

export default [
    {
        definition: {
            name: "mge_certificacao_regras",
            description: "Mostra as regras da Central de Certificações do Sankhya ligadas a um usuário: quais empresas, centros de resultado, naturezas, parceiros, produtos ou TOPs ele pode ver, com os intervalos e se cada regra esconde linhas. Com `tabela`, mostra o filtro que o Sankhya aplicaria nela. Somente leitura; não altera regras nem filtra as outras consultas.",
            inputSchema: {
                type: "object",
                properties: {
                    codUsu: { type: "integer", minimum: 0, description: "Código do usuário no Sankhya (TSIUSU.CODUSU)." },
                    tabela: { type: "string", description: "Opcional: tabela para ver o filtro, ex.: TGFCAB, TGFFIN, TSIEMP." },
                },
                required: ["codUsu"],
            },
        },
        handler: async (args) => {
            const codUsu = Number(args.codUsu);
            if (args.codUsu === null || args.codUsu === "" || !Number.isInteger(codUsu) || codUsu < 0) return errorResult("codUsu inválido: informe o código do usuário (número inteiro).");
            const tabela = args.tabela ? String(args.tabela).trim().toUpperCase() : null;
            if (tabela && !TABELA.test(tabela)) return errorResult("tabela inválida.");
            try {
                return jsonResult(await regrasDoUsuario({ codUsu, tabela }));
            } catch (e) {
                return errorResult(`Não foi possível ler as regras da Central de Certificações: ${e.message}`);
            }
        },
    },
];
