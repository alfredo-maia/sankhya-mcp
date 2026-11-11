// Tools: mge_modulo_upload_jar
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
import { errorResult, jsonResult, runGuardedWrite, saveJarInSession } from "../core/http.js";
import fs from "fs";
import path from "path";
import { MAX_JAR_BYTES, JAR_LIMIT_LABEL } from "../core/upload-limits.js";
import { createHash } from "node:crypto";

export default [
  {
    definition: {
    name: "mge_modulo_upload_jar",
    description: "Guia disponível no resource sankhya://guides/upload-jar (resources/read). ARQUIVO NO CLIENTE WINDOWS/REMOTO: no Multica prefira mge_modulo_upload_jar_local com caminhoArquivoCliente e SHA-256 revisado; o conector lê o disco deste runtime e envia os bytes sem base64 na conversa. Não exige clone nem script manual. Em outros clientes, para JAR grande, execute scripts/upload-jar-client.js do repositório alfredo-maia/sankhya-mcp (branch fix/upload-jar-session) no terminal com Environment SNK_*. O programa transmite o base64 diretamente, sem copiar megabytes para a conversa. Alternativamente, leia os bytes pelo terminal do cliente, converta para base64 puro e envie em conteudoBase64 com nomeArquivo, codJar, codModulo e preferencialmente sha256Esperado completo (64 hex). Omita caminhoArquivoLocal nessa modalidade. Máximo 25 MiB decodificados. Comece sem confirm para validar nome, tamanho e hash em dry-run; só envie confirm=true quando a escrita estiver autorizada. caminhoArquivoLocal refere-se EXCLUSIVAMENTE ao disco do servidor MCP, não ao computador do cliente: não tente variações Windows, WSL ou caminhos cadastrados no projeto após ENOENT. Se não puder ler o arquivo no cliente, informe essa limitação. Nunca invente bytes, hash ou caminhos. Faz upload CORRETO de um .jar para o campo BLOB ArquivoModulo.ARQUIVO (TSIJAR), usado por Módulo Java (ModuloAdicional) referenciado em Eventos Programáveis (RJ) e Botões de Ação. IMPORTANTE: NUNCA envie o conteúdo do jar (bytes crus ou base64) direto num saveRecord — o Sankhya não decodifica base64 nesse caminho (persiste o texto literal como bytes, corrompendo o jar) e bytes de controle quebram o XML interno; o carregamento da classe falha depois em runtime com uma ZipException SILENCIOSA (sem erro visível), fazendo o Evento/Ação nunca disparar mesmo com tudo 'parecendo' certo. Esta tool faz o fluxo real em 2 passos: (1) upload multipart para /mge/sessionUpload.mge guardando os bytes crus na sessão HTTP; (2) DatasetSP.save do ArquivoModulo na mesma sessão, incluindo DESCRICAO e usando a referência mágica $file.session.key{...} em vez do conteúdo inline. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            caminhoArquivoLocal: { type: "string", description: "Use somente se o arquivo já existir no disco do servidor MCP. Caminhos Windows/WSL do cliente não são acessíveis aqui; nesse caso use conteudoBase64 + nomeArquivo" },
            conteudoBase64: { type: "string", description: "Bytes do JAR em base64 puro (máximo 25 MiB decodificados). Alternativa ao caminho no servidor; decodificado antes do multipart, nunca enviado como texto ao ERP." },
            nomeArquivo: { type: "string", description: "Nome terminado em .jar; obrigatório com conteudoBase64." },
            sha256Esperado: { type: "string", pattern: "^[a-fA-F0-9]{64}$", description: "SHA-256 completo esperado; divergência bloqueia inclusive o dry-run." },
            codJar: { type: "number", description: "CODJAR do registro ArquivoModulo (novo ou existente para atualizar)" },
            codModulo: { type: "number", description: "CODMODULO (TSIMOD) ao qual este jar pertence" },
            confirm: { type: "boolean", description: "true para executar de fato (fazer o upload multipart real e o saveRecord)." }
        },
        required: ["codJar", "codModulo"],
        oneOf: [
            { required: ["caminhoArquivoLocal"], not: { required: ["conteudoBase64"] } },
            { required: ["conteudoBase64", "nomeArquivo"], not: { required: ["caminhoArquivoLocal"] } }
        ]
    }
},
    handler: async (args) => {
    let fileBuffer;
    let fileName;
    try {
        if (![args.codJar, args.codModulo].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error('codJar e codModulo devem ser inteiros positivos.');
        const local = args.caminhoArquivoLocal !== undefined;
        const inline = args.conteudoBase64 !== undefined;
        if (local === inline) throw new Error("Informe exatamente uma origem: caminhoArquivoLocal (no servidor MCP) ou conteudoBase64.");
        if (inline) {
            const value = args.conteudoBase64;
            const maxBytes = MAX_JAR_BYTES;
            if (typeof value === "string" && value.length > 4 * Math.ceil(maxBytes / 3)) {
                throw new Error(`Tamanho excedido: limite ${JAR_LIMIT_LABEL}. Confira o tamanho dos bytes originais. Para arquivos maiores, use transferência autorizada para o servidor e caminhoArquivoLocal. Não trunque nem reempacote o artefato revisado.`);
            }
            if (typeof value !== "string" || !value.length
                || value.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(value)) {
                throw new Error("Base64 inválido. Leia os bytes originais e use Convert.ToBase64String no PowerShell ou Buffer.toString('base64') no Node; envie o resultado completo, sem prefixo data:, quebras de linha, comandos ou nomes de variáveis.");
            }
            fileBuffer = Buffer.from(value, "base64");
            if (fileBuffer.toString("base64") !== value) throw new Error("Base64 não canônico. Gere novamente a partir dos bytes originais, sem truncar, alterar o padding ou inserir prefixos/quebras de linha.");
            if (fileBuffer.length > maxBytes) throw new Error(`Tamanho decodificado excedeu ${JAR_LIMIT_LABEL}. Use transferência autorizada para o servidor e caminhoArquivoLocal.`);
            fileName = args.nomeArquivo;
            if (typeof fileName !== "string" || !/^[^\\/\x00-\x1f\x7f]+\.jar$/i.test(fileName)) {
                throw new Error("nomeArquivo deve ser um nome .jar sem diretórios ou caracteres de controle. Envie apenas o nome, por exemplo modulo.jar.");
            }
        } else {
            fileBuffer = fs.readFileSync(args.caminhoArquivoLocal);
            fileName = path.basename(args.caminhoArquivoLocal);
        }
        if (args.sha256Esperado !== undefined && (typeof args.sha256Esperado !== "string"
            || !/^[a-fA-F0-9]{64}$/.test(args.sha256Esperado)
            || createHash("sha256").update(fileBuffer).digest("hex") !== args.sha256Esperado.toLowerCase())) {
            throw new Error("SHA-256 divergente ou inválido; nenhum upload realizado. Recalcule o SHA-256 completo (64 hex) do arquivo original e compare com o hash aprovado na revisão. Se divergir, interrompa e peça nova revisão; não substitua silenciosamente o hash esperado.");
        }
    } catch (e) {
        if (e.code === "ENOENT") {
            return errorResult(`ALERTA_UPLOAD_JAR: arquivo não encontrado no servidor MCP: ${e.message}. caminhoArquivoLocal é lido no servidor, não no cliente. Não tente adivinhar outros caminhos. Se o JAR está no Windows/runtime do cliente, leia seus bytes pelo terminal desse cliente, converta para base64 puro e chame esta ferramenta com conteudoBase64, nomeArquivo, codJar, codModulo e sha256Esperado completo (64 hex), omitindo caminhoArquivoLocal e confirm para dry-run. Limite: 25 MiB decodificados. Se não puder ler os bytes no cliente, informe essa limitação. Nenhum upload foi realizado.`);
        }
        return errorResult(`ALERTA_UPLOAD_JAR: falha na preparação; nenhum upload realizado. ${e.message}`);
    }
    const sha256 = createHash("sha256").update(fileBuffer).digest("hex");
    const requestBody = {
        sha256,
        nomeArquivo: fileName,
        bytes: fileBuffer.length,
        rootEntity: "ArquivoModulo",
        serviceName: "DatasetSP.save",
        key: { CODJAR: args.codJar, CODMODULO: args.codModulo },
        fields: { CODJAR: args.codJar, CODMODULO: args.codModulo, DESCRICAO: fileName, ARQUIVO: `<${fileBuffer.length} bytes de '${fileName}', via $file.session.key{...}>` },
        _observacao: "Upload real via multipart /mge/sessionUpload.mge + $file.session.key{...} -- NÃO via CDATA/base64 inline (ver comentário de uploadFileToSessionKey no código); fields.ARQUIVO acima é só ilustrativo no dry-run."
    };
    try {
    return await runGuardedWrite({
        args, toolName: "mge_modulo_upload_jar", requestBody,
        execute: async () => {
            const result = await saveJarInSession(fileBuffer, { fileName, codJar: args.codJar, codModulo: args.codModulo });
            const sessionKey = result.sessionKey;
            return jsonResult({ sessionKeyUsado: sessionKey, sha256, bytesEnviados: fileBuffer.length, formatoDoSave: result.formato, conferenciaNoBanco: result.conferencia, resultado: result.data });
        }
    });
    } catch (e) {
        const status = e.response?.status;
        const correction = status === 413
            ? "O servidor do cliente recusou o tamanho (HTTP 413). O Sankhya não limita o upload; quem recusa é o proxy na frente dele (ex.: nginx client_max_body_size; na MOTA o limite fica perto de 5 MiB). A tela Módulos Adicionais usa o mesmo envio e também receberia 413. Saídas: o administrador do cliente aumenta o limite do proxy, ou o JAR é dividido em JARs menores no mesmo módulo (código e bibliotecas), cada um abaixo do limite (mge_guia tema=\"modulos\"). Não trunque o JAR."
            : status === 401 || status === 403
                ? "Confira a sessão e o Environment do cliente/ambiente escolhido; corrija a autenticação/permissão antes de nova tentativa, sem enviar senhas nos argumentos."
                : "Confira a conexão e a sessão do cliente/ambiente. Se houve timeout ou falha durante saveRecord, consulte o estado do registro e o artefato no ERP antes de decidir se pode repetir; a gravação pode ter sido aceita.";
        return errorResult(`ALERTA_UPLOAD_JAR: falha durante envio/gravação${status ? ` (HTTP ${status})` : ""}: ${e.message}. ${correction} O resultado da escrita deve ser conferido; não há confirmação de conclusão.`);
    }
    }
  }
];
