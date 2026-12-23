// Módulos Java (tela "Módulos Adicionais", resource br.com.sankhya.core.cfg.modulo.java):
// ModuloAdicional (TSIMOD) e seus JARs ArquivoModulo (TSIJAR). Todos os JARs de um
// módulo entram no mesmo class loader (CustomModuleLoader), então dá para dividir
// um JAR grande em vários (código + bibliotecas) quando um proxy limita o upload.
// O envio de cada JAR continua sendo mge_modulo_upload_jar.
import { buildRemoveRecordInner, callJson, callXml, errorResult, jsonResult, runGuardedWrite, wrapServiceRequest } from "../core/http.js";
import { saveRecordXml } from "./construtor-telas-crud.js";
import { baixarJar } from "../core/jar-download.js";
import { ARQUIVO_URI, MAX_BYTES } from "../core/arquivos.js";
import { buscarCodigo, descompilar, lerClasse, resumoCurto, zipDoFonte } from "../core/jar-decompile.js";

const RES = "br.com.sankhya.core.cfg.modulo.java";
const CONFIRM = { type: "boolean", description: "true para executar de fato. Sem ele, só mostra o que seria enviado (dry-run)." };
const G = 'Guia: mge_guia tema="modulos".';
const GD = 'Guia: mge_guia tema="descompilar".';
const SHA = { type: "string", description: "sha256 devolvido por mge_modulo_descompilar_jar." };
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
            description: `Baixa o JAR que está gravado no ERP (TSIJAR.ARQUIVO), para guardar uma cópia ou descompilar no seu computador. Informe codModulo e codJar (veja em mge_modulo_listar). Confere o tamanho com o do banco e a integridade do ZIP, e devolve nome, bytes, SHA-256 e, no gateway, um link temporário para baixar: use curl -o no terminal, sem trazer o conteúdo para a conversa. Limite de 25 MiB. No modo API Gateway lê o arquivo por consulta SQL (só Oracle). Somente leitura; no modo legado o ERP registra o download no log de LGPD. ${G}`,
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
            name: "mge_modulo_descompilar_jar",
            description: `Descompila com o JADX um JAR gravado no ERP e mostra o que há nele: pacotes, botões de ação, eventos, regras, ações agendadas, recursos (SQL, XML) e classes em que o JADX avisou problema. Devolve o sha256, usado em mge_modulo_ler_classe e mge_modulo_buscar_codigo, e um link temporário para o ZIP do fonte. Informe codModulo e codJar (veja em mge_modulo_listar). Pode levar até alguns minutos. O JAR é só lido, nunca executado. No modo API Gateway lê o arquivo por consulta SQL (só Oracle). Somente leitura; no modo legado o ERP registra o download no log de LGPD. ${GD}`,
            inputSchema: { type: "object", properties: { codModulo: { type: "number", description: "CODMODULO (TSIMOD)." }, codJar: { type: "number", description: "CODJAR (TSIJAR)." } }, required: ["codModulo", "codJar"] }
        },
        handler: async (args = {}) => {
            if (!int(args.codModulo) || !int(args.codJar)) return errorResult("codModulo e codJar devem ser inteiros positivos.");
            try {
                const { nome, dados } = await baixarJar(args.codModulo, args.codJar);
                const { sha256, resumo, doCache } = await descompilar(dados);
                const zip = zipDoFonte(sha256, MAX_BYTES);
                const info = { codModulo: args.codModulo, codJar: args.codJar, jar: nome, sha256, reaproveitado: doCache, ...resumoCurto(resumo),
                    fonte: !zip ? "ZIP grande demais para o link; use mge_modulo_ler_classe" : zip.semBibliotecas ? "ZIP sem as bibliotecas embutidas" : "ZIP completo" };
                const base = String(nome || `modulo-${args.codModulo}-${args.codJar}`).replace(/\.jar$/i, "");
                return { content: [
                    ...jsonResult(info).content,
                    ...(zip ? [{ type: "resource", resource: { uri: `${ARQUIVO_URI}${base.slice(0, 65)}-fonte.zip`, mimeType: "application/zip", blob: zip.dados.toString("base64") } }] : [])
                ] };
            } catch (e) { return errorResult(`JAR não descompilado: ${e.message}. Nada foi alterado no ERP.`); }
        }
    },
    {
        definition: {
            name: "mge_modulo_ler_classe",
            description: `Mostra o código Java de uma classe (ou um recurso de texto, como um .sql) de um JAR já descompilado por mge_modulo_descompilar_jar, com número de linha. Aceita o nome completo ou só o simples. Classe grande vem em partes. Não consulta o ERP. Somente leitura. ${GD}`,
            inputSchema: { type: "object", properties: { sha256: SHA, classe: { type: "string", description: "Ex.: br.com.empresa.MinhaClasse, MinhaClasse ou recursos/sql/criar.sql." }, parte: { type: "number", description: "Parte a ler, a partir de 1 (padrão 1)." } }, required: ["sha256", "classe"] }
        },
        handler: async (args = {}) => {
            if (args.parte !== undefined && !int(args.parte)) return errorResult("parte deve ser inteiro positivo.");
            try {
                const { codigo, ...info } = lerClasse(args.sha256, args.classe, args.parte ?? 1);
                return { content: [{ type: "text", text: `${info.arquivo} — ${info.linhas} linhas, parte ${info.parte} de ${info.partes}\n\n${codigo}` }] };
            } catch (e) { return errorResult(`Classe não lida: ${e.message}.`); }
        }
    },
    {
        definition: {
            name: "mge_modulo_buscar_codigo",
            description: `Procura um texto (sem diferenciar maiúsculas) no fonte de um JAR já descompilado por mge_modulo_descompilar_jar: nome de tabela, campo, mensagem de erro, URL ou método. Devolve arquivo, linha e trecho. Bibliotecas embutidas ficam de fora por padrão. Não consulta o ERP. Somente leitura. ${GD}`,
            inputSchema: { type: "object", properties: { sha256: SHA, texto: { type: "string", description: "Texto literal, com 2 caracteres ou mais. Ex.: TGFFIN." }, incluirBibliotecas: { type: "boolean", description: "true para procurar também nas bibliotecas embutidas." }, limite: { type: "number", description: "Máximo de linhas (padrão 60, até 200)." } }, required: ["sha256", "texto"] }
        },
        handler: async (args = {}) => {
            if (typeof args.texto !== "string" || args.texto.trim().length < 2) return errorResult("texto deve ter 2 caracteres ou mais.");
            if (args.limite !== undefined && !int(args.limite)) return errorResult("limite deve ser inteiro positivo.");
            try {
                return jsonResult(buscarCodigo(args.sha256, args.texto.trim(), { incluirBibliotecas: args.incluirBibliotecas === true, limite: Math.min(args.limite ?? 60, 200) }));
            } catch (e) { return errorResult(`Busca não feita: ${e.message}.`); }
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
