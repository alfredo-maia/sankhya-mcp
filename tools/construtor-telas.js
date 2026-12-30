import { planFieldSize } from '../core/field-plan.js';
// Construtor de Telas (Configurações » Avançado » Construtor de Telas,
// resource br.com.sankhya.core.cfg.TelasPersonalizadas, serviço TelasAdicionais).
// Complementa tools/telas.js e tools/dicionario-dados.js com os demais serviços
// do TelasAdicionaisBean e do HelpTelasAdicionaisSP (fonte 4.14). Formatos de
// requisição conferidos no bean e no cliente Flex (CadastroTelasAdicionais.mxml).
// Guia de uso: sankhya://guides/construtor-telas.
import { xmlEscape } from "../core/config.js";
import { getSession } from "../core/session.js";
import { callJson, callXml, callXmlInSession, comSessaoFixa, downloadSessionFile, uploadFileToSessionKey, errorResult, jsonResult, runGuardedWrite, wrapServiceRequest } from "../core/http.js";
import { buildMetadataXml, readZipEntries, TIPOS_CAMPO } from "../core/construtor-telas.js";

export const GUIA = "sankhya://guides/construtor-telas";
const CONFIRM = { type: "boolean", description: "true para executar de fato. Sem ele, só mostra o XML que seria enviado (dry-run)." };
const ESCRITA = `ESCRITA NO ERP: dry-run por padrão, use confirm=true para executar. Guia: mge_guia (ou ${GUIA}).`;
const LEITURA = `Somente leitura. Guia: mge_guia (ou ${GUIA}).`;
const a = (v) => xmlEscape(v);

function faltando(args, required) {
    const f = required.filter(k => args?.[k] === undefined || args?.[k] === null);
    return f.length ? errorResult(`Parâmetros obrigatórios ausentes: ${f.join(", ")}. Nenhuma chamada enviada ao ERP.`) : null;
}

// Fábrica comum: monta o corpo XML, envelopa e chama TelasAdicionais.<service>.
function tool({ name, service, domain = "TelasAdicionais", description, properties = {}, required = [], build, write = false }) {
    const serviceName = `${domain}.${service}`;
    return {
        definition: {
            name, description,
            inputSchema: { type: "object", properties: write ? { ...properties, confirm: CONFIRM } : properties, required }
        },
        handler: async (args = {}) => {
            const erro = faltando(args, required);
            if (erro) return erro;
            const inner = build(args);
            const call = async () => {
                const result = await callXml(serviceName, wrapServiceRequest(serviceName, inner, { withClientEventList: false }), { module: "mge" });
                return jsonResult(result.data);
            };
            if (!write) return call();
            return runGuardedWrite({ args, toolName: name, requestBody: { serviceName, requestBody: inner }, execute: call });
        }
    };
}

const nuCampo = { type: "number", description: "NUCAMPO do campo (TDDCAM.NUCAMPO; obtenha com mge_dd_listar_campos)." };
const nomeTab = { type: "string", description: "Nome físico da tabela (TDDTAB.NOMETAB), ex.: AD_TGSPIX." };
const nomeInst = { type: "string", description: "Nome da instância (TDDINS.NOMEINSTANCIA). Em tabela criada pelo Construtor, igual ao nome da tabela, ex.: AD_TGSPIX." };

const campoSpec = {
    type: "object",
    properties: {
        nome: { type: "string", description: "Nome da coluna física, em maiúsculas." },
        descricao: { type: "string", description: "Rótulo do campo na tela." },
        tipo: { type: "string", enum: TIPOS_CAMPO, description: "S texto, I inteiro, F decimal, D data, H data e hora, T hora, B BLOB, C CLOB." },
        apresentacao: { type: "string", description: "P padrão (default, texto de 100), O lista de opções (texto de 10), T caixa de texto (texto de 4000), C checkbox, A arquivo, H HTML, I imagem." },
        tamanho: { type: "number", description: "Metadado; não amplia a coluna. Para texto de 4000 informe apresentacao=T." },
        permiteNulo: { type: "boolean", description: "false se a coluna é NOT NULL. Colunas da PK são sempre NOT NULL." },
        calculado: { type: "boolean" },
        expressao: { type: "string", description: "Expressão de valor padrão ou do campo calculado." },
        opcoes: { type: "array", items: { type: "object", properties: { valor: { type: "string" }, descricao: { type: "string" }, padrao: { type: "boolean" } }, required: ["valor", "descricao"] } },
        propriedades: { type: "object", description: "Propriedades TDDPCO, ex.: { \"visivel\": \"S\", \"UITabName\": \"Geral\" }." }
    },
    required: ["nome", "descricao", "tipo"]
};

