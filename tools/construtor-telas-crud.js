import { databaseType } from '../core/database.js';
import { updateEvent } from "../core/event-write.js";
import { findButtonEntities, restartEntities, withRestartResult } from "../core/entity-restart.js";
// Construtor de Telas: funções que a tela grava pelo CRUD do dicionário
// (CRUDServiceProvider em Instancia/TDDINS, OpcaoCampo/TDDOPC,
// AtributoCampo/TDDPCO, Ligacao/TDDLIG, CampoLigacao/TDDLGC, BotaoAcao/TSIBTA,
// EventoProgramavel/TSIEVP), a ordenação (setRecordsOrder), as rotinas de banco
// dos botões/eventos (AcaoProgramadaSP) e a localização do lançador no menu.
// Formatos conferidos nos clientes Flex e HTML5 do CadastroTelasAdicionais e nos
// listeners *DynamicListener (fonte 4.14). Guias: mge_guia / sankhya://guides/*.
import { buildButtonUpdate, executeDmexe, safeDmexeError } from "../core/dmexe.js";
import { xmlEscape } from "../core/config.js";
import { buildLoadRecordsInner, buildRemoveRecordInner, callJson, callXml, errorResult, jsonResult, runGuardedWrite, textResult, wrapServiceRequest } from "../core/http.js";
import { saveRecordRouted } from "../core/relay.js";

