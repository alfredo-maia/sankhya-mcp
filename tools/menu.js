// Tools: mge_menu_criar_pasta, mge_menu_criar_lancador_tela_adicional, mge_menu_criar_lancador_dashboard, mge_menu_remover_item
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
import { xmlEscape } from "../core/config.js";
import { callXml, jsonResult, runGuardedWrite, wrapServiceRequest } from "../core/http.js";

export default [
  {
    definition: {
    name: "mge_menu_criar_pasta",
    description: "Cria uma PASTA de menu (item tipo 'P', ConfiguracaoMenuSP.incluirAlterarItemMenu) no menu do Sankhya, para organizar lançadores dentro dela. nuControlePai é OBRIGATÓRIO — o Sankhya não permite pasta 'solta' sem pai; sempre pendure dentro de uma pasta/frame existente (ex: um TIPOCONTROLE='FB' de nível raiz ou outra pasta 'MN' já criada — consulte TRDCON via mge_dbexplorer_query). ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            descricao: { type: "string", description: "Nome/descrição da pasta exibido no menu" },
            nuControlePai: { type: "number", description: "NUCONTROLE da pasta/frame pai (TRDCON) onde esta pasta será criada. Obrigatório." },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["descricao", "nuControlePai"]
    }
},
    handler: async (args) => {
    const requestBody = { item: { itemTipo: "P", descricao: args.descricao, nuControlePai: args.nuControlePai } };
    return runGuardedWrite({
        args, toolName: "mge_menu_criar_pasta", requestBody,
        execute: async () => {
            const inner = `<item itemTipo="P" descricao="${xmlEscape(args.descricao)}" nuControlePai="${xmlEscape(args.nuControlePai)}"></item>`;
            const xml = wrapServiceRequest("ConfiguracaoMenuSP.incluirAlterarItemMenu", inner, { withClientEventList: false });
            const result = await callXml("ConfiguracaoMenuSP.incluirAlterarItemMenu", xml, { module: "mge" });
            return jsonResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_menu_criar_lancador_tela_adicional",
    description: "Cria um LANÇADOR DE TELA (item tipo 'L', tipoLancador='TA') no menu, apontando para uma tela adicional/nativa do Dicionário de Dados (equivalente a arrastar uma entidade para o menu no Construtor de Telas). O onClick gerado é '${dynaform:<entityName>}' (ou hierarchyDynaform se a entidade tiver mask de hierarquia). Principal forma de expor uma tabela (nativa ou AD_*) e testar seus Eventos Programáveis/Botões na prática, via UI. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            descricao: { type: "string", description: "Nome/descrição do lançador exibido no menu" },
            entityName: { type: "string", description: "Nome da entidade/instância do Dicionário de Dados a abrir (ex: 'AD_TESTE_HERMES', ou o nome de uma entidade nativa como 'Produto'). Vira o atributo do lançador e o resourceID (br.com.sankhya.menu.adicional.<entityName>[.N])." },
            nuControlePai: { type: "number", description: "NUCONTROLE da pasta onde o lançador será criado (TRDCON, tipo pasta 'P'/'MN'). Ver mge_menu_criar_pasta ou consultar TRDCON via mge_dbexplorer_query." },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["descricao", "entityName", "nuControlePai"]
    }
},
    handler: async (args) => {
    const requestBody = { item: { itemTipo: "L", descricao: args.descricao, nuControlePai: args.nuControlePai, params: { atributo: args.entityName, tipoLancador: "TA" } } };
    return runGuardedWrite({
        args, toolName: "mge_menu_criar_lancador_tela_adicional", requestBody,
        execute: async () => {
            const inner = `<item itemTipo="L" descricao="${xmlEscape(args.descricao)}" nuControlePai="${xmlEscape(args.nuControlePai)}"><params atributo="${xmlEscape(args.entityName)}" tipoLancador="TA"/></item>`;
            const xml = wrapServiceRequest("ConfiguracaoMenuSP.incluirAlterarItemMenu", inner, { withClientEventList: false });
            const result = await callXml("ConfiguracaoMenuSP.incluirAlterarItemMenu", xml, { module: "mge" });
            return jsonResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_menu_criar_lancador_dashboard",
    description: "Cria um LANÇADOR DE DASHBOARD (item tipo 'L', tipoLancador='DB') no menu, apontando para um dashboard do Construtor de Dashboards pelo NUDSB (equivalente a 'Lançador > Adicionar' no Construtor de Dashboards). O próprio Sankhya (ConfiguracaoMenuSP.incluirAlterarItemMenu, igual na 4.14 e na 4.36) grava o onClick '/mge/Dashboard.html5?...&nuDsb=<NUDSB>', gera o resourceID 'nuDsb.<NUDSB>[.N]' e libera o acesso para o usuário que criou. Para tela adicional use mge_menu_criar_lancador_tela_adicional. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            descricao: { type: "string", description: "Nome/descrição do lançador exibido no menu" },
            nuDsb: { type: "number", description: "NUDSB do dashboard a abrir (o número do dashboard no Construtor de Dashboards). Vira o atributo do lançador e o resourceID (nuDsb.<NUDSB>[.N])." },
            nuControlePai: { type: "number", description: "NUCONTROLE da pasta onde o lançador será criado (TRDCON, tipo pasta 'P'/'MN'). Ver mge_menu_listar_pastas ou mge_menu_criar_pasta." },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["descricao", "nuDsb", "nuControlePai"]
    }
},
    handler: async (args) => {
    if (!Number.isInteger(args.nuDsb) || args.nuDsb <= 0) {
        return { isError: true, content: [{ type: "text", text: "nuDsb deve ser o número inteiro (positivo) do dashboard." }] };
    }
    const requestBody = { item: { itemTipo: "L", descricao: args.descricao, nuControlePai: args.nuControlePai, params: { atributo: String(args.nuDsb), tipoLancador: "DB" } } };
    return runGuardedWrite({
        args, toolName: "mge_menu_criar_lancador_dashboard", requestBody,
        execute: async () => {
            const inner = `<item itemTipo="L" descricao="${xmlEscape(args.descricao)}" nuControlePai="${xmlEscape(args.nuControlePai)}"><params atributo="${xmlEscape(args.nuDsb)}" tipoLancador="DB"/></item>`;
            const xml = wrapServiceRequest("ConfiguracaoMenuSP.incluirAlterarItemMenu", inner, { withClientEventList: false });
            const result = await callXml("ConfiguracaoMenuSP.incluirAlterarItemMenu", xml, { module: "mge" });
            return jsonResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_menu_remover_item",
    description: "Remove um item de menu (pasta ou lançador) via ConfiguracaoMenuSP.removerItem, por NUCONTROLE (TRDCON). Remove em cascata a ligação com o pai; se for pasta com filhos, remova os filhos primeiro. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            nuControle: { type: "number", description: "NUCONTROLE do item de menu a remover (TRDCON)" },
            nuControlePai: { type: "number", description: "NUCONTROLE do pai (opcional, mas recomendado para remover a ligação certa quando o item aparece em mais de um lugar)" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["nuControle"]
    }
},
    handler: async (args) => {
    const requestBody = { item: { nuControle: args.nuControle, nuControlePai: args.nuControlePai } };
    return runGuardedWrite({
        args, toolName: "mge_menu_remover_item", requestBody,
        execute: async () => {
            const paiAttr = args.nuControlePai !== undefined ? ` nuControlePai="${xmlEscape(args.nuControlePai)}"` : "";
            const inner = `<item nuControle="${xmlEscape(args.nuControle)}"${paiAttr}/>`;
            const xml = wrapServiceRequest("ConfiguracaoMenuSP.removerItem", inner, { withClientEventList: false });
            const result = await callXml("ConfiguracaoMenuSP.removerItem", xml, { module: "mge" });
            return jsonResult(result.data);
        }
    });
    }
  }
];