const tools = [
    // ───────────── leitura ─────────────
    tool({
        name: "mge_tela_buscar_atributos_campo", service: "buscaAtributosCamposAdicionais",
        description: `Lê os atributos de um campo (popup "Atributos" do campo no Construtor de Telas): casas decimais, visível, obrigatório, somente leitura, aba (UITabName), grupo (UIGroupName), combo, nullable, operação de rodapé da grade, classificação. Use antes de mge_tela_salvar_atributos_campo para saber o valor atual. ${LEITURA}`,
        properties: { nuCampo, tipoCampo: { type: "string", enum: TIPOS_CAMPO, description: "TIPCAMPO do campo (obrigatório para o serviço)." }, nomeInstancia: { ...nomeInst, description: nomeInst.description + " Opcional: com ele, nullable vem do banco quando não estiver no dicionário." } },
        required: ["nuCampo", "tipoCampo"],
        build: (x) => `<campo NUCAMPO="${a(x.nuCampo)}" TIPCAMPO="${a(x.tipoCampo)}"${x.nomeInstancia ? ` NOMEINSTANCIA="${a(x.nomeInstancia)}"` : ""}/>`
    }),
    tool({
        name: "mge_tela_buscar_painel_filtros", service: "buscarAtributosFiltro",
        description: `Lê a configuração do "Painel de Filtros" da tela: os atributos filter* de cada campo, agrupados por filterGroup (sem grupo = __SEMGRUPO__). Use antes de mge_tela_salvar_painel_filtros, que substitui tudo. ${LEITURA}`,
        properties: { nomeTabela: nomeTab, nomeInstancia: nomeInst }, required: ["nomeTabela", "nomeInstancia"],
        build: (x) => `<params><NOMETAB>${a(x.nomeTabela)}</NOMETAB><NOMEINSTANCIA>${a(x.nomeInstancia)}</NOMEINSTANCIA></params>`
    }),
    tool({
        name: "mge_tela_carregar_campos_apresentacao", service: "carregarCamposApresentacao",
        description: `Lista os campos que podem ser o "campo de apresentação" de uma ligação (o texto mostrado ao lado do código, ex.: NOMEPARC ao lado de CODPARC): campos texto de 2 a 250 caracteres da entidade relacionada. Use antes de mge_tela_salvar_campo_apresentacao_ligacao. ${LEITURA}`,
        properties: { entidadeRelacionada: { type: "string", description: "Nome da entidade destino da ligação, ex.: Parceiro." }, nuCampoOrigem: { ...nuCampo, description: "NUCAMPO do campo local que faz a ligação." } },
        required: ["entidadeRelacionada", "nuCampoOrigem"],
        build: (x) => `<carregarCamposApresentacao nomeEntidadeRelacionada="${a(x.entidadeRelacionada)}" nuCampoOrigem="${a(x.nuCampoOrigem)}"/>`
    }),
    tool({
        name: "mge_tela_carregar_campos_tabela", service: "carregarCamposTabela",
        description: `Lista os campos da tabela que ainda não fazem parte da PK lógica (sem PKOrder). Usado com tela baseada em VIEW, para escolher a chave com mge_tela_definir_campo_pk. ${LEITURA}`,
        properties: { nomeTabela: nomeTab }, required: ["nomeTabela"],
        build: (x) => `<table nomeTab="${a(x.nomeTabela)}"/>`
    }),
    tool({
        name: "mge_tela_listar_categorias", service: "getCategories",
        description: `Lista as categorias (TDDINS.CATEGORIA) já usadas nas telas adicionais, para agrupar a tela nova no menu. Com formulariosProcesso=true, lista as categorias dos formulários de processo (Flow). ${LEITURA}`,
        properties: { tipoForm: { type: "string", description: "Filtra pelo TIPOFORM (ex.: FF). Omitido: telas sem TIPOFORM." }, formulariosProcesso: { type: "boolean", description: "true usa getCategoriesFormulariosProcesso." } },
        build: (x) => x.tipoForm ? `<tipoForm>${a(x.tipoForm)}</tipoForm>` : ""
    }),
    tool({
        name: "mge_tela_buscar_filtro_formulario", service: "buscarInstanciasByPk",
        description: `Lê o filtro entre duas instâncias de formulário (FiltroFormulario, popup de filtro do formulário): devolve as instâncias e a expressão sem o invólucro @form-filter. ${LEITURA}`,
        properties: { nuInstanciaOrigem: { type: "number", description: "NUINSTANCIA de origem." }, nuInstanciaDestino: { type: "number", description: "NUINSTANCIA de destino." } },
        required: ["nuInstanciaOrigem", "nuInstanciaDestino"],
        build: (x) => `<param NUINSTORIG="${a(x.nuInstanciaOrigem)}" NUINSTDEST="${a(x.nuInstanciaDestino)}"/>`
    }),
    tool({
        name: "mge_tela_ler_config_pesquisa", service: "managesInstanceProperties",
        description: `Lê a "Configuração de pesquisa" da tela: ordenação (orderBy) e limite de linhas (limit) da pesquisa, gravados em TDDPIN. Use antes de mge_tela_salvar_config_pesquisa. ${LEITURA}`,
        properties: { nomeTabela: nomeTab }, required: ["nomeTabela"],
        build: (x) => `<params save="false"><NOMETAB>${a(x.nomeTabela)}</NOMETAB></params>`
    }),
    tool({
        name: "mge_tela_ajuda_abrir", domain: "HelpTelasAdicionaisSP", service: "abreArquivo",
        description: `Abre o PDF de ajuda de uma tela adicional (help.pdf no repositório de arquivos) e devolve a chave de sessão do arquivo; vazio se não houver ajuda. ${LEITURA}`,
        properties: { caminho: { type: "string", description: "Arquivo da ajuda: /Sistema/help_telas_adicionais/<RESOURCEID da tela>/help.pdf (RESOURCEID vem de mge_tela_listar_telas)." } }, required: ["caminho"],
        build: (x) => `<config path="${a(x.caminho)}"/>`
    }),

    // ───────────── escrita ─────────────
    tool({
        name: "mge_tela_salvar_painel_filtros", service: "salvarAtributosFiltro", write: true,
        description: `Grava o "Painel de Filtros" da tela. ATENÇÃO: apaga todos os atributos filter* de todos os campos da tabela e grava só os enviados; mande a configuração completa (leia antes com mge_tela_buscar_painel_filtros). Só dicionário (TDDPCO), sem DDL. ${ESCRITA}`,
        properties: {
            nomeTabela: nomeTab,
            campos: { type: "array", description: "Campos com seus atributos de filtro.", items: { type: "object", properties: { nuCampo, atributos: { type: "object", description: "Ex.: { \"filterLabel\": \"Parceiro\", \"filterGroup\": \"Geral\" }" } }, required: ["nuCampo", "atributos"] } }
        },
        required: ["nomeTabela", "campos"],
        build: (x) => `<atributos NOMETAB="${a(x.nomeTabela)}">${x.campos.map(c => `<campo NUCAMPO="${a(c.nuCampo)}">${Object.entries(c.atributos || {}).map(([k, v]) => `<atributo NOME="${a(k)}" VALOR="${a(v)}"/>`).join("")}</campo>`).join("")}</atributos>`
    }),
    tool({
        name: "mge_tela_salvar_atributos_campo", service: "salvaAtributosCamposAdicionais", write: true,
        description: `Inclui ou altera propriedades de um campo (TDDPCO), como o popup "Atributos" do campo no Construtor. Grafia exata que a tela usa: visivel (S/N), requerido (S/N; S também força visivel=S e readOnly=N), readOnly (S/N), UITabName (aba), UIGroupName (grupo), combobox (S/N, minúsculo), gridFooterOper ("sum"; vazio apaga), nuCasasDecimais (só campo F, default 2), nullable (S/N, exige nomeInstancia), e da Proteção de dados (LGPD): CLASSIFICACAO, TPVISUALIZACAO, REGRA. Qualquer outro nome é gravado como veio (ex.: UIType=CGC_CPF/Phone/PASSWORD, useSelectDistinct, cleanOnCopy). nullable=N executa ALTER TABLE ... MODIFY NOT NULL; com linhas nulas o Sankhya recusa (CORE_E03111) e o passo seguinte é mge_tela_definir_valor_padrao_not_null. Para ver o que já existe: mge_tela_listar_propriedades_campo; para apagar: mge_tela_remover_propriedade_campo. ${ESCRITA}`,
        properties: { nuCampo, nomeInstancia: { ...nomeInst, description: nomeInst.description + " Obrigatório quando enviar nullable." }, atributos: { type: "object", description: "Ex.: { \"visivel\": \"S\", \"requerido\": \"S\", \"UITabName\": \"Geral\" }" } },
        required: ["nuCampo", "atributos"],
        build: (x) => `<atributos NUCAMPO="${a(x.nuCampo)}"${x.nomeInstancia ? ` NOMEINSTANCIA="${a(x.nomeInstancia)}"` : ""}>${Object.entries(x.atributos).map(([k, v]) => `<atributo NOME="${a(k)}" VALOR="${a(v)}"/>`).join("")}</atributos>`
    }),
    tool({
        name: "mge_tela_definir_valor_padrao_not_null", service: "saveDefaultValueAndSetNotNull", write: true,
        description: `Preenche com um valor as linhas que estão com o campo nulo e torna a coluna NOT NULL (UPDATE + ALTER TABLE). É o passo seguinte quando mge_tela_salvar_atributos_campo com nullable=N é recusado por haver nulos. Altera dados da tabela. ${ESCRITA}`,
        properties: { nuCampo, nomeInstancia: nomeInst, valor: { type: "string", description: "Valor gravado nas linhas nulas." } },
        required: ["nuCampo", "nomeInstancia", "valor"],
        build: (x) => `<valorPadrao NUCAMPO="${a(x.nuCampo)}" NOMEINSTANCIA="${a(x.nomeInstancia)}" valor="${a(x.valor)}"/>`
    }),
    tool({
        name: "mge_tela_salvar_campo_apresentacao_ligacao", service: "salvarCampoApresentacaoRelacionamento", write: true,
        description: `Define qual campo da entidade relacionada aparece ao lado do código numa ligação (ex.: NOMEPARC ao lado de CODPARC). Escolha um campo de mge_tela_carregar_campos_apresentacao. Só dicionário. ${ESCRITA}`,
        properties: { nuCampoOrigem: { ...nuCampo, description: "NUCAMPO do campo local da ligação." }, campoApresentacao: { type: "string", description: "Nome do campo na entidade destino, ex.: NOMEPARC." }, entidadeDestino: { type: "string", description: "Opcional: nome da entidade destino." } },
        required: ["nuCampoOrigem", "campoApresentacao"],
        build: (x) => `<campoApresentacao nuCampoOrigem="${a(x.nuCampoOrigem)}" nomeCampoApresentacao="${a(x.campoApresentacao)}"${x.entidadeDestino ? ` entidadeDestino="${a(x.entidadeDestino)}"` : ""}/>`
    }),
    tool({
        name: "mge_tela_salvar_atributos_tabela", service: "saveAtributosTabelaPersonalizada", write: true,
        description: `Grava os atributos da tabela personalizada (popup "Atributos da tabela"): a expressão da instância (TDDINS.EXPRESSAO) e, opcionalmente, o campo de apresentação da tabela (TDDCAM.APRESENTACAO='S' nele e 'N' nos demais; só campo S com apresentação P). A entidade só é reiniciada quando nuCampoApresentacao é enviado. ${ESCRITA}`,
        properties: { nomeInstancia: nomeInst, nomeTabela: { ...nomeTab, description: nomeTab.description + " Obrigatório com nuCampoApresentacao." }, expressao: { type: "string", description: "Expressão da instância (pode ser vazia)." }, nuCampoApresentacao: { ...nuCampo, description: "Opcional: NUCAMPO do campo de apresentação." } },
        required: ["nomeInstancia", "expressao"],
        build: (x) => `<tabela instancia="${a(x.nomeInstancia)}"${x.nomeTabela ? ` nome="${a(x.nomeTabela)}"` : ""}><expressao><![CDATA[${String(x.expressao).replace(/]]>/g, "]]]]><![CDATA[>")}]]></expressao>${x.nuCampoApresentacao ? `<campoApresentacao nuCampo="${a(x.nuCampoApresentacao)}"/>` : ""}</tabela>`
    }),
    tool({
        name: "mge_tela_definir_opcao_padrao", service: "setOpcaoPadrao", write: true,
        description: `Marca qual opção de um campo "Lista de opções" é a padrão (TDDOPC.PADRAO='S' nela e nulo nas outras). ${ESCRITA}`,
        properties: { nuCampo, valorOpcao: { type: "string", description: "VALOR da opção (TDDOPC.VALOR)." } },
        required: ["nuCampo", "valorOpcao"],
        build: (x) => `<campo nuCampo="${a(x.nuCampo)}" opcaoPadrao="${a(x.valorOpcao)}"/>`
    }),
    tool({
        name: "mge_tela_definir_campo_pk", service: "definirCampoComoPK", write: true,
        description: `Inclui um campo na chave lógica (PKOrder em TDDPCO) de uma tela baseada em VIEW, que não tem PK física. Não altera o banco. ${ESCRITA}`,
        properties: { nomeTabela: nomeTab, nuCampo }, required: ["nomeTabela", "nuCampo"],
        build: (x) => `<params nomeTab="${a(x.nomeTabela)}" nuCampo="${a(x.nuCampo)}"/>`
    }),
    tool({
        name: "mge_tela_remover_campo_pk", service: "removerCampoPK", write: true,
        description: `Tira um campo da chave lógica (PKOrder) de uma tela baseada em VIEW e renumera os demais. A tela precisa manter ao menos um campo na PK. ${ESCRITA}`,
        properties: { nomeTabela: nomeTab, nuCampo }, required: ["nomeTabela", "nuCampo"],
        build: (x) => `<params nuCampo="${a(x.nuCampo)}" nomeTab="${a(x.nomeTabela)}"/>`
    }),
    tool({
        name: "mge_tela_converter_para_view", service: "converterTabelaParaView", write: true,
        description: `DESTRUTIVO E IRREVERSÍVEL: transforma a tela em VIEW. O Sankhya executa DROP TABLE CASCADE CONSTRAINTS na tabela física (os dados são perdidos) e cria uma VIEW provisória com o mesmo nome, que você depois substitui pela consulta desejada. Não serve para cadastrar tabela existente no dicionário (para isso use mge_tela_registrar_tabela_existente). Se a tabela tiver linhas, o Sankhya pede confirmação: envie confirmadoComRegistros=true só com autorização explícita. ${ESCRITA}`,
        properties: { nomeInstancia: nomeInst, confirmadoComRegistros: { type: "boolean", description: "true aceita apagar os registros existentes." } },
        required: ["nomeInstancia"],
        build: (x) => `<instancia nomeinst="${a(x.nomeInstancia)}" confirmado="${x.confirmadoComRegistros ? "true" : "false"}"/>`
    }),
    tool({
        name: "mge_tela_importar_campo_ligado", service: "importField", write: true,
        description: `"Importar campo" do Construtor: copia campos de uma entidade ligada para a tabela local e cria a ligação (com FK física). Executa ALTER TABLE ADD na tabela local, então a coluna NÃO pode existir. Não aceita CLOB/BLOB. Útil para criar, por exemplo, CODPARC numa AD_ já ligado a Parceiro. ${ESCRITA}`,
        properties: {
            nuInstanciaLocal: { type: "number", description: "NUINSTANCIA da tabela que recebe o campo." },
            nuInstanciaOrigem: { type: "number", description: "NUINSTANCIA da entidade de onde vem o campo (ex.: Parceiro)." },
            campos: { type: "array", items: { type: "object", properties: { nome: { type: "string", description: "Nome do campo na origem, ex.: CODPARC." }, nomeLocal: { type: "string", description: "Opcional: nome na tabela local." }, descricao: { type: "string" } }, required: ["nome", "descricao"] } }
        },
        required: ["nuInstanciaLocal", "nuInstanciaOrigem", "campos"],
        build: (x) => `<relationship instanceNum="${a(x.nuInstanciaLocal)}" childInstanceNum="${a(x.nuInstanciaOrigem)}">${x.campos.map(c => `<field name="${a(c.nome)}"${c.nomeLocal ? ` localName="${a(c.nomeLocal)}"` : ""} description="${a(c.descricao)}"/>`).join("")}</relationship>`
    }),
    tool({
        name: "mge_tela_salvar_filtro_formulario", service: "salvarLigacaoInstancias", write: true,
        description: `Grava o filtro entre duas instâncias de formulário (FiltroFormulario), embrulhado em @form-filter[...], e reinicia a instância de origem. Aqui as instâncias vão pelo NOME, não pelo número. ${ESCRITA}`,
        properties: { instanciaOrigem: { type: "string", description: "NOMEINSTANCIA de origem." }, instanciaDestino: { type: "string", description: "NOMEINSTANCIA de destino." }, expressao: { type: "string" } },
        required: ["instanciaOrigem", "instanciaDestino", "expressao"],
        build: (x) => `<param NUINSTORIG="${a(x.instanciaOrigem)}" NUINSTDEST="${a(x.instanciaDestino)}" EXPRESSAO="${a(x.expressao)}"/>`
    }),
    tool({
        name: "mge_tela_salvar_config_pesquisa", service: "managesInstanceProperties", write: true,
        description: `Grava a "Configuração de pesquisa" da tela: ordenação (orderBy) e limite de linhas (limit). Valor vazio remove a configuração. Reinicia a entidade. ${ESCRITA}`,
        properties: { nuInstancia: { type: "number", description: "NUINSTANCIA da tela." }, nomeInstancia: nomeInst, orderBy: { type: "string", description: "Ex.: CODIGO DESC." }, limit: { type: "string", description: "Ex.: 500." } },
        required: ["nuInstancia", "nomeInstancia"],
        build: (x) => `<params save="true" nuInstancia="${a(x.nuInstancia)}" nomeInstancia="${a(x.nomeInstancia)}"${x.orderBy !== undefined ? ` orderBy="${a(x.orderBy)}"` : ""}${x.limit !== undefined ? ` limit="${a(x.limit)}"` : ""}/>`
    }),
    tool({
        name: "mge_tela_criar_formulario_processo", service: "createUserTableFormulariosProcesso", write: true,
        description: `Cria uma tabela de formulário de processo (Flow/BPM): igual ao mge_dd_criar_tabela_personalizada, mas o Sankhya acrescenta as colunas IDIPROC e IDEFX na PK e grava TIPOFORM. Faz CREATE TABLE AD_<nome>. Para tela comum, use mge_dd_criar_tabela_personalizada. ${ESCRITA}`,
        properties: {
            nome: { type: "string", description: "Nome sem AD_ (a tabela vira AD_<NOME>; a instância fica com o nome enviado)." },
            descricao: { type: "string" }, tipoTela: { type: "string", description: "TIPOFORM do formulário (ex.: CP, CA)." },
            entidadePai: { type: "number", description: "Opcional: NUINSTANCIA da tela pai (formulário detalhe)." },
            campoAutoNumeracao: { type: "string", description: "Opcional: campo da PK com numeração automática." },
            camposPk: { type: "array", description: "Campos adicionais da PK.", items: { type: "object", properties: { id: { type: "string" }, descricao: { type: "string" }, tipo: { type: "string", enum: TIPOS_CAMPO }, apresentacao: { type: "string" } }, required: ["id", "descricao", "tipo"] } }
        },
        required: ["nome", "descricao", "tipoTela"],
        build: (x) => `<table name="${a(x.nome)}" description="${a(x.descricao)}" tipoTela="${a(x.tipoTela)}"${x.entidadePai ? ` parentEntity="${a(x.entidadePai)}"` : ""}><pk${x.campoAutoNumeracao ? ` autoNumField="${a(x.campoAutoNumeracao)}"` : ""}>${(x.camposPk || []).map(c => `<field id="${a(c.id)}" description="${a(c.descricao)}" type="${a(c.tipo)}" presentationType="${a(c.apresentacao || "P")}"/>`).join("")}</pk></table>`
    }),
    tool({
        name: "mge_tela_ajuda_remover", domain: "HelpTelasAdicionaisSP", service: "deletaPasta", write: true,
        description: `Apaga a pasta da ajuda (help.pdf) de uma tela adicional no repositório de arquivos. ${ESCRITA}`,
        properties: { caminho: { type: "string", description: "Pasta da ajuda: /Sistema/help_telas_adicionais/<RESOURCEID da tela>." } }, required: ["caminho"],
        build: (x) => `<config path="${a(x.caminho)}"/>`
    })
];

