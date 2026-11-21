import { createEvent, updateEvent, resetEventRuntime } from "../core/event-write.js";
// Tools: mge_dd_listar_eventos, mge_dd_criar_evento, mge_dd_ativar_desativar_evento, mge_dd_remover_evento
// Leitura/remoção nativas; criação, edição e ativação usam a ponte DMEXE.
import { buildLoadRecordsInner, buildRemoveRecordInner, callXml, jsonResult, errorResult, runGuardedWrite, wrapServiceRequest } from "../core/http.js";

export default [
  {
    definition: {
    name: "mge_dd_listar_eventos",
    description: "Lista Eventos Programáveis (entidade EventoProgramavel/TSIEVP) do Dicionário de Dados, opcionalmente filtrados por instância/tabela. Somente leitura.",
    inputSchema: {
        type: "object",
        properties: {
            nomeInstancia: { type: "string", description: "Filtra por NOMEINSTANCIA (ex: Produto, Nota)" },
            apenasAtivos: { type: "boolean", description: "Se true, retorna apenas ATIVO='S'" },
            limit: { type: "number", description: "Limite de linhas (default 50)" }
        }
    }
},
    handler: async (args) => {
    let expr = "1=1";
    const params = [];
    if (args.nomeInstancia) { expr = "this.NOMEINSTANCIA = ?"; params.push({ type: "S", value: args.nomeInstancia }); }
    if (args.apenasAtivos) expr += " AND this.ATIVO = 'S'";
    const inner = buildLoadRecordsInner("EventoProgramavel", { criteriaExpression: expr, parameters: params, resourceID: "br.com.sankhya.core.cfg.DicionarioDados", limit: args.limit || 50 });
    const xml = wrapServiceRequest("CRUDServiceProvider.loadRecords", inner);
    const result = await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" });
    return jsonResult(result.data);
    }
  },
  {
    definition: {
    name: "mge_dd_criar_evento",
    description: "Cria um Evento Programável via INSERT TSIEVP pela DMEXE (Oracle/SQL Server), com NUEVENTO do gerador nativo STP_KEYGEN_TGFNUM. Não altera eventos existentes nem JARs. Descrição deve ser única na instância. Após sucesso confere o ID e reinicia a entidade; confirmar cache requer RESET_EVENTS no componente Java em cada nó. Sem o componente, retorna sucesso parcial com gravadoNoBanco=true e não se deve repetir a criação ou desativar os antigos. Sem retry automático. Suporta config em Java (RJ/className) ou Stored Procedure (SP/dbCall). ESCRITA NO ERP: dry-run por padrão. " +
        "O novo fluxo DMEXE deve ser validado no ERP; os formatos de configuração são:\n" +
        "• Tipo 'SP' (PL/SQL) — configXml: '<eventConfig><dbCall name=\"STP_NOME_DA_PROC\"/></eventConfig>'. " +
        "A procedure Oracle DEVE ter a assinatura EXATA (3 parâmetros, nessa ordem, sem IN/OUT extras): " +
        "PROCEDURE STP_X(P_TIPOEVENTO IN NUMBER, P_IDSESSAO IN VARCHAR2, P_CODUSU IN NUMBER) — " +
        "P_TIPOEVENTO vem de PersistenceEvent (0=BEFORE_INSERT,1=AFTER_INSERT,2=BEFORE_DELETE,3=AFTER_DELETE,4=BEFORE_UPDATE,5=AFTER_UPDATE,10=BEFORE_COMMIT). " +
        "⚠️ IMPORTANTE (confirmado no fonte EntityListenerDelegator.DBCall.acept()): o Sankhya NÃO tem filtro declarativo de momento no XML — <dbCall name=\"STP_X\"/> não aceita atributo de evento. " +
        "A procedure é chamada em TODOS os momentos (BEFORE/AFTER de INSERT/UPDATE/DELETE + BEFORE_COMMIT); filtrar por momento é responsabilidade da PRÓPRIA PROCEDURE testando P_TIPOEVENTO logo no início, ex: " +
        "'IF P_TIPOEVENTO != 4 THEN RETURN; END IF; -- só age em BEFORE_UPDATE'. Sem esse IF a procedure roda (e pode falhar/duplicar efeito) em todos os 7 momentos do CRUD. " +
        "Para ler/escrever campos do registro dentro da procedure, use as funções helper nativas do Sankhya sobre a tabela EXECPARAMS (chave = P_IDSESSAO): " +
        "ACT_TXT_FIELD/EVP_SET_CAMPO_TEXTO (texto), ACT_INT_FIELD/EVP_SET_CAMPO_INT (inteiro), ACT_DEC_FIELD/EVP_SET_CAMPO_DEC (decimal), ACT_DTA_FIELD/EVP_SET_CAMPO_DTA (data) — " +
        "ex: EVP_SET_CAMPO_TEXTO(P_IDSESSAO, 'NOMECAMPO', 'valor') grava de volta no VO em memória (funciona em BEFORE_*; em AFTER_* a escrita não reflete no registro já persistido). A execução funcional deve ser validada após gravar e limpar o cache; a resposta da escrita não comprova o disparo da regra. " +
        "• Tipo 'RJ' (Java) — configXml: '<eventConfig><javaCall codModulo=\"N\" className=\"pacote.Classe\" entityName=\"Tabela\"/></eventConfig>', onde codModulo é o CODMODULO de um ModuloAdicional cujo jar foi carregado via mge_modulo_upload_jar (NUNCA via saveRecord genérico — ver descrição daquela tool). " +
        "A criação do registro não comprova execução da classe. Ler classe do módulo também não comprova execução do evento; confira cache e validação funcional.",
    inputSchema: {
        type: "object",
        properties: {
            nomeInstancia: { type: "string", description: "Nome da instância/tabela alvo (ex: Produto, ou AD_TABELA para tabela personalizada)" },
            descricao: { type: "string", description: "Descrição do evento" },
            tipo: { type: "string", description: "Tipo do gatilho: 'SP' para stored procedure PL/SQL, 'RJ' para regra Java" },
            configXml: { type: "string", description: "XML cru de <eventConfig>. SP: '<eventConfig><dbCall name=\"STP_X\"/></eventConfig>' (procedure com assinatura P_TIPOEVENTO NUMBER, P_IDSESSAO VARCHAR2, P_CODUSU NUMBER). RJ: '<eventConfig><javaCall codModulo=\"42\" className=\"br.com.x.Y\" entityName=\"Tabela\"/></eventConfig>' (jar já carregado via mge_modulo_upload_jar)" },
            ativo: { type: "boolean", description: "Se o evento deve nascer ativo (default true)" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["nomeInstancia", "descricao", "configXml"]
    }
},
    handler: async (args) => {
    return createEvent(args);
    }
  },
  {
    definition: {
    name: "mge_dd_ativar_desativar_evento",
    description: "Ativa ou desativa somente o NUEVENTO informado via DMEXE (Oracle/SQL Server). Confere a instância antes de escrever e reinicia a entidade. Cache de eventos requer RESET_EVENTS no componente Java; sem confirmação retorna sucesso parcial. Não troca módulos, não altera outros eventos e não repete a gravação. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            nuEvento: { type: "number", description: "NUEVENTO do evento" },
            ativo: { type: "boolean", description: "true para ativar, false para desativar" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["nuEvento", "ativo"]
    }
},
    handler: async (args) => {
    if (typeof args.ativo !== "boolean") return errorResult("ativo deve ser booleano (true ou false). Nenhuma gravação enviada.");
    return updateEvent(args, args.nuEvento, { ATIVO: args.ativo ? "S" : "N" }, "mge_dd_ativar_desativar_evento");
    }
  },
  {
    definition: {
    name: "mge_dd_remover_evento",
    description: "Remove um Evento Programável pelo NUEVENTO. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            nuEvento: { type: "number", description: "NUEVENTO do evento a remover" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["nuEvento"]
    }
},
    handler: async (args) => {
    const requestBody = { rootEntity: "EventoProgramavel", id: { NUEVENTO: args.nuEvento } };
    return runGuardedWrite({
        args, toolName: "mge_dd_remover_evento", requestBody,
        execute: async () => {
            const inner = buildRemoveRecordInner("EventoProgramavel", { NUEVENTO: args.nuEvento }, "br.com.sankhya.core.cfg.DicionarioDados");
            const xml = wrapServiceRequest("CRUDServiceProvider.removeRecord", inner, { withClientEventList: false });
            const result = await callXml("CRUDServiceProvider.removeRecord", xml, { module: "mge", resourceID: "br.com.sankhya.core.cfg.DicionarioDados" });
            return jsonResult(result.data);
        }
    });
    }
  },
  {
    definition: {
      name: "mge_dd_reiniciar_cache_eventos",
      description: "Retoma SOMENTE o reinício da entidade e o reset EntityListenerDelegator de eventos, com confirmação dos nós via componente Java RESET_EVENTS. Não cria/edita eventos nem reenvia JAR. Use após sucesso parcial de uma escrita já confirmada. Dry-run por padrão.",
      inputSchema: { type: "object", properties: { nomeInstancia: { type: "string" }, confirm: { type: "boolean" } }, required: ["nomeInstancia"] }
    },
    handler: async (args = {}) => {
      if (typeof args.nomeInstancia !== "string" || !args.nomeInstancia.trim()) return errorResult("Informe nomeInstancia.");
      return runGuardedWrite({ args, toolName: "mge_dd_reiniciar_cache_eventos", requestBody: { nomeInstancia: args.nomeInstancia, semGravacao: true }, execute: async () => {
        const result = await resetEventRuntime([args.nomeInstancia]);
        return { ...jsonResult({ ...result, gravadoNoBanco: false, validacaoFuncionalConfirmada: false }), ...(!result.reinicioEntidades.concluido || !result.cacheEventos.confirmado ? { isError: true } : {}) };
      } });
    }
  }
];
