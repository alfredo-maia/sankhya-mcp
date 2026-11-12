// Tools: mge_tela_reiniciar_entidade, mge_tela_checar_integridade_campos, mge_tela_importar_campos_fisicos, mge_tela_verificar_view
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
import { xmlEscape } from "../core/config.js";
import { callXml, jsonResult, runGuardedWrite, wrapServiceRequest } from "../core/http.js";

export default [
  {
    definition: {
    name: "mge_tela_reiniciar_entidade",
    description: "Reinicia o cache/metadados de uma entidade em runtime (TelasAdicionais.restartEntity, botão 'Reiniciar Unidade de Dados' do menu Outras Opções do Construtor de Telas). Recarrega a definição da entidade sem reiniciar o servidor. Eventos gravados por SQL/DMEXE exigem também EntityListenerDelegator.resetListeners: use mge_dd_reiniciar_cache_eventos com o componente Java instalado. Sucesso de restartEntity sozinho não confirma o cache de eventos nem do módulo Java. Reinicia também as entidades filhas automaticamente. ESCRITA NO ERP (efeito colateral em runtime, não em dados): dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            nomeInstancia: { type: "string", description: "NOMEINSTANCIA da entidade a reiniciar (ex: AD_TESTE_HERMES, Produto)" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["nomeInstancia"]
    }
},
    handler: async (args) => {
    const requestBody = { instancia: { nomeinst: args.nomeInstancia } };
    return runGuardedWrite({
        args, toolName: "mge_tela_reiniciar_entidade", requestBody,
        execute: async () => {
            const inner = `<instancia nomeinst="${xmlEscape(args.nomeInstancia)}"/>`;
            const xml = wrapServiceRequest("TelasAdicionais.restartEntity", inner, { withClientEventList: false });
            const result = await callXml("TelasAdicionais.restartEntity", xml, { module: "mge" });
            return jsonResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_tela_checar_integridade_campos",
    description: "Remove do Dicionário de Dados (TDDCAM) os campos adicionais (ADICIONAL='S', não calculados) que não existem mais fisicamente na tabela do banco (TelasAdicionais.removerCamposSemTabela, botão 'Checar Integridade do Banco de Dados' do menu Outras Opções). Útil depois de dropar coluna direto no banco por engano. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            nomeTabela: { type: "string", description: "NOMETAB físico (ex: AD_TESTE_HERMES)" },
            nomeInstancia: { type: "string", description: "NOMEINSTANCIA lógica (normalmente igual ao nomeTabela)" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["nomeTabela", "nomeInstancia"]
    }
},
    handler: async (args) => {
    const requestBody = { instancia: { nometab: args.nomeTabela, nomeinst: args.nomeInstancia } };
    return runGuardedWrite({
        args, toolName: "mge_tela_checar_integridade_campos", requestBody,
        execute: async () => {
            const inner = `<instancia nometab="${xmlEscape(args.nomeTabela)}" nomeinst="${xmlEscape(args.nomeInstancia)}"/>`;
            const xml = wrapServiceRequest("TelasAdicionais.removerCamposSemTabela", inner, { withClientEventList: false });
            const result = await callXml("TelasAdicionais.removerCamposSemTabela", xml, { module: "mge" });
            return jsonResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_tela_importar_campos_fisicos",
    description: "Importa para o Dicionário de Dados (TDDCAM/TDDOPC, sem DDL) as colunas que existem fisicamente E que têm definição no cadastro legado de campos adicionais (TSICOL/TSITAB) (TelasAdicionais.importarCamposAdicionais, menu Outras Opções do Construtor de Telas). Coluna sem linha em TSICOL é ignorada: por isso devolve importado=\"false\" numa tabela criada por DDL, e NÃO cadastra uma tabela nova inteira. Para cadastrar uma tabela AD_ criada por DDL use mge_tela_registrar_tabela_existente; para criar uma coluna nova numa tabela já cadastrada use mge_dd_criar_campo (que faz o ALTER TABLE). Guia: sankhya://guides/construtor-telas. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            nomeTabela: { type: "string", description: "NOMETAB físico (ex: AD_TESTE_HERMES)" },
            nuInstancia: { type: "number", description: "NUINSTANCIA da tela (TDDINS). O serviço do Sankhya lê este atributo; sem ele a importação pode não achar a instância." },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["nomeTabela"]
    }
},
    handler: async (args) => {
    const nuinst = args.nuInstancia !== undefined ? ` nuinst="${xmlEscape(args.nuInstancia)}"` : "";
    const requestBody = { instancia: { nuinst: args.nuInstancia, nometab: args.nomeTabela } };
    return runGuardedWrite({
        args, toolName: "mge_tela_importar_campos_fisicos", requestBody,
        execute: async () => {
            const inner = `<instancia${nuinst} nometab="${xmlEscape(args.nomeTabela)}"/>`;
            const xml = wrapServiceRequest("TelasAdicionais.importarCamposAdicionais", inner, { withClientEventList: false });
            const result = await callXml("TelasAdicionais.importarCamposAdicionais", xml, { module: "mge" });
            return jsonResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_tela_verificar_view",
    description: "Verifica se a tabela por trás de uma instância de tela é uma VIEW do banco (TelasAdicionais.verificaSeEhView). Somente leitura, sem dry-run.",
    inputSchema: {
        type: "object",
        properties: {
            nomeTabela: { type: "string", description: "NOMETAB a verificar" }
        },
        required: ["nomeTabela"]
    }
},
    handler: async (args) => {
    const inner = `<table nometab="${xmlEscape(args.nomeTabela)}"/>`;
    const xml = wrapServiceRequest("TelasAdicionais.verificaSeEhView", inner, { withClientEventList: false });
    const result = await callXml("TelasAdicionais.verificaSeEhView", xml, { module: "mge" });
    return jsonResult(result.data);
    }
  }
];