// getCategories e getCategoriesFormulariosProcesso compartilham a mesma tool.
const categorias = tools.find(t => t.definition.name === "mge_tela_listar_categorias");
categorias.handler = async (args = {}) => {
    const serviceName = args.formulariosProcesso ? "TelasAdicionais.getCategoriesFormulariosProcesso" : "TelasAdicionais.getCategories";
    const inner = !args.formulariosProcesso && args.tipoForm ? `<tipoForm>${a(args.tipoForm)}</tipoForm>` : "";
    const r = await callXml(serviceName, wrapServiceRequest(serviceName, inner, { withClientEventList: false }), { module: "mge" });
    return jsonResult(r.data);
};

// ───────────── importarEntidade / exportarEntidade (precisam da mesma sessão) ─────────────
async function importarMetadados(xml, { args, toolName, extra = {} }) {
    const bytes = Buffer.from(xml, "utf8");
    const conflitos = (args.conflitosModulo || []).map(c => `<moduleConflict target="${a(c.alvo)}" solution="${a(c.solucao)}"/>`).join("")
        + (args.conflitosProcedure || []).map(c => `<procedureConflict target="${a(c.alvo)}" solution="${a(c.solucao)}"/>`).join("");
    const inner = (key) => `<importacaoMetadados fileKey="${a(key)}"${args.sufixoTabela ? ` tableSufix="${a(args.sufixoTabela)}"` : ""}` + (conflitos ? `>${conflitos}</importacaoMetadados>` : "/>");
    return runGuardedWrite({
        args, toolName,
        requestBody: { serviceName: "TelasAdicionais.importarEntidade", passo1: `upload de metadata.xml (${bytes.length} bytes, text/xml) em /mge/sessionUpload.mge`, passo2: inner("<chave da sessão>"), metadataXml: xml, ...extra },
        execute: async () => {
            const r = await comSessaoFixa(async (session) => {
                const key = await uploadFileToSessionKey(bytes, { fileName: "metadata.xml", session, contentType: "text/xml" });
                return callXmlInSession("TelasAdicionais.importarEntidade", wrapServiceRequest("TelasAdicionais.importarEntidade", inner(key), { withClientEventList: false }), session);
            }, { grava: "TelasAdicionais.importarEntidade" });
            return jsonResult(r.data);
        }
    });
}

