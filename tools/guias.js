// mge_guia: entrega os guias de uso como ferramenta, porque nem todo cliente MCP
// lê resources e o modelo raramente abre um resource por conta própria.
import { GUIAS, guiaIndex } from "../core/guias.js";
import { readResource } from "../core/resources.js";
import { errorResult, textResult } from "../core/http.js";

const EXTRA = { "upload-jar": "sankhya://guides/upload-jar", "save-record": "sankhya://guides/save-record" };

export default [{
    definition: {
        name: "mge_guia",
        description: "Guia de uso do MCP Sankhya por assunto. Chame ANTES de criar ou alterar tela, campo, lista de opções, propriedade de campo, ligação, botão, evento, filtro ou de cadastrar tabela criada por DDL, e quando uma ferramenta devolver DICA_MCP. Temas: geral, telas, campos, modulos, opcoes, propriedades, ligacoes, botoes-eventos, filtros-pesquisa, tabela-ddl, view, exportar-importar, upload-jar, save-record. Sem tema, lista os guias. Somente leitura, não acessa o ERP.",
        inputSchema: { type: "object", properties: { tema: { type: "string", enum: [...Object.keys(GUIAS), ...Object.keys(EXTRA)] } } }
    },
    handler: async (args = {}) => {
        if (!args.tema) return textResult(guiaIndex(["upload-jar — envio de JAR para Módulo Java", "save-record — corpo de CRUDServiceProvider.saveRecord"]));
        if (GUIAS[args.tema]) return textResult(GUIAS[args.tema]);
        if (EXTRA[args.tema]) return textResult(readResource(EXTRA[args.tema]).contents[0].text);
        return errorResult(`Tema desconhecido: ${args.tema}. Chame mge_guia sem tema para ver a lista.`);
    }
}];