const DD = "br.com.sankhya.core.cfg.DicionarioDados";
const CONFIRM = { type: "boolean", description: "true para executar de fato. Sem ele, só mostra o que seria enviado (dry-run)." };
const g = (t) => `Guia: mge_guia tema="${t}".`;
const ESCRITA = (t) => `ESCRITA NO ERP: dry-run por padrão, use confirm=true para executar. ${g(t)}`;
const LEITURA = (t) => `Somente leitura. ${g(t)}`;
const cd = (v) => `<![CDATA[${String(v).replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;
const tags = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `<${k}>${cd(v)}</${k}>`).join("");

// resourceID: tela de origem da gravação (padrão: Dicionário de Dados, o mesmo que
// as leituras usam). Sem ele, a camada de autorização das
// versões novas recusa o saveRecord das entidades do dicionário ("Não autorizado").
export function saveRecordXml(rootEntity, { fields = {}, key, oldKey, foreignKey, resourceID = DD } = {}) {
    return `<dataSet rootEntity="${xmlEscape(rootEntity)}"${resourceID ? ` resourceID="${xmlEscape(resourceID)}"` : ""} includePresentationFields="S"><entity path=""><fieldset list="*"/></entity><dataRow>`
        + `<localFields>${tags(fields)}</localFields>`
        + (key ? `<key>${tags(key)}</key>` : "") + (oldKey ? `<oldKey>${tags(oldKey)}</oldKey>` : "")
        + (foreignKey ? `<foreingKey>${tags(foreignKey)}</foreingKey>` : "") + `</dataRow></dataSet>`;
}

function faltando(args, req) {
    const f = req.filter(k => args?.[k] === undefined || args?.[k] === null);
    return f.length ? errorResult(`Parâmetros obrigatórios ausentes: ${f.join(", ")}. Nenhuma chamada enviada ao ERP.`) : null;
}
const xmlCall = async (service, inner, events = true) => {
    // saveRecord de entidade travada (Campo/BotaoAcao/EventoProgramavel) é roteado
    // pelo relay interno (ServiceCaller) quando aplicável; as demais vão direto.
    if (service === "CRUDServiceProvider.saveRecord") {
        return jsonResult(await saveRecordRouted({ innerXml: inner, resourceID: DD, clientEvents: events }));
    }
    return jsonResult((await callXml(service, wrapServiceRequest(service, inner, { withClientEventList: events }), { module: "mge", resourceID: DD })).data);
};
const load = (entity, expr, params, limit = 500) => xmlCall("CRUDServiceProvider.loadRecords", buildLoadRecordsInner(entity, { criteriaExpression: expr, parameters: params, resourceID: DD, limit }));

function def(name, description, properties, required = [], write = false) {
    return { name, description, inputSchema: { type: "object", properties: write ? { ...properties, confirm: CONFIRM } : properties, required } };
}
function writeTool(name, description, properties, required, plan) {
    return {
        definition: def(name, description, properties, required, true),
        handler: async (args = {}) => {
            const erro = faltando(args, required);
            if (erro) return erro;
            const p = plan(args);
            if (p.error) return errorResult(p.error + " Nenhuma chamada enviada ao ERP.");
            return runGuardedWrite({ args, toolName: name, requestBody: { serviceName: p.service, requestBody: p.preview ?? p.inner }, execute: p.run || (() => xmlCall(p.service, p.inner, p.events !== false)) });
        }
    };
}
function readTool(name, description, properties, required, run) {
    return { definition: def(name, description, properties, required), handler: async (args = {}) => faltando(args, required) || run(args) };
}

const nuCampo = { type: "number", description: "NUCAMPO (TDDCAM; veja mge_dd_listar_campos)." };
const nuInst = (d) => ({ type: "number", description: d });
const ENTIDADES_ORDEM = { Campo: ["NUCAMPO"], OpcaoCampo: ["NUCAMPO", "VALOR"], BotaoAcao: ["IDBTNACAO"], EventoProgramavel: ["NUEVENTO"] };

// Achata a árvore do montarMenu em "nuControle | Pasta > Subpasta" (o JSON bruto da
// MOTA passa de 110 mil caracteres, acima do que o agente recebe numa resposta).
const semAcento = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export function pastasDoMenu(itens, filtro) {
    const out = [];
    const f = semAcento(filtro);
    const andar = (lista, caminho) => {
        for (const it of [].concat(lista || [])) {
            const c = caminho ? `${caminho} > ${it.descricao}` : String(it.descricao);
            if (!f || semAcento(c).includes(f)) out.push(`${it.nuControle} | ${c}${it.adicional === "S" ? " (adicional)" : ""}`);
            andar(it.item, c);
        }
    };
    andar(itens, "");
    return out;
}

export default [
    // ───────────── Telas (Instancia / TDDINS) ─────────────
    readTool("mge_tela_listar_telas",
        `Lista as telas do Construtor (instâncias TDDINS): número (NUINSTANCIA), nome, descrição, tabela, categoria, descrição da tela, resourceID e expressão. Por padrão traz só telas adicionais principais (ADICIONAL='S', sem pai, sem TIPOFORM), como a lista do Construtor. É o ponto de partida para achar o NUINSTANCIA usado nas outras ferramentas. ${LEITURA("telas")}`,
        { filtro: { type: "string", description: "Parte do nome da tabela, da instância ou da descrição (LIKE, sem %)." }, sistema: { type: "boolean", description: "true lista as instâncias do SISTEMA (como a tela Dicionário de Dados), em vez das telas adicionais do Construtor." }, incluirDetalhes: { type: "boolean", description: "true inclui telas detalhe, filhas (_AD001) e formulários." }, nomeInstancia: { type: "string", description: "Busca exata por NOMEINSTANCIA (qualquer tela, inclusive do sistema)." } }, [],
        (x) => {
            if (x.nomeInstancia) return load("Instancia", "this.NOMEINSTANCIA = ?", [{ type: "S", value: x.nomeInstancia }]);
            let e = x.sistema ? "(this.ADICIONAL IS NULL OR this.ADICIONAL <> 'S') AND this.NUINSTANCIAEXT IS NULL" : "this.ADICIONAL = 'S' AND this.NUINSTANCIAEXT IS NULL";
            if (!x.incluirDetalhes) e += " AND this.NUINSTANCIAPAI IS NULL AND this.TIPOFORM IS NULL";
            const p = [];
            if (x.filtro) { e += " AND (UPPER(this.NOMETAB) LIKE ? OR UPPER(this.NOMEINSTANCIA) LIKE ? OR UPPER(this.DESCRINSTANCIA) LIKE ?)"; const v = `%${String(x.filtro).toUpperCase()}%`; p.push({ type: "S", value: v }, { type: "S", value: v }, { type: "S", value: v }); }
            return load("Instancia", e, p, 200);
        }),
    writeTool("mge_tela_editar_tela",
        `Edita o cabeçalho de uma tela do Construtor (TDDINS): descrição (DESCRINSTANCIA), categoria do menu (CATEGORIA) e texto de descrição da tela (DESCRTELA, até 3999 caracteres). Nome da tabela e da instância não mudam. Para expressão e campo de apresentação da tabela use mge_tela_salvar_atributos_tabela. ${ESCRITA("telas")}`,
        { nuInstancia: nuInst("NUINSTANCIA da tela."), descricao: { type: "string" }, categoria: { type: "string" }, descricaoTela: { type: "string" } }, ["nuInstancia"],
        (x) => {
            const fields = { DESCRINSTANCIA: x.descricao, CATEGORIA: x.categoria, DESCRTELA: x.descricaoTela };
            if (Object.values(fields).every(v => v === undefined)) return { error: "Informe descricao, categoria ou descricaoTela." };
            return { service: "CRUDServiceProvider.saveRecord", inner: saveRecordXml("Instancia", { fields, key: { NUINSTANCIA: x.nuInstancia } }) };
        }),

    // ───────────── Lista de opções (OpcaoCampo / TDDOPC) ─────────────
    readTool("mge_tela_listar_opcoes",
        `Lista as opções de um campo "Lista de opções" (TDDOPC): VALOR gravado no banco, OPCAO (texto mostrado), PADRAO e ORDEM. ${LEITURA("opcoes")}`,
        { nuCampo }, ["nuCampo"],
        (x) => load("OpcaoCampo", "this.NUCAMPO = ?", [{ type: "I", value: x.nuCampo }])),
    writeTool("mge_tela_salvar_opcao",
        `Inclui ou altera uma opção de um campo "Lista de opções" (botão Opções do campo no Construtor; TDDOPC). Para incluir, informe só nuCampo, valor e descricao. Para trocar o texto de uma opção existente, informe o mesmo valor e a nova descricao com alterar=true. Para trocar o VALOR (parte da chave), informe valorAnterior. Regras: VALOR até 15 caracteres, mas campo texto de lista (S+O) tem coluna VARCHAR(10), então use até 10; em campo inteiro (I) o valor é numérico; o campo precisa ter TIPOAPRESENTACAO='O' (crie ou edite com mge_dd_criar_campo/mge_dd_editar_campo). PADRAO é gravado como 'N' salvo padrao=true; para marcar a padrão e desmarcar as demais use mge_tela_definir_opcao_padrao. ${ESCRITA("opcoes")}`,
        { nuCampo, valor: { type: "string", description: "Valor gravado no banco." }, descricao: { type: "string", description: "Texto mostrado ao usuário (OPCAO)." }, padrao: { type: "boolean" }, ordem: { type: "number" }, alterar: { type: "boolean", description: "true altera a opção existente com este valor." }, valorAnterior: { type: "string", description: "Valor atual, quando o próprio valor vai mudar." } },
        ["nuCampo", "valor", "descricao"],
        (x) => {
            if (String(x.valor).length > 15) return { error: "VALOR passa de 15 caracteres (CORE_E05288)." };
            const fields = { VALOR: x.valor, OPCAO: x.descricao, ORDEM: x.ordem, PADRAO: x.padrao === undefined && (x.alterar || x.valorAnterior) ? undefined : (x.padrao ? "S" : "N") };
            const old = x.valorAnterior !== undefined ? { NUCAMPO: x.nuCampo, VALOR: x.valorAnterior } : null;
            const inner = old ? saveRecordXml("OpcaoCampo", { fields, key: { NUCAMPO: x.nuCampo, VALOR: x.valor }, oldKey: old })
                : x.alterar ? saveRecordXml("OpcaoCampo", { fields: { OPCAO: x.descricao, ORDEM: x.ordem, PADRAO: x.padrao === undefined ? undefined : (x.padrao ? "S" : "N") }, key: { NUCAMPO: x.nuCampo, VALOR: x.valor } })
                    : saveRecordXml("OpcaoCampo", { fields, foreignKey: { NUCAMPO: x.nuCampo } });
            return { service: "CRUDServiceProvider.saveRecord", inner };
        }),
    writeTool("mge_tela_remover_opcao",
        `Remove uma opção de um campo "Lista de opções" (TDDOPC). Registros que já gravaram esse valor continuam com ele no banco, mas a tela deixa de mostrar o texto. ${ESCRITA("opcoes")}`,
        { nuCampo, valor: { type: "string" } }, ["nuCampo", "valor"],
        (x) => ({ service: "CRUDServiceProvider.removeRecord", events: false, inner: buildRemoveRecordInner("OpcaoCampo", { NUCAMPO: x.nuCampo, VALOR: x.valor }, DD) })),

    // ───────────── Propriedades do campo (AtributoCampo / TDDPCO) ─────────────
    readTool("mge_tela_listar_propriedades_campo",
        `Lista todas as propriedades gravadas para um campo (TDDPCO: NOME e VALOR), inclusive as que não aparecem no popup Atributos, como UIType, useSelectDistinct, PKOrder e filter*. ${LEITURA("propriedades")}`,
        { nuCampo }, ["nuCampo"],
        (x) => load("AtributoCampo", "this.NUCAMPO = ?", [{ type: "I", value: x.nuCampo }])),
    writeTool("mge_tela_remover_propriedade_campo",
        `Apaga uma propriedade de um campo (linha TDDPCO). A tela do Construtor não tem esse botão; use para desfazer uma propriedade gravada por engano. Para incluir ou alterar propriedades use mge_tela_salvar_atributos_campo. Depois chame mge_tela_reiniciar_entidade. Não use em nullable (a coluna física não volta) nem em PKOrder de VIEW (use mge_tela_remover_campo_pk). ${ESCRITA("propriedades")}`,
        { nuCampo, nome: { type: "string", description: "NOME da propriedade, com a grafia exata (ex.: UIType)." } }, ["nuCampo", "nome"],
        (x) => ["nullable", "PKOrder"].includes(x.nome) ? { error: `Não remova ${x.nome} por aqui.` }
            : { service: "CRUDServiceProvider.removeRecord", events: false, inner: buildRemoveRecordInner("AtributoCampo", { NUCAMPO: x.nuCampo, NOME: x.nome }, DD) }),

    // ───────────── Ligações (Ligacao TDDLIG / CampoLigacao TDDLGC) ─────────────
    readTool("mge_tela_listar_ligacoes",
        `Lista as ligações de uma tela (aba Ligações do Construtor; TDDLIG) com os campos de cada uma (TDDLGC): instância destino, tipo (TIPLIGACAO), cascatas INSERIR/ALTERAR/EXCLUIR, OBRIGATORIA, EXPRESSAO, CONDICAO, NOMELIGACAO (nome da FK) e se é adicional. ${LEITURA("ligacoes")}`,
        { nuInstancia: nuInst("NUINSTANCIA de origem (a tela)."), nuInstanciaDestino: nuInst("Opcional: só os campos desta ligação.") }, ["nuInstancia"],
        async (x) => {
            const lig = await load("Ligacao", "this.NUINSTORIG = ?" + (x.nuInstanciaDestino ? " AND this.NUINSTDEST = ?" : ""), [{ type: "I", value: x.nuInstancia }, ...(x.nuInstanciaDestino ? [{ type: "I", value: x.nuInstanciaDestino }] : [])]);
            const cam = await load("CampoLigacao", "this.NUINSTORIG = ?" + (x.nuInstanciaDestino ? " AND this.NUINSTDEST = ?" : ""), [{ type: "I", value: x.nuInstancia }, ...(x.nuInstanciaDestino ? [{ type: "I", value: x.nuInstanciaDestino }] : [])]);
            return jsonResult({ ligacoes: lig.content[0].text, camposDasLigacoes: cam.content[0].text });
        }),
    writeTool("mge_tela_editar_ligacao",
        `Edita uma ligação existente (TDDLIG). O que a tela permite (popup Avançado de ligação adicional) é a EXPRESSAO, que junta filtro do formulário, parâmetros e condição SQL: "@form-filter[expr]@ref-param[nome=valor;nome2=valor]this.ATIVO = 'S'". Parâmetros @ref-param usuais: description, allowpersonalizedfilter, show-on-ui, auto-search, force-one-to-one, sorted-by, merge-on-root, include-in-deep-copy. Além da tela, o dicionário aceita: tipo (TIPLIGACAO I=inner, L=left), inserir/alterar/excluir (cascata S/N nas operações do registro pai para o filho), obrigatoria (S/N) e condicao (BeanShell). Para o texto mostrado ao lado do código use mge_tela_salvar_campo_apresentacao_ligacao. Reinicia a entidade de origem. ${ESCRITA("ligacoes")}`,
        {
            nuInstanciaOrigem: nuInst("NUINSTORIG."), nuInstanciaDestino: nuInst("NUINSTDEST."),
            expressao: { type: "string" }, tipo: { type: "string", enum: ["I", "L"] }, inserir: { type: "boolean" }, alterar: { type: "boolean" }, excluir: { type: "boolean" }, obrigatoria: { type: "boolean" }, condicao: { type: "string" }
        }, ["nuInstanciaOrigem", "nuInstanciaDestino"],
        (x) => {
            const sn = (v) => v === undefined ? undefined : (v ? "S" : "N");
            const fields = { EXPRESSAO: x.expressao, TIPLIGACAO: x.tipo, INSERIR: sn(x.inserir), ALTERAR: sn(x.alterar), EXCLUIR: sn(x.excluir), OBRIGATORIA: sn(x.obrigatoria), CONDICAO: x.condicao };
            if (Object.values(fields).every(v => v === undefined)) return { error: "Informe ao menos um atributo para alterar." };
            return { service: "CRUDServiceProvider.saveRecord", inner: saveRecordXml("Ligacao", { fields, key: { NUINSTORIG: x.nuInstanciaOrigem, NUINSTDEST: x.nuInstanciaDestino } }) };
        }),
    writeTool("mge_tela_remover_ligacao",
        `Remove uma ligação adicional (TDDLIG e seus campos TDDLGC) e a FK física correspondente (NOMELIGACAO). Só ligações adicionais (ADICIONAL='S'); as do sistema são recusadas (CORE_E02457). Reinicia a origem e remove a instância filha _ADnnn que ficar sem uso. Os campos locais continuam existindo. ${ESCRITA("ligacoes")}`,
        { nuInstanciaOrigem: nuInst("NUINSTORIG."), nuInstanciaDestino: nuInst("NUINSTDEST.") }, ["nuInstanciaOrigem", "nuInstanciaDestino"],
        (x) => ({ service: "CRUDServiceProvider.removeRecord", events: false, inner: buildRemoveRecordInner("Ligacao", { NUINSTORIG: x.nuInstanciaOrigem, NUINSTDEST: x.nuInstanciaDestino }, DD) })),

    // ───────────── Ordem (setRecordsOrder) ─────────────
    writeTool("mge_tela_ordenar_registros",
        `Define a ordem (coluna ORDEM, de 1 em diante, na ordem da lista) de campos da tela ("Definir ordem dos campos"), opções de uma lista, botões de ação ou eventos (CRUDServiceProvider.setRecordsOrder, como a tela HTML5). Envie todos os itens na ordem desejada; itens fora da lista mantêm a ordem antiga. Para Campo informe entidadeReiniciar (NOMEINSTANCIA) para a tela recarregar. ${ESCRITA("campos")}`,
        {
            entidade: { type: "string", enum: Object.keys(ENTIDADES_ORDEM), description: "Campo (chave NUCAMPO), OpcaoCampo (NUCAMPO+VALOR), BotaoAcao (IDBTNACAO), EventoProgramavel (NUEVENTO)." },
            chaves: { type: "array", description: "Chaves na ordem desejada, ex.: [{\"NUCAMPO\": 10}, {\"NUCAMPO\": 12}].", items: { type: "object" } },
            entidadeReiniciar: { type: "string", description: "NOMEINSTANCIA a reiniciar (para Campo, a tela)." }
        }, ["entidade", "chaves"],
        (x) => {
            const pks = ENTIDADES_ORDEM[x.entidade];
            if (!pks) return { error: `entidade deve ser ${Object.keys(ENTIDADES_ORDEM).join(", ")}.` };
            if (!Array.isArray(x.chaves) || !x.chaves.length || x.chaves.some(c => pks.some(k => c?.[k] === undefined))) return { error: `Cada item de chaves precisa de ${pks.join(" e ")}.` };
            const requestBody = { entity: { name: x.entidade, startIndex: "1", column: "ORDEM", ...(x.entidadeReiniciar ? { entityToRestart: x.entidadeReiniciar } : {}), pk: x.chaves.map(c => Object.fromEntries(pks.map(k => [k, { $: String(c[k]) }]))) } };
            return { service: "CRUDServiceProvider.setRecordsOrder", inner: requestBody, run: async () => jsonResult((await callJson("CRUDServiceProvider.setRecordsOrder", requestBody, { resourceID: DD })).data) };
        }),

    // ───────────── Botões e eventos: edição ─────────────
    writeTool("mge_tela_editar_botao",
        `Edita um botão de ação da tela por UPDATE TSIBTA via ponte DMEXE (Oracle/SQL Server, conforme o perfil), numa única transação, sem retry. Exige ponte DMEXE instalada; após gravar chama TelasAdicionais.restartEntity nas entidades associadas ao botão, incluindo origem/destino se NOMEINSTANCIA mudar. Falha de reinício é sucesso parcial; nunca repita a edição por isso. Campos: DESCRICAO, TIPO (LC lançador, RJ rotina Java, SC JavaScript, SP procedure), CONFIG (XML <actionConfig> cru; a ferramenta grava o XML no CLOB, sem base64 no banco: <javaCall codModulo="" className="" refreshType="SEL|ALL|NONE|PARENT|MASTER" txManual="false"/>, <dbCall name="PROC" refreshType="" rootEntity=""/>, <runScript entityName="" refreshType=""><![CDATA[js]]></runScript> ou <laucher resourceID=""/> — grafia do produto — seguido de <params><promptParam label name paramType required/></params>), CONTROLAACESSO (S/N), RESOURCEID (telas onde o botão aparece), TECLAATALHO, ORDEM, CODMODULO. ${ESCRITA("botoes-eventos")}`,
        { idBtnAcao: { type: "number", description: "IDBTNACAO (mge_dd_listar_botoes)." }, campos: { type: "object", description: "Ex.: { \"DESCRICAO\": \"Gerar PIX\", \"CONFIG\": \"<actionConfig>...</actionConfig>\" }" } }, ["idBtnAcao", "campos"],
        (x) => {
            try {
                const plsql = buildButtonUpdate(x.idBtnAcao, x.campos);
                return { service: "CRUDServiceProvider.saveRecord", preview: { banco: databaseType(), via: "DMEXE", rootEntity: "DMEXE", tabela: "TSIBTA", idBtnAcao: x.idBtnAcao, campos: x.campos, plsql, reinicioEntidades: { automatico: true, servico: "TelasAdicionais.restartEntity", descoberta: "NOMEINSTANCIA do botão antes da edição + nova NOMEINSTANCIA, sem duplicatas" } },
                    run: async () => {
                        let entidades, resultado;
                        try { entidades = await findButtonEntities(x.idBtnAcao); }
                        catch (e) { return errorResult(`Falha na descoberta da entidade do botão: ${safeDmexeError(e.message)}. Nenhuma gravação foi enviada à DMEXE.`); }
                        try { resultado = await executeDmexe(plsql); }
                        catch (e) {
                            return errorResult(`Falha ao editar botão via DMEXE: ${safeDmexeError(e.message)}. Confira o estado no ERP antes de repetir; a falha de resposta não comprova rollback.`);
                        }
                        const reinicio = await restartEntities([...entidades, x.campos.NOMEINSTANCIA]);
                        return withRestartResult({ ...resultado, gravadoNoBanco: true, idBtnAcao: x.idBtnAcao,
                            aviso: "Reinício de entidade é distinto da invalidação do cache do módulo Java. Reabra a tela e valide o botão no ERP." }, reinicio);
                    } };
            } catch (e) { return { error: e.message }; }
        }),
    {
        definition: def("mge_tela_editar_evento",
            `Edita somente o NUEVENTO informado por UPDATE TSIEVP via DMEXE (Oracle/SQL Server). Campos: DESCRICAO, TIPO (RJ/SP), CONFIG (XML <eventConfig> cru, sem base64), ATIVO (S/N), RESOURCEID, ORDEM e NOMEINSTANCIA. Não altera JAR nem outros eventos. Após sucesso reinicia a instância anterior/nova e solicita RESET_EVENTS no componente Java em todos os nós. Sem confirmação do cache, retorna gravadoNoBanco=true com sucesso parcial: não repita a escrita nem desative eventos antigos antes da conferência. ${ESCRITA("botoes-eventos")}`,
            { nuEvento: { type: "number", description: "NUEVENTO (mge_dd_listar_eventos)." }, campos: { type: "object" } }, ["nuEvento", "campos"], true),
        handler: async (args = {}) => faltando(args, ["nuEvento", "campos"]) || updateEvent(args, args.nuEvento, args.campos)
    },
    readTool("mge_tela_listar_classes_modulo",
        `Lista as classes de um Módulo Java que podem ser usadas num botão de ação (interface ActionButtonsCtx) ou num evento programável (EventoProgramavelCtx), como o seletor de classe do Construtor (AcaoProgramadaSP.getAcoesModulo). Use para conferir se o JAR instalado tem a classe antes de configurar o botão/evento. ${LEITURA("botoes-eventos")}`,
        { codModulo: { type: "number" }, evento: { type: "boolean", description: "true para classes de evento; padrão: botão." } }, ["codModulo"],
        async (x) => jsonResult((await callJson("AcaoProgramadaSP.getAcoesModulo", { modulo: { codModulo: x.codModulo, interfaceName: "br.com.sankhya.modelcore.actionbutton." + (x.evento ? "EventoProgramavelCtx" : "ActionButtonsCtx") } })).data)),
    readTool("mge_tela_procedure_existe",
        `Verifica se a procedure de um botão/evento do tipo SP existe no banco (AcaoProgramadaSP.procedureExists). ${LEITURA("botoes-eventos")}`,
        { procName: { type: "string" } }, ["procName"],
        async (x) => jsonResult((await callJson("AcaoProgramadaSP.procedureExists", { action: { procName: String(x.procName).toUpperCase() } })).data)),
    writeTool("mge_tela_criar_procedure_padrao",
        `"Criar rotina de banco" do Construtor: gera no banco o esqueleto da procedure de um botão (IDBTNACAO) ou evento (NUEVENTO) do tipo SP, com a assinatura que o Sankhya chama (AcaoProgramadaSP.createStoredProcedure). Grave antes o botão/evento com CONFIG <dbCall name="..."/>. Executa DDL no banco. ${ESCRITA("botoes-eventos")}`,
        { idBtnAcao: { type: "number" }, nuEvento: { type: "number" } }, [],
        (x) => {
            if (!x.idBtnAcao === !x.nuEvento) return { error: "Informe idBtnAcao (botão) ou nuEvento (evento), um dos dois." };
            const body = { dbCall: { ...(x.nuEvento ? { NUEVENTO: x.nuEvento } : { IDBTNACAO: x.idBtnAcao }), interfaceName: "br.com.sankhya.modelcore.actionbutton." + (x.nuEvento ? "EventoProgramavelCtx" : "ActionButtonsCtx") } };
            return { service: "AcaoProgramadaSP.createStoredProcedure", inner: body, run: async () => jsonResult((await callJson("AcaoProgramadaSP.createStoredProcedure", body)).data) };
        }),
    writeTool("mge_tela_apagar_procedure",
        `"Apagar rotina de banco" do Construtor: DROP da procedure de um botão/evento SP (AcaoProgramadaSP.dropStoredProcedure). Irreversível: guarde o fonte antes (mge_dbexplorer_query em USER_SOURCE). ${ESCRITA("botoes-eventos")}`,
        { procName: { type: "string" } }, ["procName"],
        (x) => { const body = { action: { procName: String(x.procName).toUpperCase() } }; return { service: "AcaoProgramadaSP.dropStoredProcedure", inner: body, run: async () => jsonResult((await callJson("AcaoProgramadaSP.dropStoredProcedure", body)).data) }; }),

    // ───────────── Menu: localizar e renomear lançador ─────────────
    readTool("mge_menu_listar_pastas",
        `Lista as pastas ativas do menu (ConfiguracaoMenuSP.montarMenu) em formato compacto, uma por linha: "nuControle | caminho completo", para escolher o nuControlePai de mge_menu_criar_lancador_tela_adicional ("Lançador > Adicionar" do Construtor). Use filtro para achar a pasta pelo nome (ex.: "Financeiro"); sem filtro, a lista pode ter centenas de linhas. ${LEITURA("telas")}`,
        { filtro: { type: "string", description: "Parte do nome da pasta ou do caminho (sem acento não importa)." }, limite: { type: "number", description: "Máximo de linhas (default 300)." } }, [],
        async (x) => {
            const r = await callJson("ConfiguracaoMenuSP.montarMenu", { param: { somentePastas: "true", somenteAtivos: "true" } });
            const raiz = r.data?.responseBody?.menus?.menuAtivo?.item;
            if (!raiz) return jsonResult(r.data);
            const linhas = pastasDoMenu(raiz, x.filtro);
            const limite = Number(x.limite) > 0 ? Number(x.limite) : 300;
            return textResult(`${linhas.length} pasta(s)${x.filtro ? ` com "${x.filtro}"` : ""}${linhas.length > limite ? `; mostrando ${limite} (use filtro)` : ""}. nuControle | caminho\n` + linhas.slice(0, limite).join("\n"));
        }),
    readTool("mge_menu_localizar_lancador",
        `"Lançador > Localizar" do Construtor: mostra onde estão no menu os lançadores de uma tela adicional (nuControle, caminho e descrição). ${LEITURA("telas")}`,
        { nomeInstancia: { type: "string", description: "NOMEINSTANCIA da tela." } }, ["nomeInstancia"],
        async (x) => {
            const r = await callJson("ConfiguracaoMenuSP.getLocalizacaoLancador", { params: { atributo: x.nomeInstancia, tipoLancador: "TA", getTipoRel: "" } });
            const c = r.data?.responseBody?.controle;
            if (String(r.data?.status) === "1" && (!c || (Array.isArray(c) && !c.length))) return textResult(`Nenhum lançador de ${x.nomeInstancia} no menu. Para criar: mge_menu_listar_pastas (com filtro) e mge_menu_criar_lancador_tela_adicional.`);
            return jsonResult(r.data);
        }),
    writeTool("mge_menu_renomear_item",
        `Troca a descrição de um item de menu (lançador ou pasta) por nuControle (ConfiguracaoMenuSP.alterarDescricaoMenu). ${ESCRITA("telas")}`,
        { nuControle: { type: "number" }, descricao: { type: "string" } }, ["nuControle", "descricao"],
        (x) => { const body = { item: { nuControle: x.nuControle, descricao: x.descricao } }; return { service: "ConfiguracaoMenuSP.alterarDescricaoMenu", inner: body, run: async () => jsonResult((await callJson("ConfiguracaoMenuSP.alterarDescricaoMenu", body)).data) }; })
];