tools.push({
    definition: {
        name: "mge_tela_registrar_tabela_existente",
        description: `Cadastra no Dicionário de Dados (TDDTAB, TDDINS, TDDCAM, TDDPCO, TDDOPC, TDDLIG) uma tabela AD_ que JÁ EXISTE no banco, criada por DDL (ex.: CREATE TABLE via mge_dmexe), para virar tela e entidade do JapeFactory. É o único caminho do produto para isso: TelasAdicionais.importarEntidade com um metadata.xml montado a partir dos parâmetros. Com a tabela existente, o Sankhya NÃO recria nada: confere a PK física e só faz ALTER TABLE ADD das colunas listadas que faltarem. Aceita CLOB (C) e BLOB (B). Liste TODAS as colunas físicas e a PK completa (leia antes com mge_dbexplorer_query em USER_TAB_COLUMNS e USER_CONSTRAINTS). Ligações (ligacoes) criam TDDLIG e, depois do commit, tentam um ADD CONSTRAINT FOREIGN KEY novo: se a FK já existe pelo DDL, o Oracle recusa (ORA-02275) e o dicionário fica gravado mesmo assim; prefira omitir ligacoes quando a FK já existe e criar a ligação depois com mge_dd_criar_vinculo. Comece sem confirm para revisar o metadata.xml. Depois do sucesso, chame mge_tela_reiniciar_entidade e confira com mge_dd_listar_campos. Recusado em tabela cujo dicionário já existe (use mge_tela_importar_campos_fisicos para colunas novas). ${ESCRITA}`,
        inputSchema: {
            type: "object",
            properties: {
                nomeTabela: { type: "string", description: "Nome físico completo, ex.: AD_TGSPIX." },
                nomeInstancia: { type: "string", description: "Opcional: nome da instância (TDDINS.NOMEINSTANCIA). Default = nomeTabela, como faz o Construtor." },
                descricao: { type: "string", description: "Descrição da tela/instância." },
                descricaoTabela: { type: "string", description: "Opcional: descrição da tabela (default = descricao)." },
                categoria: { type: "string", description: "Opcional: categoria do menu (mge_tela_listar_categorias)." },
                chavePrimaria: { type: "array", items: { type: "string" }, description: "Todas as colunas da PK física, na ordem." },
                campoNumeracao: { type: "string", description: "Opcional: coluna da PK numerada automaticamente pelo Sankhya." },
                campoApresentacao: { type: "string", description: "Opcional: campo mostrado como descrição do registro." },
                campos: { type: "array", items: campoSpec, description: "Todas as colunas físicas da tabela." },
                ligacoes: {
                    type: "array", description: "Opcional: ligações com outras entidades (ver aviso de FK na descrição).",
                    items: { type: "object", properties: { entidade: { type: "string", description: "Entidade destino, ex.: CabecalhoNota." }, tabela: { type: "string", description: "Tabela destino, ex.: TGFCAB." }, sistema: { type: "boolean", description: "true (default) se o destino é entidade do sistema." }, campos: { type: "array", items: { type: "object", properties: { local: { type: "string" }, destino: { type: "string" } }, required: ["local", "destino"] } } }, required: ["entidade", "tabela", "campos"] }
                },
                confirm: CONFIRM
            },
            required: ["nomeTabela", "descricao", "chavePrimaria", "campos"]
        }
    },
    handler: async (args = {}) => {
        let xml;
        try { xml = buildMetadataXml(args); } catch (e) { return errorResult(`metadata.xml inválido; nada foi enviado. ${e.message}`); }
        return importarMetadados(xml, { args, toolName: "mge_tela_registrar_tabela_existente" });
    }
});


