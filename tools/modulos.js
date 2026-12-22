// Módulos Java (tela "Módulos Adicionais", resource br.com.sankhya.core.cfg.modulo.java):
// ModuloAdicional (TSIMOD) e seus JARs ArquivoModulo (TSIJAR). Todos os JARs de um
// módulo entram no mesmo class loader (CustomModuleLoader), então dá para dividir
// um JAR grande em vários (código + bibliotecas) quando um proxy limita o upload.
// O envio de cada JAR continua sendo mge_modulo_upload_jar.
import { buildRemoveRecordInner, callJson, callXml, errorResult, jsonResult, runGuardedWrite, wrapServiceRequest } from "../core/http.js";
import { saveRecordXml } from "./construtor-telas-crud.js";
import { baixarJar } from "../core/jar-download.js";
import { ARQUIVO_URI } from "../core/arquivos.js";

const RES = "br.com.sankhya.core.cfg.modulo.java";
const CONFIRM = { type: "boolean", description: "true para executar de fato. Sem ele, só mostra o que seria enviado (dry-run)." };
const G = 'Guia: mge_guia tema="modulos".';
const int = (v) => Number.isSafeInteger(v) && v > 0;
const xml = async (service, inner, events = true) => jsonResult((await callXml(service, wrapServiceRequest(service, inner, { withClientEventList: events }), { module: "mge", resourceID: RES })).data);

