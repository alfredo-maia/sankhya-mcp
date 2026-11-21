import { databaseType } from '../core/database.js';
import { activationConfig, validateClasses, prepareDeployment, markDeployment, finishDeployment, summary } from "../core/module-activation.js";
import { restartModuleEntities, withRestartResult } from "../core/entity-restart.js";
// Tools: mge_modulo_upload_jar
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
import { errorResult, jsonResult, runGuardedWrite } from "../core/http.js";
import { buildJarWrite, executeDmexe, safeDmexeError } from "../core/dmexe.js";
import fs from "fs";
import path from "path";
import { MAX_JAR_BYTES, JAR_LIMIT_LABEL } from "../core/upload-limits.js";
import { createHash } from "node:crypto";

export default [
  {
    definition: {
    name: "mge_modulo_upload_jar",
    description: "Guia disponível no resource sankhya://guides/upload-jar (resources/read). ARQUIVO NO CLIENTE WINDOWS/REMOTO: no Multica prefira mge_modulo_upload_jar_local com caminhoArquivoCliente, SHA-256 revisado e classesEsperadas (conector local v2.0.0); o conector lê o disco deste runtime e envia os bytes sem base64 na conversa. Não exige clone nem script manual. Em outros clientes, para JAR grande, execute scripts/upload-jar-client.js do repositório alfredo-maia/sankhya-mcp (branch fix/gateway-write-cache, revisão com --classes) no terminal com Environment SNK_*. Use --classes com os nomes revisados para ativação gerenciada. O programa transmite o base64 diretamente, sem copiar megabytes para a conversa. Alternativamente, leia os bytes pelo terminal do cliente, converta para base64 puro e envie em conteudoBase64 com nomeArquivo, codJar, codModulo e preferencialmente sha256Esperado completo (64 hex). Omita caminhoArquivoLocal nessa modalidade. Máximo 25 MiB decodificados. Comece sem confirm para validar nome, tamanho e hash em dry-run; só envie confirm=true quando a escrita estiver autorizada. caminhoArquivoLocal refere-se EXCLUSIVAMENTE ao disco do servidor MCP, não ao computador do cliente: não tente variações Windows, WSL ou caminhos cadastrados no projeto após ENOENT. Se não puder ler o arquivo no cliente, informe essa limitação. Nunca invente bytes, hash ou caminhos. Grava o JAR em TSIJAR via ponte DMEXE (Oracle/SQL Server, conforme o perfil), reconstruindo os bytes em BLOB (Oracle) ou varbinary(max) (SQL Server), numa única transação. Não usa sessionUpload nem DatasetSP.save. Preserva os CODMODULO/CODJAR informados na inclusão ou atualização. Exige DMEXE instalada com PLSQL CLOB e permissão de execução. Não repete a escrita automaticamente. Após gravar, descobre entidades de botões (TSIBTA.CODMODULO ou CONFIG/javaCall) e eventos (TSIEVP.CONFIG/javaCall) ligados ao módulo e chama TelasAdicionais.restartEntity uma vez por entidade. Falha de descoberta/reinício retorna sucesso parcial; não reenvie o JAR. Com o ativador gerenciado configurado, exige classesEsperadas e hash revisado; valida ZIP/CRC, salva backup privado, verifica SHA-256 do BLOB, invalida o módulo em todos os nós esperados e verifica o classloader real, antes do reinício de entidades. Retorna deploymentId para mge_modulo_ativar_jar (retomar sem reenviar) e mge_modulo_reverter_jar (rollback explícito). Sem o ativador, reiniciar entidades não comprova invalidação do cache do módulo Java. ESCRITA NO ERP: dry-run por padrão.",
    inputSchema: {
        type: "object",
        properties: {
            caminhoArquivoLocal: { type: "string", description: "Use somente se o arquivo já existir no disco do servidor MCP. Caminhos Windows/WSL do cliente não são acessíveis aqui; nesse caso use conteudoBase64 + nomeArquivo" },
            conteudoBase64: { type: "string", description: "Bytes do JAR em base64 puro (máximo 25 MiB decodificados). Alternativa ao caminho no servidor; decodificado e reconstruído como BLOB pela DMEXE; nunca persistido como texto no ARQUIVO." },
            nomeArquivo: { type: "string", description: "Nome terminado em .jar; obrigatório com conteudoBase64." },
            sha256Esperado: { type: "string", pattern: "^[a-fA-F0-9]{64}$", description: "SHA-256 completo esperado; divergência bloqueia inclusive o dry-run." },
            classesEsperadas: { type: "array", minItems: 1, maxItems: 30, items: { type: "string" }, description: "Classes do JAR novo para verificar passivamente o classloader real. Obrigatório quando o ativador gerenciado estiver habilitado." },
            codJar: { type: "number", description: "CODJAR do registro ArquivoModulo (novo ou existente para atualizar)" },
            codModulo: { type: "number", description: "CODMODULO (TSIMOD) ao qual este jar pertence" },
            confirm: { type: "boolean", description: "true para gravar o BLOB via DMEXE; sem ele apenas valida e mostra metadados." }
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
        if (!fileBuffer.length) throw new Error("JAR vazio; nenhum upload realizado.");
        if (!/^[^\\/\x00-\x1f\x7f]+\.jar$/i.test(fileName) || Buffer.byteLength(fileName) > 2000) throw new Error("Nome do arquivo .jar inválido ou muito longo.");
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
    let manager, dialect;
    try {
        dialect = databaseType();
        manager = await activationConfig();
        if (manager) {
            validateClasses(args.classesEsperadas);
            if (!args.sha256Esperado) throw new Error("Ativação gerenciada exige sha256Esperado revisado.");
            if (args.codModulo === manager.activatorModuleId) throw new Error("O módulo estável do ativador não pode ser atualizado por este fluxo.");
        }
    } catch (e) { return errorResult(`ALERTA_UPLOAD_JAR: ${safeDmexeError(e.message)} Nenhuma gravação enviada.`); }
    const requestBody = {
        banco: dialect,
        sha256,
        nomeArquivo: fileName,
        bytes: fileBuffer.length,
        rootEntity: "ArquivoModulo",
        serviceName: "CRUDServiceProvider.saveRecord",
        via: "DMEXE",
        key: { CODJAR: args.codJar, CODMODULO: args.codModulo },
        fields: { CODJAR: args.codJar, CODMODULO: args.codModulo, DESCRICAO: fileName, ARQUIVO: `<${fileBuffer.length} bytes; BLOB via DMEXE>` },
        ativacaoGerenciada: manager ? { backup: true, checksumBlob: true, expectedNodes: manager.expectedNodes, classesEsperadas: args.classesEsperadas } : false,
        reinicioEntidades: { automatico: true, servico: "TelasAdicionais.restartEntity", descoberta: "Entidades vinculadas ao módulo por botões TSIBTA e eventos TSIEVP, sem duplicatas" },
        _observacao: "DMEXE com SQL específico do banco configurado; reconstrução binária e escrita sem retry. Não dispara listeners/cache Java. Confira a ativação no ERP."
    };
    try {
    return await runGuardedWrite({
        args, toolName: "mge_modulo_upload_jar", requestBody,
        execute: async () => {
            const plsql = buildJarWrite(fileBuffer, { fileName, codJar: args.codJar, codModulo: args.codModulo });
            if (manager) {
                const state = await prepareDeployment(manager, args, fileBuffer);
                await markDeployment(manager, state, 'writing');
                try { await executeDmexe(plsql); }
                catch (e) {
                    state.phase = 'write_unknown'; state.error = safeDmexeError(e.message);
                    try { await markDeployment(manager, state, state.phase); } catch { state.error += ' Falha ao persistir o estado local.'; }
                    return { ...jsonResult(summary(state)), isError: true };
                }
                state.writeConfirmed = true;
                let managed;
                try {
                    await markDeployment(manager, state, 'written');
                    managed = await finishDeployment(manager, state);
                } catch (e) {
                    state.phase = 'activation_pending'; state.error = safeDmexeError(e.message);
                    managed = summary(state);
                }
                return { ...jsonResult(managed), ...(managed.sucessoParcial ? { isError: true } : {}) };
            }
            const result = await executeDmexe(plsql);
            const reinicio = await restartModuleEntities(args.codModulo);
            return withRestartResult({ ...result, gravadoNoBanco: true, key: requestBody.key,
                sha256, bytesEnviados: fileBuffer.length, formatoDoSave: "DMEXE/BLOB",
                conferenciaNoBanco: { tamanhoValidadoNaTransacao: true, hashDoBlobVerificado: false },
                ativacaoRuntimeConfirmada: false,
                aviso: "A escrita SQL não dispara ArquivoModuloListener nem limpa caches Java/ações agendadas. Valide a ativação do módulo no ERP. O reinício das entidades vinculadas é informado separadamente e não comprova invalidação do CustomModuleLoader. SHA-256 retornado é dos bytes de entrada, não uma leitura do BLOB persistido." }, reinicio);
        }
    });
    } catch (e) {
        const status = e.response?.status;
        const correction = status === 413
            ? "O proxy ou serviço recusou o bloco DMEXE (HTTP 413). O PL/SQL hexadecimal ocupa aproximadamente o dobro dos bytes do JAR, mais instruções. Confira o limite do proxy e o suporte a CLOB na DMEXE; solicite adequação ao administrador. Não trunque o JAR."
            : status === 401 || status === 403
                ? "Confira a sessão e o Environment do cliente/ambiente escolhido; corrija a autenticação/permissão antes de nova tentativa, sem enviar senhas nos argumentos."
                : "Confira a conexão e a sessão do cliente/ambiente. Se houve timeout ou falha durante saveRecord, consulte o estado do registro e o artefato no ERP antes de decidir se pode repetir; a gravação pode ter sido aceita.";
        return errorResult(`ALERTA_UPLOAD_JAR: falha durante envio/gravação${status ? ` (HTTP ${status})` : ""}: ${safeDmexeError(e.message)}. ${correction} O resultado da escrita deve ser conferido; não há confirmação de conclusão.`);
    }
    }
  }
];
