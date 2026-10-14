// Tools: mge_modulo_upload_jar
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
import { buildSaveRecordInner, callXml, errorResult, jsonResult, runGuardedWrite, uploadFileToSessionKey, wrapServiceRequest } from "../core/http.js";
import fs from "fs";
import path from "path";

export default [
  {
    definition: {
    name: "mge_modulo_upload_jar",
    description: "Faz upload CORRETO de um .jar para o campo BLOB ArquivoModulo.ARQUIVO (TSIJAR), usado por Módulo Java (ModuloAdicional) referenciado em Eventos Programáveis (RJ) e Botões de Ação. IMPORTANTE: NUNCA envie o conteúdo do jar (bytes crus ou base64) direto num saveRecord — o Sankhya não decodifica base64 nesse caminho (persiste o texto literal como bytes, corrompendo o jar) e bytes de controle quebram o XML interno; o carregamento da classe falha depois em runtime com uma ZipException SILENCIOSA (sem erro visível), fazendo o Evento/Ação nunca disparar mesmo com tudo 'parecendo' certo. Esta tool faz o fluxo real em 2 passos: (1) upload multipart para /mge/sessionUpload.mge guardando os bytes crus na sessão HTTP; (2) saveRecord do ArquivoModulo usando a referência mágica $file.session.key{...} em vez do conteúdo inline. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            caminhoArquivoLocal: { type: "string", description: "Caminho absoluto do arquivo .jar no filesystem local do servidor MCP (ex: /tmp/meujar.jar)" },
            codJar: { type: "number", description: "CODJAR do registro ArquivoModulo (novo ou existente para atualizar)" },
            codModulo: { type: "number", description: "CODMODULO (TSIMOD) ao qual este jar pertence" },
            confirm: { type: "boolean", description: "true para executar de fato (fazer o upload multipart real e o saveRecord)." }
        },
        required: ["caminhoArquivoLocal", "codJar", "codModulo"]
    }
},
    handler: async (args) => {
    const filePath = args.caminhoArquivoLocal;
    let fileBuffer;
    try {
        fileBuffer = fs.readFileSync(filePath);
    } catch (e) {
        return errorResult(`Não foi possível ler o arquivo local '${filePath}': ${e.message}`);
    }
    const fileName = path.basename(filePath);
    const requestBody = {
        rootEntity: "ArquivoModulo",
        key: { CODJAR: args.codJar, CODMODULO: args.codModulo },
        fields: { CODJAR: args.codJar, CODMODULO: args.codModulo, ARQUIVO: `<${fileBuffer.length} bytes de '${fileName}', via $file.session.key{...}>` },
        _observacao: "Upload real via multipart /mge/sessionUpload.mge + $file.session.key{...} -- NÃO via CDATA/base64 inline (ver comentário de uploadFileToSessionKey no código); saveRecord.ARQUIVO acima é só ilustrativo no dry-run."
    };
    return runGuardedWrite({
        args, toolName: "mge_modulo_upload_jar", requestBody,
        execute: async () => {
            const sessionKey = await uploadFileToSessionKey(fileBuffer, { fileName });
            const fields = { CODJAR: args.codJar, CODMODULO: args.codModulo, ARQUIVO: `$file.session.key{${sessionKey}}` };
            const inner = buildSaveRecordInner("ArquivoModulo", fields, { CODJAR: args.codJar, CODMODULO: args.codModulo });
            const xml = wrapServiceRequest("CRUDServiceProvider.saveRecord", inner);
            const result = await callXml("CRUDServiceProvider.saveRecord", xml, { module: "mge" });
            return jsonResult({ sessionKeyUsado: sessionKey, bytesEnviados: fileBuffer.length, resultado: result.data });
        }
    });
    }
  }
];
