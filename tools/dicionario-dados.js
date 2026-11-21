// Tools: mge_dd_listar_tabelas, mge_dd_listar_campos, mge_dd_criar_tabela_personalizada, mge_dd_remover_tabela_personalizada, mge_dd_criar_campo, mge_dd_editar_campo, mge_dd_remover_campo, mge_dd_criar_vinculo
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
import { xmlEscape } from "../core/config.js";
import { planFieldSize, fieldWriteResult } from '../core/field-plan.js';
import { buildLoadRecordsInner, buildRemoveRecordInner, buildSaveRecordInner, callXml, errorResult, jsonResult, runGuardedWrite, wrapServiceRequest } from "../core/http.js";

// Corpo de TelasAdicionais.createUserTable (CreateTableWizard do Construtor):
// tela simples, detalhe (parentEntity) ou hierárquica (mask/presField).
export function buildCreateUserTableXml(args) {
    const e = (v) => xmlEscape(v);
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(String(args.nomeTabela || ""))) throw new Error("nomeTabela: só letras e números, começando por letra (o Sankhya prefixa AD_).");
    const auto = args.semAutoNumeracao ? null : (args.campoAutoNumeracao || "CODIGO");
    const pk = args.camposPk?.length ? args.camposPk : [{ id: auto || "CODIGO", descricao: auto || "CODIGO", tipo: "I" }];
    const h = args.hierarquia;
    if (h) {
        if (!/^[#.]+$/.test(h.mascara || "") || (h.mascara.match(/#/g) || []).length > 10) throw new Error("hierarquia.mascara: só # e ., até 10 dígitos.");
        if (pk.length !== 1 || pk[0].tipo !== "I") throw new Error("Tela hierárquica aceita um só campo de PK, inteiro.");
    }
    if (auto && !pk.some(c => c.id.toUpperCase() === auto.toUpperCase())) throw new Error(`campoAutoNumeracao ${auto} não está em camposPk.`);
    if (auto && !["I", "F"].includes(pk.find(c => c.id.toUpperCase() === auto.toUpperCase()).tipo)) throw new Error("campoAutoNumeracao precisa ser I ou F.");
    const masc = h ? (h.parametroMascara || ("MASC_" + String(args.nomeTabela).toUpperCase().slice(0, 10))).slice(0, 15) : null;
    const fields = pk.map(c => `<field id="${e(c.id)}" description="${e(c.descricao)}" type="${e(c.tipo)}" presentationType="${e(c.apresentacao || "P")}" isSearchField="S" isVisibleInSearchGrid="S"${c.opcaoPadrao ? ` defaultOption="${e(c.opcaoPadrao)}"` : ""}>`
        + (c.opcoes || []).map(o => `<option value="${e(o.valor)}" description="${e(o.descricao)}"/>`).join("")
        + (masc ? `<attribute name="mascaraHierarquia" value="${e(masc)}"/>` : "") + `</field>`).join("");
    return `<table name="${e(args.nomeTabela)}" description="${e(args.descricao)}"`
        + (args.tipoForm ? ` tipoForm="${e(args.tipoForm)}"` : "") + (args.entidadePai ? ` parentEntity="${e(args.entidadePai)}"` : "")
        + (h ? ` mask="${e(h.mascara)}" presField="${e(h.campoApresentacao || "DESCRICAO")}" presFieldDesc="${e(h.descricaoCampoApresentacao || "Descrição")}"` : "")
        + `><pk${auto ? ` autoNumField="${e(auto)}"` : ""}>${fields}</pk></table>`;
}

export default [
  {
    definition: {
    name: "mge_dd_listar_tabelas",
    description: "Lista tabelas do Dicionário de Dados (entidade Tabela/TDDTAB), nativas ou adicionais (AD_*). Somente leitura.",
    inputSchema: {
        type: "object",
        properties: {
            nomeTabela: { type: "string", description: "Filtra por NOMETAB exato (ex: TGFPRO). Se omitido, lista as primeiras tabelas conforme filtro." },
            filtroLike: { type: "string", description: "Filtro LIKE em NOMETAB ou DESCRTAB (ex: 'AD_%' para tabelas adicionais)" },
            limit: { type: "number", description: "Limite de linhas (default 50)" }
        }
    }
},
    handler: async (args) => {
    let expr = "1=1";
    const params = [];
    if (args.nomeTabela) { expr = "this.NOMETAB = ?"; params.push({ type: "S", value: args.nomeTabela }); }
    else if (args.filtroLike) { expr = "this.NOMETAB LIKE ? OR this.DESCRTAB LIKE ?"; params.push({ type: "S", value: args.filtroLike }, { type: "S", value: args.filtroLike }); }
    const inner = buildLoadRecordsInner("Tabela", { criteriaExpression: expr, parameters: params, resourceID: "br.com.sankhya.core.cfg.DicionarioDados", limit: args.limit || 50 });
    const xml = wrapServiceRequest("CRUDServiceProvider.loadRecords", inner);
    const result = await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" });
    return jsonResult(result.data);
    }
  },
  {
    definition: {
    name: "mge_dd_listar_campos",
    description: "Lista campos (entidade Campo/TDDCAM) de uma tabela nativa ou personalizada, incluindo campos adicionais (ADICIONAL=S). Somente leitura.",
    inputSchema: {
        type: "object",
        properties: {
            nomeTabela: { type: "string", description: "Nome da tabela (ex: TGFPRO, AD_MINHATABELA)" },
            apenasAdicionais: { type: "boolean", description: "Se true, retorna apenas campos com ADICIONAL='S'" }
        },
        required: ["nomeTabela"]
    }
},
    handler: async (args) => {
    let expr = "this.NOMETAB = ?";
    const params = [{ type: "S", value: args.nomeTabela }];
    if (args.apenasAdicionais) expr += " AND this.ADICIONAL = 'S'";
    const inner = buildLoadRecordsInner("Campo", { criteriaExpression: expr, parameters: params, resourceID: "br.com.sankhya.core.cfg.DicionarioDados", limit: 500 });
    const xml = wrapServiceRequest("CRUDServiceProvider.loadRecords", inner);
    const result = await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" });
    return jsonResult(result.data);
    }
  },
  {
    definition: {
    name: "mge_dd_criar_tabela_personalizada",
    description: "Assistente \"Nova tela\" do Construtor (TelasAdicionais.createUserTable): cria a tela e a tabela só com a PK; os demais campos vêm depois, um a um, com mge_dd_criar_campo. Use para tela DETALHE (mestre-detalhe, entidadePai) ou HIERÁRQUICA (hierarquia), que só o assistente faz. Para \"criar uma tabela\" com seus campos, use mge_tela_criar_tabela (uma chamada). Recusa se a tabela já existir (CORE_E03093). Guia: mge_guia tema=\"telas\". ESCRITA NO ERP: dry-run por padrão, use confirm=true para executar.",
    inputSchema: {
        type: "object",
        properties: {
            nomeTabela: { type: "string", description: "Nome curto da tabela (sem prefixo AD_; o Sankhya prefixa automaticamente). Só letras e números, não pode começar com número. Ex: 'AUTOMACAO' vira AD_AUTOMACAO." },
            descricao: { type: "string", description: "Descrição/título da tela" },
            campoAutoNumeracao: { type: "string", description: "Campo da PK numerado automaticamente pelo Sankhya (default: CODIGO). Precisa ser I ou F e estar em camposPk quando camposPk for informado." },
            semAutoNumeracao: { type: "boolean", description: "true: PK digitada pelo usuário (TIPONUMERACAO=M)." },
            camposPk: {
                type: "array",
                description: "Campos da PK (default: um campo CODIGO inteiro). Tela hierárquica aceita um só campo, inteiro.",
                items: { type: "object", properties: {
                    id: { type: "string", description: "Nome da coluna." }, descricao: { type: "string" },
                    tipo: { type: "string", enum: ["S", "I", "F", "D", "H", "T", "B", "C"] },
                    apresentacao: { type: "string", description: "P padrão (default) ou O lista de opções." },
                    opcoes: { type: "array", items: { type: "object", properties: { valor: { type: "string" }, descricao: { type: "string" } }, required: ["valor", "descricao"] } },
                    opcaoPadrao: { type: "string", description: "Valor da opção padrão." }
                }, required: ["id", "descricao", "tipo"] }
            },
            entidadePai: { type: "number", description: "Tela DETALHE: NUINSTANCIA da tela mestre (sem pai). O Sankhya copia a PK do mestre para a nova tabela e cria a ligação mestre-detalhe com exclusão em cascata e FK." },
            hierarquia: {
                type: "object",
                description: "Tela HIERÁRQUICA (árvore, ex.: plano de contas). O Sankhya acrescenta GRAU, ANALITICO, <PK>PAI e o campo de apresentação, e cria o parâmetro da máscara (TSIPAR, aba Máscaras).",
                properties: {
                    mascara: { type: "string", description: "Só # e ., até 10 dígitos. Ex.: ##.##.###" },
                    campoApresentacao: { type: "string", description: "Default DESCRICAO." },
                    descricaoCampoApresentacao: { type: "string", description: "Default Descrição." },
                    parametroMascara: { type: "string", description: "Nome do parâmetro da máscara, até 15 caracteres (default MASC_<nome>)." }
                },
                required: ["mascara"]
            },
            tipoForm: { type: "string", description: "Opcional: TIPOFORM (ex.: FF). Formulário de processo usa mge_tela_criar_formulario_processo." },
            confirm: { type: "boolean", description: "true para executar de fato. Default false = apenas preview do payload." }
        },
        required: ["nomeTabela", "descricao"]
    }
},
    handler: async (args) => {
    let inner;
    try { inner = buildCreateUserTableXml(args); } catch (e) { return errorResult(`${e.message} Nenhuma chamada enviada ao ERP.`); }
    return runGuardedWrite({
        args, toolName: "mge_dd_criar_tabela_personalizada", requestBody: { serviceName: "TelasAdicionais.createUserTable", requestBody: inner },
        execute: async () => {
            const xml = wrapServiceRequest("TelasAdicionais.createUserTable", inner, { withClientEventList: false });
            const result = await callXml("TelasAdicionais.createUserTable", xml, { module: "mge" });
            return jsonResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_dd_remover_tabela_personalizada",
    description: "Remove uma tabela personalizada (AD_*) via TelasAdicionais.removeUserTable. Requer o número da instância (nuInstance, obtido em mge_dd_listar_tabelas ou pela tela). ESCRITA NO ERP: dry-run por padrão, use confirm=true.",
    inputSchema: {
        type: "object",
        properties: {
            nomeTabela: { type: "string", description: "Nome completo da tabela adicional (ex: AD_AUTOMACAO)" },
            nuInstance: { type: "number", description: "Número da instância do Dicionário de Dados (NUINSTANCIA)" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["nomeTabela", "nuInstance"]
    }
},
    handler: async (args) => {
    const requestBody = { table: { name: args.nomeTabela, nuInstance: args.nuInstance } };
    return runGuardedWrite({
        args, toolName: "mge_dd_remover_tabela_personalizada", requestBody,
        execute: async () => {
            const inner = `<table name="${xmlEscape(args.nomeTabela)}" nuInstance="${xmlEscape(args.nuInstance)}"/>`;
            const xml = wrapServiceRequest("TelasAdicionais.removeUserTable", inner, { withClientEventList: false });
            const result = await callXml("TelasAdicionais.removeUserTable", xml, { module: "mge" });
            return jsonResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_dd_criar_campo",
    description: "Este serviço pode ser recusado pelo ERP com Não autorizado, inclusive para SUP; a ferramenta retorna erro sem repetir login/escrita e sem fallback. O dry-run informa colunaPlanejada e recusa tamanho acima da capacidade da apresentação. Cria um novo Campo/Campo Adicional (entidade Campo, CRUDServiceProvider.saveRecord) em tabela nativa OU personalizada. PADRÃO DE NOME (regra oficial do Sankhya, CampoDynamicListener.beforeInsert): (1) sempre gravado em CAIXA ALTA — o Sankhya faz .toUpperCase() automaticamente, não importa como foi digitado; (2) só letras/números/_ (regex [a-zA-Z0-9_]+), não pode começar com dígito; (3) limite de 32 caracteres (coluna TDDCAM.NOMECAMPO é VARCHAR2(32)) — em tabela nativa esse limite JÁ INCLUI o prefixo AD_ que o sistema adiciona, sobrando ~29 caracteres úteis; (4) em tabela PERSONALIZADA (AD_*, criada pelo Construtor de Telas / mge_dd_criar_tabela_personalizada), o nome é gravado exatamente como informado, SEM prefixo automático (ex: 'PARCEIRO', 'DATA') — a própria tabela já é adicional (ADICIONAL=S); (5) em tabela NATIVA (ex: TGFPRO), o campo é sempre 'campo adicional' e o Sankhya força o prefixo AD_ automaticamente se o nome não começar com AD_ (ex: 'OBSERVACAO' vira 'AD_OBSERVACAO'; informar já com AD_ não duplica); (6) checagem de palavra reservada SQL (ADD, ALTER, TABLE, WHERE, SELECT, etc — mesma lista do Construtor de Telas) só é aplicada em tabela PERSONALIZADA, pois nela o NOMECAMPO vira literalmente o nome da coluna física via ALTER TABLE; em tabela nativa não há esse risco porque o prefixo AD_ evita a colisão. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            nomeTabela: { type: "string", description: "Tabela alvo: nativa (ex: TGFPRO) ou personalizada AD_* (ex: AD_AUTOMACAO). Determina se o prefixo AD_ do campo é automático (nativa) ou não (personalizada), e se a checagem de palavra reservada SQL se aplica (só em personalizada)." },
            nomeCampo: { type: "string", description: "Nome do campo. Sempre gravado em MAIÚSCULAS pelo Sankhya (não precisa enviar já maiúsculo). Só letras/números/_ , não pode começar com número, máx. 32 caracteres no total (em tabela nativa isso inclui o AD_ que será adicionado, sobrando ~29 úteis). Em tabela personalizada (AD_*) o nome é usado tal como informado, SEM prefixo (ex: 'PARCEIRO') e não pode ser palavra reservada SQL (ADD, ALTER, TABLE, WHERE...); em tabela nativa o Sankhya adiciona AD_ sozinho se faltar (ex: 'OBSERVACAO' -> 'AD_OBSERVACAO')." },
            descricao: { type: "string", description: "Descrição/rótulo do campo" },
            tipoCampo: { type: "string", description: "Tipo do campo: B-Blob, C-Clob, D-Date, F-Float, I-Integer, H-DateTime, S-String, T-Time" },
            tipoApresentacao: { type: "string", description: "P padrão; O lista de opções (tipo S ou I; inclua as opções depois com mge_tela_salvar_opcao); C checkbox (tipo S; o Sankhya grava como O com S=Sim e N=Não); T caixa de texto (tipo S, VARCHAR2(4000)); H HTML (tipo C ou S); A arquivo, I imagem, M múltiplos arquivos (tipo B). Default P." },
            tamanho: { type: "number", description: "Gravado no dicionário, mas NÃO define o tamanho da coluna: o Sankhya escolhe o tipo físico pelo tipo/apresentação (S=VARCHAR(100), S+O=VARCHAR(10), S+T/H=VARCHAR2(4000), I=NUMBER(10), F=FLOAT, D/H=DATE, C=CLOB, B=BLOB). Opcional." },
            pesquisavel: { type: "boolean", description: "PERMITEPESQUISA: o campo entra na pesquisa rápida da tela (default do banco N). Em tabela do SISTEMA, crie com false e ligue depois com mge_dd_editar_campo: na inclusão a coluna ainda não existe e o Sankhya recusa (CORE_E01915)." },
            visivelNaGradePesquisa: { type: "boolean", description: "VISIVELGRIDPESQUISA: aparece na grade de resultado da pesquisa (default do banco S)." },
            expressao: { type: "string", description: "Expressão de valor padrão/calculado (ex: $ctx_dh_atual, $ctx_usuario_logado, ou SQL), opcional" },
            calculado: { type: "boolean", description: "true se o campo é calculado (não persistido fisicamente)" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["nomeTabela", "nomeCampo", "descricao", "tipoCampo"]
    }
},
    handler: async (args) => {
    let colunaPlanejada;
    try { colunaPlanejada = planFieldSize({ tipo: args.tipoCampo, apresentacao: args.tipoApresentacao || 'P', tamanho: args.tamanho, calculado: args.calculado }); }
    catch (e) { return errorResult(e.message); }
    const fields = {
        NOMECAMPO: args.nomeCampo,
        DESCRCAMPO: args.descricao,
        TIPCAMPO: args.tipoCampo,
        TIPOAPRESENTACAO: args.tipoApresentacao || "P"
    };
    if (args.tamanho !== undefined) fields.TAMANHO = args.tamanho;
    if (args.expressao !== undefined) fields.EXPRESSAO = args.expressao;
    if (args.calculado !== undefined) fields.CALCULADO = args.calculado ? "S" : "N";
    if (args.pesquisavel !== undefined) fields.PERMITEPESQUISA = args.pesquisavel ? "S" : "N";
    if (args.visivelNaGradePesquisa !== undefined) fields.VISIVELGRIDPESQUISA = args.visivelNaGradePesquisa ? "S" : "N";
    const requestBody = { rootEntity: "Campo", fields, foreingKey: { NOMETAB: args.nomeTabela }, colunaPlanejada };
    return runGuardedWrite({
        args, toolName: "mge_dd_criar_campo", requestBody,
        execute: async () => {
            const fieldsXml = Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => `<${k}><![CDATA[${v}]]></${k}>`).join("");
            const inner = `<dataSet rootEntity="Campo" resourceID="br.com.sankhya.core.cfg.DicionarioDados" includePresentationFields="S"><entity path=""><fieldset list="NOMECAMPO,NOMETAB,DESCRCAMPO,TIPCAMPO,TIPOAPRESENTACAO,ADICIONAL,APRESENTACAO,PERMITEPESQUISA,VISIVELGRIDPESQUISA,CALCULADO,EXPRESSAO,TAMANHO"/></entity><dataRow><localFields>${fieldsXml}</localFields><foreingKey><NOMETAB><![CDATA[${xmlEscape(args.nomeTabela)}]]></NOMETAB></foreingKey></dataRow></dataSet>`;
            const xml = wrapServiceRequest("CRUDServiceProvider.saveRecord", inner);
            const result = await callXml("CRUDServiceProvider.saveRecord", xml, { module: "mge", resourceID: "br.com.sankhya.core.cfg.DicionarioDados", retrySession: false });
            return fieldWriteResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_dd_editar_campo",
    description: "Edita um Campo existente do Dicionário de Dados (entidade Campo) por NUCAMPO. Só campos adicionais (ADICIONAL=S). Colunas editáveis: DESCRCAMPO, EXPRESSAO, ORDEM, PERMITEPESQUISA, VISIVELGRIDPESQUISA e TIPOAPRESENTACAO (esta só com a tabela vazia ou com 1 linha, e nunca para C). O Sankhya recusa mudar NOMECAMPO, NOMETAB, TIPCAMPO, TAMANHO, MASCARA, PERMITEPADRAO, APRESENTACAO, ADICIONAL (CORE_E01921) e CALCULADO (CORE_E01920): para isso remova e recrie o campo. Visível, obrigatório, aba e outras propriedades ficam em mge_tela_salvar_atributos_campo; opções da lista em mge_tela_salvar_opcao; ordem em mge_tela_ordenar_registros. Guia: mge_guia tema=\"campos\". ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            nuCampo: { type: "number", description: "NUCAMPO do campo a editar (ver mge_dd_listar_campos)" },
            campos: { type: "object", description: "Dicionário campo:valor a atualizar (ex: {DESCRCAMPO: 'Novo rótulo', PERMITEPESQUISA: 'S'})" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["nuCampo", "campos"]
    }
},
    handler: async (args) => {
    const requestBody = { rootEntity: "Campo", key: { NUCAMPO: args.nuCampo }, fields: args.campos };
    return runGuardedWrite({
        args, toolName: "mge_dd_editar_campo", requestBody,
        execute: async () => {
            const inner = buildSaveRecordInner("Campo", args.campos, { NUCAMPO: args.nuCampo }, "br.com.sankhya.core.cfg.DicionarioDados");
            const xml = wrapServiceRequest("CRUDServiceProvider.saveRecord", inner);
            const result = await callXml("CRUDServiceProvider.saveRecord", xml, { module: "mge", resourceID: "br.com.sankhya.core.cfg.DicionarioDados", retrySession: false });
            return fieldWriteResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_dd_remover_campo",
    description: "Remove um Campo do Dicionário de Dados por NUCAMPO (CRUDServiceProvider.removeRecord). ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            nuCampo: { type: "number", description: "NUCAMPO do campo a remover" },
            confirm: { type: "boolean", description: "true para executar de fato." }
        },
        required: ["nuCampo"]
    }
},
    handler: async (args) => {
    const requestBody = { rootEntity: "Campo", id: { NUCAMPO: args.nuCampo } };
    return runGuardedWrite({
        args, toolName: "mge_dd_remover_campo", requestBody,
        execute: async () => {
            const inner = buildRemoveRecordInner("Campo", { NUCAMPO: args.nuCampo }, "br.com.sankhya.core.cfg.DicionarioDados");
            const xml = wrapServiceRequest("CRUDServiceProvider.removeRecord", inner, { withClientEventList: false });
            const result = await callXml("CRUDServiceProvider.removeRecord", xml, { module: "mge", resourceID: "br.com.sankhya.core.cfg.DicionarioDados" });
            return jsonResult(result.data);
        }
    });
    }
  },
  {
    definition: {
    name: "mge_dd_criar_vinculo",
    description: "Cria um Vínculo/Ligação (TDDLIG + TDDLGC) entre uma instância local (tabela AD_* ou do sistema) e uma instância destino; se já existir ligação entre as duas, o Sankhya cria uma instância filha <Destino>_AD001 e liga a ela (ex: Parceiro, Produto), via TelasAdicionais.createUserRelationship — equivalente ao botão 'Vínculo' do Construtor de Telas. Sempre TIPLIGACAO='I' (Instância). Use mge_dd_listar_tabelas/mge_dbexplorer_query em TDDINS para descobrir o NUINSTANCIA local e o da entidade destino (Parceiro=2, Produto=3, etc), e TDDCAM para os NUCAMPO envolvidos. ESCRITA NO ERP: dry-run por padrão, use confirm=true para executar.",
    inputSchema: {
        type: "object",
        properties: {
            localInstanceNum: { type: "number", description: "NUINSTANCIA da instância local (a tabela/tela de origem do vínculo, ex: a instância da AD_* recém-criada)" },
            targetInstanceNum: { type: "number", description: "NUINSTANCIA da instância destino (ex: 2 para Parceiro). Ver TDDINS." },
            campos: {
                type: "array",
                description: "Pares de campos que fazem a ligação. Cada item: { localField: NUCAMPO do campo na tabela local (ex: campo PARCEIRO), targetField: NUCAMPO do campo na entidade destino (ex: CODPARC=2) }",
                items: {
                    type: "object",
                    properties: {
                        localField: { type: "number", description: "NUCAMPO do campo local" },
                        targetField: { type: "number", description: "NUCAMPO do campo destino" }
                    },
                    required: ["localField", "targetField"]
                }
            },
            confirm: { type: "boolean", description: "true para executar de fato. Default false = apenas preview do payload." }
        },
        required: ["localInstanceNum", "targetInstanceNum", "campos"]
    }
},
    handler: async (args) => {
    const requestBody = {
        relationship: { localInstanceNum: args.localInstanceNum, targetInstanceNum: args.targetInstanceNum },
        fields: args.campos
    };
    return runGuardedWrite({
        args, toolName: "mge_dd_criar_vinculo", requestBody,
        execute: async () => {
            const fieldsXml = args.campos.map(c => `<field targetField="${xmlEscape(c.targetField)}" localField="${xmlEscape(c.localField)}"/>`).join("");
            const inner = `<relationship localInstanceNum="${xmlEscape(args.localInstanceNum)}" targetInstanceNum="${xmlEscape(args.targetInstanceNum)}">${fieldsXml}</relationship>`;
            const xml = wrapServiceRequest("TelasAdicionais.createUserRelationship", inner, { withClientEventList: false });
            const result = await callXml("TelasAdicionais.createUserRelationship", xml, { module: "mge" });
            return jsonResult(result.data);
        }
    });
    }
  }
];
