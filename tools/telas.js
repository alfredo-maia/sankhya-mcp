// Tools: mge_tela_reiniciar_entidade, mge_tela_checar_integridade_campos, mge_tela_importar_campos_fisicos, mge_tela_verificar_view
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
import { xmlEscape } from "../core/config.js";
import { callXml, jsonResult, runGuardedWrite, wrapServiceRequest } from "../core/http.js";

export default [
  {
    definition: {
    name: "mge_tela_reiniciar_entidade",
    description: "Reinicia o cache/metadados de uma entidade em runtime (TelasAdicionais.restartEntity, botão 'Reiniciar Unidade de Dados' do menu Outras Opções do Construtor de Telas). Força o Sankhya a recarregar a definição da entidade (campos, listeners, EVENTOS PROGRAMÁVEIS) sem precisar reiniciar o servidor inteiro — é o mecanismo correto para um Evento Programável recém-criado passar a disparar. Reinicia também as entidades filhas automaticamente. ESCRITA NO ERP (efeito colateral em runtime, não em dados): dry-run por padrão.",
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
    description: "Varre colunas físicas da tabela que ainda NÃO estão cadastradas no Dicionário de Dados (TDDCAM) e as importa automaticamente (TelasAdicionais.importarCamposAdicionais, botão 'Processar Campo(s) Adicionado(s) na Tabela' do menu Outras Opções). Útil depois de rodar um ALTER TABLE ADD COLUMN direto no banco. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            nomeTabela: { type: "string", description: "NOMETAB físico (ex: AD_TESTE_HERMES)" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["nomeTabela"]
    }
},
    handler: async (args) => {
    const requestBody = { instancia: { nometab: args.nomeTabela } };
    return runGuardedWrite({
        args, toolName: "mge_tela_importar_campos_fisicos", requestBody,
        execute: async () => {
            const inner = `<instancia nometab="${xmlEscape(args.nomeTabela)}"/>`;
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