// "Crie uma tabela" no Sankhya = esta ferramenta: mesmo importarEntidade do
// Construtor, que executa o CREATE TABLE com todas as colunas e grava o dicionário.
const registrar = tools.find(t => t.definition.name === "mge_tela_registrar_tabela_existente");
tools.push({
    definition: {
        name: "mge_tela_criar_tabela",
        description: `USE ESTA quando pedirem "criar uma tabela" (ou tabela AD_, tabela de log, tabela de configuração, tabela de controle) com seus campos. No Sankhya, criar tabela é cadastrar no Construtor de Telas: numa única chamada o Sankhya executa o CREATE TABLE com todas as colunas e a PK, cadastra a tela, os campos, as opções das listas, as propriedades e as ligações (com FK), e a tabela já nasce visível para JapeFactory, eventos e botões. Nunca crie tabela com CREATE TABLE no mge_dmexe (é recusado). Se a tabela já existir no banco, a ferramenta para e indica mge_tela_registrar_tabela_existente. Tipos: S texto (VARCHAR 100; lista O = VARCHAR 10; caixa de texto T = 4000), I inteiro, F decimal, D data, H data e hora, T hora, C CLOB, B BLOB. Para tela com wizard (detalhe mestre-detalhe, hierárquica) use mge_dd_criar_tabela_personalizada. Comece sem confirm para revisar o metadata.xml. Depois: mge_tela_reiniciar_entidade e mge_dd_listar_campos. ${ESCRITA}`,
        inputSchema: registrar.definition.inputSchema
    },
    handler: async (args = {}) => {
        let xml, colunasPlanejadas;
        try {
            xml = buildMetadataXml(args);
            colunasPlanejadas = args.campos.map(c => ({ nome: c.nome, ...planFieldSize(c) }));
        } catch (e) { return errorResult(`Definição inválida; nada foi enviado. ${e.message}`); }
        if (!args.confirm) return importarMetadados(xml, { args, toolName: "mge_tela_criar_tabela", extra: { colunasPlanejadas } });
        const existe = await callJson("DbExplorerSP.executeQuery", { sql: `SELECT COUNT(*) FROM USER_TABLES WHERE TABLE_NAME = '${String(args.nomeTabela).replace(/[^A-Z0-9_]/g, "")}'` });
        const n = existe.data?.responseBody?.rows?.[0]?.[0];
        if (n === undefined) return errorResult(`Não consegui confirmar se ${args.nomeTabela} já existe; nada foi criado. Resposta: ${JSON.stringify(existe.data).slice(0, 300)}`);
        if (Number(n) > 0) return errorResult(`${args.nomeTabela} já existe no banco; nada foi enviado. Para cadastrá-la no dicionário use mge_tela_registrar_tabela_existente (mge_guia tema="tabela-ddl").`);
        return importarMetadados(xml, { args, toolName: "mge_tela_criar_tabela", extra: { colunasPlanejadas } });
    }
});