export default [
    {
        definition: {
            name: "mge_modulo_listar",
            description: `Lista os Módulos Java (TSIMOD: CODMODULO, DESCRMODULO, RESOURCEID) e os JARs de cada um (TSIJAR: CODJAR, DESCRICAO, tamanho em bytes, sem baixar o arquivo), mais o próximo CODJAR livre de cada módulo. Use antes de mge_modulo_upload_jar para escolher codModulo/codJar, para conferir uma instalação (tamanho = bytes do JAR enviado) e para ver se um módulo tem mais de um JAR. Somente leitura. ${G}`,
            inputSchema: { type: "object", properties: { codModulo: { type: "number", description: "Opcional: só este módulo." }, filtro: { type: "string", description: "Opcional: parte da descrição ou do RESOURCEID." } } }
        },
        handler: async (args = {}) => {
            if (args.codModulo !== undefined && !int(args.codModulo)) return errorResult("codModulo deve ser inteiro positivo.");
            const f = String(args.filtro || "").toUpperCase().replace(/[^A-Z0-9_. -]/g, "");
            const where = [args.codModulo ? `M.CODMODULO = ${args.codModulo}` : null, f ? `(UPPER(M.DESCRMODULO) LIKE '%${f}%' OR UPPER(M.RESOURCEID) LIKE '%${f}%')` : null].filter(Boolean).join(" AND ");
            const sql = `SELECT M.CODMODULO, M.DESCRMODULO, M.RESOURCEID, J.CODJAR, J.DESCRICAO, DBMS_LOB.GETLENGTH(J.ARQUIVO) AS BYTES, (SELECT NVL(MAX(X.CODJAR), 0) + 1 FROM TSIJAR X WHERE X.CODMODULO = M.CODMODULO) AS PROXIMO_CODJAR FROM TSIMOD M LEFT JOIN TSIJAR J ON J.CODMODULO = M.CODMODULO${where ? " WHERE " + where : ""} ORDER BY M.CODMODULO, J.CODJAR`;
            return jsonResult((await callJson("DbExplorerSP.executeQuery", { sql })).data);
        }
    },
    {
        definition: {
            name: "mge_modulo_baixar_jar",
            description: `Baixa o JAR que está gravado no ERP (TSIJAR.ARQUIVO), para guardar uma cópia ou descompilar no seu computador. Informe codModulo e codJar (veja em mge_modulo_listar). Confere o tamanho com o do banco e a integridade do ZIP, e devolve nome, bytes, SHA-256 e, no gateway, um link temporário para baixar: use curl -o no terminal, sem trazer o conteúdo para a conversa. Limite de 25 MiB. Não funciona no modo API Gateway. Somente leitura; o ERP registra o download no log de LGPD. ${G}`,
            inputSchema: { type: "object", properties: { codModulo: { type: "number", description: "CODMODULO (TSIMOD)." }, codJar: { type: "number", description: "CODJAR (TSIJAR)." } }, required: ["codModulo", "codJar"] }
        },
        handler: async (args = {}) => {
            if (!int(args.codModulo) || !int(args.codJar)) return errorResult("codModulo e codJar devem ser inteiros positivos.");
            try {
                const { nome, dados, ...info } = await baixarJar(args.codModulo, args.codJar);
                // a descrição do registro é livre: sem .jar, o arquivo baixado abriria errado
                const arquivo = /\.jar$/i.test(nome) ? nome : `${nome || `modulo-${args.codModulo}-${args.codJar}`}.jar`;
                return { content: [
                    ...jsonResult({ codModulo: args.codModulo, codJar: args.codJar, nomeArquivo: arquivo, ...info, conferido: "tamanho igual ao de TSIJAR e CRC do ZIP" }).content,
                    { type: "resource", resource: { uri: `${ARQUIVO_URI}${arquivo}`, mimeType: "application/java-archive", blob: dados.toString("base64") } }
                ] };
            } catch (e) { return errorResult(`JAR não baixado: ${e.message}. Nada foi alterado no ERP.`); }
        }
    },
    {
        definition: {
            name: "mge_modulo_salvar",
            description: `Cria ou altera um Módulo Java (ModuloAdicional/TSIMOD), como a tela Módulos Adicionais. Sem codModulo cria (o Sankhya numera); com codModulo altera. RESOURCEID é o identificador único do módulo, no estilo de domínio invertido (ex.: br.com.dmtecnologia.mota.pixbb); é por ele que exportação/importação reconhece o módulo. Depois envie os JARs com mge_modulo_upload_jar (um por chamada; vários JARs no mesmo módulo compartilham o class loader). ESCRITA NO ERP: dry-run por padrão. ${G}`,
            inputSchema: { type: "object", properties: { codModulo: { type: "number" }, descricao: { type: "string" }, resourceId: { type: "string" }, confirm: CONFIRM }, required: ["descricao"] }
        },
        handler: async (args = {}) => {
            if (!args.descricao) return errorResult("descricao é obrigatória.");
            if (!args.codModulo && !args.resourceId) return errorResult("Para criar, informe resourceId (identificador único do módulo).");
            const inner = saveRecordXml("ModuloAdicional", { fields: { DESCRMODULO: args.descricao, RESOURCEID: args.resourceId }, key: args.codModulo ? { CODMODULO: args.codModulo } : undefined, resourceID: RES });
            return runGuardedWrite({ args, toolName: "mge_modulo_salvar", requestBody: { serviceName: "CRUDServiceProvider.saveRecord", resourceID: RES, requestBody: inner }, execute: () => xml("CRUDServiceProvider.saveRecord", inner) });
        }
    },
    {
        definition: {
            name: "mge_modulo_remover_jar",
            description: `Remove um JAR de um Módulo Java (ArquivoModulo/TSIJAR). O Sankhya recarrega o módulo na hora (sem reiniciar o servidor) e atualiza as ações agendadas que usam o módulo; recusa se houver ação agendada ativa usando o módulo (CORE_E04515). Antes de remover numa troca de versão, envie o novo JAR e confira as classes com mge_tela_listar_classes_modulo. ESCRITA NO ERP: dry-run por padrão. ${G}`,
            inputSchema: { type: "object", properties: { codModulo: { type: "number" }, codJar: { type: "number" }, confirm: CONFIRM }, required: ["codModulo", "codJar"] }
        },
        handler: async (args = {}) => {
            if (!int(args.codModulo) || !int(args.codJar)) return errorResult("codModulo e codJar devem ser inteiros positivos.");
            const inner = buildRemoveRecordInner("ArquivoModulo", { CODMODULO: args.codModulo, CODJAR: args.codJar }, RES);
            return runGuardedWrite({ args, toolName: "mge_modulo_remover_jar", requestBody: { serviceName: "CRUDServiceProvider.removeRecord", requestBody: inner }, execute: () => xml("CRUDServiceProvider.removeRecord", inner, false) });
        }
    },
    {
        definition: {
            name: "mge_modulo_remover",
            description: `Remove um Módulo Java inteiro (ModuloAdicional/TSIMOD) e, em cascata, seus JARs. Para as ações agendadas ligadas ao módulo. Confira antes, com mge_dd_listar_botoes e mge_dd_listar_eventos, se algum botão ou evento usa o codModulo no CONFIG: eles passariam a falhar. ESCRITA NO ERP: dry-run por padrão. ${G}`,
            inputSchema: { type: "object", properties: { codModulo: { type: "number" }, confirm: CONFIRM }, required: ["codModulo"] }
        },
        handler: async (args = {}) => {
            if (!int(args.codModulo)) return errorResult("codModulo deve ser inteiro positivo.");
            const inner = buildRemoveRecordInner("ModuloAdicional", { CODMODULO: args.codModulo }, RES);
            return runGuardedWrite({ args, toolName: "mge_modulo_remover", requestBody: { serviceName: "CRUDServiceProvider.removeRecord", requestBody: inner }, execute: () => xml("CRUDServiceProvider.removeRecord", inner, false) });
        }
    }
];