tools.push({
    definition: {
        name: "mge_tela_importar_metadados",
        description: `"Importar" do Construtor de Telas: envia um metadata.xml (o mesmo formato que mge_tela_exportar_entidade devolve) para TelasAdicionais.importarEntidade. Serve para levar uma tela de uma base para outra (ex.: homologação → produção). Cria a tabela se não existir; se existir, só acrescenta colunas que faltam; grava o dicionário, ligações, botões e eventos que estiverem no XML. Formulário de processo (tipoForm CP/CA) é recusado. Para cadastrar uma tabela criada por DDL, prefira mge_tela_registrar_tabela_existente, que monta o XML. ${ESCRITA}`,
        inputSchema: {
            type: "object",
            properties: {
                metadataXml: { type: "string", description: "Conteúdo completo do metadata.xml (raiz <metadata> com <exportInfo> e <instances>)." },
                sufixoTabela: { type: "string", description: "Opcional: sufixo (até 5 caracteres) acrescentado aos nomes de tabela e instância, para importar uma cópia (o Sankhya só aceita com o parâmetro plataforma.personalizacao.permite.sufixo.importacao ligado)." },
                conflitosModulo: { type: "array", description: "Resposta ao conflito de Módulo Java já existente (o Sankhya cancela a importação com o evento recurso.existente.na.importacao e pede a solução). Itens: { alvo: nome do módulo ou ALL, solucao: valor indicado na mensagem }.", items: { type: "object", properties: { alvo: { type: "string" }, solucao: { type: "string" } }, required: ["alvo", "solucao"] } },
                conflitosProcedure: { type: "array", description: "Idem para procedures já existentes.", items: { type: "object", properties: { alvo: { type: "string" }, solucao: { type: "string" } }, required: ["alvo", "solucao"] } },
                confirm: CONFIRM
            },
            required: ["metadataXml"]
        }
    },
    handler: async (args = {}) => {
        const erro = faltando(args, ["metadataXml"]);
        if (erro) return erro;
        if (!/<instances[\s>]/.test(args.metadataXml) || !/<exportInfo[\s>]/.test(args.metadataXml)) {
            return errorResult("metadataXml precisa ter <exportInfo><dbMetadata><urlConnection> e <instances>. Nada foi enviado.");
        }
        return importarMetadados(args.metadataXml, { args, toolName: "mge_tela_importar_metadados" });
    }
});

tools.push({
    definition: {
        name: "mge_tela_exportar_entidade",
        description: `"Exportar" do Construtor de Telas: gera o pacote de metadados de uma tela (instância, campos, opções, ligações, referências, botões, eventos e triggers) e devolve o metadata.xml como texto, mais a lista de JARs de módulo que vieram no pacote (só os nomes). Use para estudar como uma tela existente está montada, para copiar uma tela entre bases (com mge_tela_importar_metadados) ou para guardar o estado antes de mexer. Não altera dados (o Sankhya exige permissão de escrita no recurso para gerar o arquivo). ${LEITURA}`,
        inputSchema: { type: "object", properties: { nuInstancia: { type: "number", description: "NUINSTANCIA da tela (TDDINS)." } }, required: ["nuInstancia"] }
    },
    handler: async (args = {}) => {
        const erro = faltando(args, ["nuInstancia"]);
        if (erro) return erro;
        let chave, zip;
        const r = await comSessaoFixa(async (session) => {
            const res = await callXmlInSession("TelasAdicionais.exportarEntidade", wrapServiceRequest("TelasAdicionais.exportarEntidade", `<entity nuInstancia="${a(args.nuInstancia)}"/>`, { withClientEventList: false }), session);
            chave = /<file[^>]*\bname="([^"]+)"/.exec(String(res.data))?.[1];
            if (chave) zip = await downloadSessionFile(chave, session);
            return res;
        });
        if (!chave) return jsonResult(r.data);
        let entries;
        try { entries = readZipEntries(zip); } catch (e) { return errorResult(`O arquivo exportado não pôde ser lido (${e.message}). Chave de sessão: ${chave}.`); }
        const meta = entries.get("metadata.xml");
        return jsonResult({ chaveArquivo: chave, bytesZip: zip.length, outrosArquivos: [...entries.keys()].filter(n => n !== "metadata.xml"), metadataXml: meta ? meta.toString("utf8") : null });
    }
});

tools.push({
    definition: {
        name: "mge_tela_ajuda_salvar",
        description: `Grava o PDF de ajuda (help.pdf) de uma tela adicional no repositório de arquivos (HelpTelasAdicionaisSP.salvaArquivo). Se já existir ajuda, o Sankhya recusa, a menos que substituir=true. ${ESCRITA}`,
        inputSchema: {
            type: "object",
            properties: { caminho: { type: "string", description: "Pasta da ajuda: /Sistema/help_telas_adicionais/<RESOURCEID da tela>." }, pdfBase64: { type: "string", description: "Conteúdo do PDF em base64." }, substituir: { type: "boolean" }, confirm: CONFIRM },
            required: ["caminho", "pdfBase64"]
        }
    },
    handler: async (args = {}) => {
        const erro = faltando(args, ["caminho", "pdfBase64"]);
        if (erro) return erro;
        const bytes = Buffer.from(args.pdfBase64, "base64");
        if (bytes.subarray(0, 4).toString("latin1") !== "%PDF") return errorResult("pdfBase64 não é um PDF. Nada foi enviado.");
        const prop = args.substituir ? `<txProperties><prop name="br.com.sankhya.mgecore.help.tela.adicional.subtituir_${a(args.caminho)}" value="true"/></txProperties>` : "";
        const inner = (key) => `<config path="${a(args.caminho)}" chaveSessao="${a(key)}">${prop}</config>`;
        return runGuardedWrite({
            args, toolName: "mge_tela_ajuda_salvar",
            requestBody: { serviceName: "HelpTelasAdicionaisSP.salvaArquivo", bytes: bytes.length, requestBody: inner("<chave da sessão>") },
            execute: async () => {
                const r = await comSessaoFixa(async (session) => {
                    const key = await uploadFileToSessionKey(bytes, { fileName: "help.pdf", session, contentType: "application/pdf" });
                    return callXmlInSession("HelpTelasAdicionaisSP.salvaArquivo", wrapServiceRequest("HelpTelasAdicionaisSP.salvaArquivo", inner(key), { withClientEventList: false }), session);
                }, { grava: "HelpTelasAdicionaisSP.salvaArquivo" });
                return jsonResult(r.data);
            }
        });
    }
});

export default tools;
