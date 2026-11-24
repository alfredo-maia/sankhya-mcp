// Upload de JAR por link de uso único (gateway HTTP).
//
// O agente remoto não consegue transcrever megabytes de base64 na conversa,
// e o gateway não enxerga o disco dele. Fluxo:
//   1. mge_modulo_preparar_upload_jar (na sessão MCP) reserva um slot preso à
//      sessão, ao cliente ativo, a codModulo/codJar e ao SHA-256 revisado, e
//      devolve um link temporário;
//   2. o agente envia os bytes pelo terminal (curl --data-binary) a esse link,
//      que aceita um único envio e confere tamanho e SHA-256;
//   3. mge_modulo_upload_jar com uploadId: o gateway troca o uploadId pelos
//      bytes guardados (conteudoBase64) e segue o fluxo normal (dry-run/confirm).
// Os bytes ficam só em memória, expiram e são descartados após a gravação.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { MAX_JAR_BYTES, JAR_LIMIT_LABEL } from './upload-limits.js';

export const PREPARE_TOOL = 'mge_modulo_preparar_upload_jar';
export const UPLOAD_TOOL = 'mge_modulo_upload_jar';
export const UPLOAD_PATH = '/upload/jar';

const DEFAULT_TTL_MS = 15 * 60 * 1000;
const DEFAULT_MAX_TOTAL_BYTES = 4 * MAX_JAR_BYTES;
const DEFAULT_MAX_SLOTS = 20;
const NAME_RE = /^[^\\/\x00-\x1f\x7f]+\.jar$/i;

const blocked = (text) => ({ ok: false, text: `ALERTA_UPLOAD_JAR: ${text}` });
const posInt = (n) => Number.isSafeInteger(n) && n > 0;

export function prepareToolDef() {
    return {
        name: PREPARE_TOOL,
        description:
            'Prepara o envio de um JAR que está no disco do SEU runtime (Multica, Windows, terminal do agente) sem colar base64 na conversa. ' +
            'Informe codModulo, codJar, nomeArquivo e o sha256Esperado revisado (64 hex). Retorna um link de uso único (expira em 15 min) ' +
            'e o comando curl para enviar o arquivo pelo terminal, além de um uploadId. Depois do envio, chame mge_modulo_upload_jar com ' +
            'uploadId, codModulo, codJar, classesEsperadas e sha256Esperado (sem conteudoBase64): primeiro sem confirm (dry-run), depois confirm=true ' +
            'quando a escrita estiver autorizada. O link só aceita um envio, só serve para esta sessão e este cliente, e recusa bytes cujo SHA-256 divirja. ' +
            'Não imprima o conteúdo do arquivo nem tente reconstruí-lo; se o envio falhar, prepare um novo link.',
        inputSchema: {
            type: 'object',
            properties: {
                codModulo: { type: 'number', description: 'CODMODULO (TSIMOD) do JAR.' },
                codJar: { type: 'number', description: 'CODJAR do registro ArquivoModulo (novo ou existente).' },
                nomeArquivo: { type: 'string', description: 'Nome do arquivo terminado em .jar, sem diretórios.' },
                sha256Esperado: { type: 'string', pattern: '^[a-fA-F0-9]{64}$', description: 'SHA-256 completo revisado do JAR (64 hex).' },
            },
            required: ['codModulo', 'codJar', 'nomeArquivo', 'sha256Esperado'],
            additionalProperties: false,
        },
    };
}

// Acrescenta uploadId ao schema de mge_modulo_upload_jar (só existe no gateway).
export function withUploadIdArg(def) {
    if (def.name !== UPLOAD_TOOL) return def;
    const schema = def.inputSchema || { type: 'object', properties: {} };
    const oneOf = Array.isArray(schema.oneOf)
        ? schema.oneOf.map((alt) => ({ ...alt, not: { anyOf: [alt.not, { required: ['uploadId'] }].filter(Boolean) } }))
        : [];
    return {
        ...def,
        description:
            'NO GATEWAY (snkia-mcp): para um JAR no disco do seu runtime, use mge_modulo_preparar_upload_jar, envie o arquivo pelo link com curl ' +
            'e chame esta ferramenta com uploadId (sem conteudoBase64 nem caminhoArquivoLocal). ' + def.description,
        inputSchema: {
            ...schema,
            properties: {
                ...(schema.properties || {}),
                uploadId: { type: 'string', description: 'Id retornado por mge_modulo_preparar_upload_jar, após enviar o arquivo pelo link. Substitui conteudoBase64/nomeArquivo.' },
            },
            ...(oneOf.length ? { oneOf: [...oneOf, { required: ['uploadId'], not: { anyOf: [{ required: ['conteudoBase64'] }, { required: ['caminhoArquivoLocal'] }] } }] } : {}),
        },
    };
}

export function createJarUploadStore({
    ttlMs = DEFAULT_TTL_MS,
    maxTotalBytes = DEFAULT_MAX_TOTAL_BYTES,
    maxSlots = DEFAULT_MAX_SLOTS,
    now = Date.now,
} = {}) {
    const byId = new Map(); // uploadId -> slot
    const bySecret = new Map(); // sha256(secret) -> uploadId

    const secretKey = (secret) => createHash('sha256').update(String(secret)).digest('hex');
    const totalBytes = () => [...byId.values()].reduce((sum, s) => sum + (s.bytes?.length || 0), 0);

    function drop(slot) {
        byId.delete(slot.uploadId);
        bySecret.delete(slot.secretKey);
        slot.bytes = null;
    }

    function sweep() {
        const t = now();
        for (const slot of [...byId.values()]) if (slot.expiresAt <= t) drop(slot);
    }

    function dropOwner(owner) {
        for (const slot of [...byId.values()]) if (slot.owner === owner) drop(slot);
    }

    function prepare({ owner, clientKey, clientName, codModulo, codJar, nomeArquivo, sha256Esperado }) {
        sweep();
        if (!posInt(codModulo) || !posInt(codJar)) return blocked('codModulo e codJar devem ser inteiros positivos.');
        if (typeof nomeArquivo !== 'string' || !NAME_RE.test(nomeArquivo) || Buffer.byteLength(nomeArquivo) > 200) {
            return blocked('nomeArquivo deve ser só o nome do arquivo .jar, sem diretórios, por exemplo modulo.jar.');
        }
        if (typeof sha256Esperado !== 'string' || !/^[a-fA-F0-9]{64}$/.test(sha256Esperado)) {
            return blocked('sha256Esperado deve ser o SHA-256 completo revisado (64 hex).');
        }
        // Um preparo novo do mesmo JAR na mesma sessão substitui o anterior.
        for (const slot of [...byId.values()]) {
            if (slot.owner === owner && slot.codModulo === codModulo && slot.codJar === codJar) drop(slot);
        }
        if (byId.size >= maxSlots) return blocked('muitos envios pendentes no gateway; conclua ou aguarde expirar os anteriores.');
        const uploadId = 'jarup_' + randomBytes(12).toString('hex');
        const secret = randomBytes(32).toString('base64url');
        const slot = {
            uploadId, secretKey: secretKey(secret), owner, clientKey, clientName,
            codModulo, codJar, nomeArquivo, sha256: sha256Esperado.toLowerCase(),
            expiresAt: now() + ttlMs, received: false, receiving: false, bytes: null,
        };
        byId.set(uploadId, slot);
        bySecret.set(slot.secretKey, uploadId);
        return { ok: true, uploadId, secret, expiresAt: slot.expiresAt };
    }

    // Recebe os bytes pelo link. Retorna { status, body } para a resposta HTTP.
    function slotForSecret(secret) {
        sweep();
        const key = secretKey(secret);
        const uploadId = bySecret.get(key);
        const slot = uploadId && byId.get(uploadId);
        if (!slot || !timingSafeEqual(Buffer.from(slot.secretKey), Buffer.from(key))) return null;
        return slot;
    }

    function beginReceive(secret) {
        const slot = slotForSecret(secret);
        if (!slot) return { status: 404, body: { erro: 'link_invalido', mensagem: 'Link de upload inexistente, expirado ou já usado. Prepare um novo com mge_modulo_preparar_upload_jar.' } };
        if (slot.received || slot.receiving) return { status: 409, body: { erro: 'link_ja_usado', mensagem: 'Este link já recebeu um envio. Prepare um novo com mge_modulo_preparar_upload_jar se precisar reenviar.' } };
        slot.receiving = true;
        return { slot };
    }

    function finishReceive(slot, buffer) {
        slot.receiving = false;
        // Uso único: qualquer tentativa, válida ou não, consome o link.
        bySecret.delete(slot.secretKey);
        if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
            drop(slot);
            return { status: 400, body: { erro: 'corpo_vazio', mensagem: 'Nenhum byte recebido. Use curl --data-binary @arquivo.jar (com @). Prepare um novo link.' } };
        }
        if (buffer.length > MAX_JAR_BYTES) {
            drop(slot);
            return { status: 413, body: { erro: 'arquivo_grande', mensagem: `JAR acima de ${JAR_LIMIT_LABEL}.` } };
        }
        const sha256 = createHash('sha256').update(buffer).digest('hex');
        if (sha256 !== slot.sha256) {
            drop(slot);
            return { status: 422, body: { erro: 'sha256_divergente', mensagem: 'SHA-256 dos bytes recebidos diverge do hash revisado. Nada foi guardado. Confira se enviou o arquivo certo (curl --data-binary @arquivo.jar) e prepare um novo link.', sha256Recebido: sha256, bytes: buffer.length } };
        }
        if (totalBytes() + buffer.length > maxTotalBytes) {
            drop(slot);
            return { status: 507, body: { erro: 'memoria_cheia', mensagem: 'Gateway sem espaço para envios pendentes agora. Tente de novo em alguns minutos.' } };
        }
        slot.bytes = buffer;
        slot.received = true;
        return { status: 200, body: { ok: true, uploadId: slot.uploadId, bytes: buffer.length, sha256, proximoPasso: `Chame ${UPLOAD_TOOL} com uploadId=${slot.uploadId}, codModulo=${slot.codModulo}, codJar=${slot.codJar}, sha256Esperado e classesEsperadas; primeiro sem confirm.` } };
    }

    function abortReceive(slot) {
        slot.receiving = false;
        bySecret.delete(slot.secretKey);
        drop(slot);
    }

    // Troca uploadId pelos bytes nos argumentos de mge_modulo_upload_jar.
    function resolveArgs(args, { owner, clientKey }) {
        sweep();
        const slot = byId.get(args.uploadId);
        if (!slot || slot.owner !== owner) return blocked(`uploadId ${String(args.uploadId)} inexistente, expirado ou de outra sessão. Prepare um novo com ${PREPARE_TOOL}. Nenhuma gravação enviada.`);
        if (slot.clientKey !== clientKey) return blocked(`uploadId foi preparado para o cliente ${slot.clientName}, que não é o cliente ativo. Nenhuma gravação enviada.`);
        if (!slot.received) return blocked('o arquivo ainda não foi enviado pelo link. Rode o comando curl retornado pelo preparo e confira a resposta antes de chamar o upload. Nenhuma gravação enviada.');
        if (args.conteudoBase64 !== undefined || args.caminhoArquivoLocal !== undefined) return blocked('com uploadId, não informe conteudoBase64 nem caminhoArquivoLocal. Nenhuma gravação enviada.');
        if (args.codModulo !== slot.codModulo || args.codJar !== slot.codJar) {
            return blocked(`codModulo/codJar (${args.codModulo}/${args.codJar}) diferem dos preparados (${slot.codModulo}/${slot.codJar}). Nenhuma gravação enviada.`);
        }
        if (args.sha256Esperado !== undefined && String(args.sha256Esperado).toLowerCase() !== slot.sha256) {
            return blocked('sha256Esperado difere do hash usado no preparo. Nenhuma gravação enviada.');
        }
        const { uploadId, nomeArquivo: _ignored, ...rest } = args;
        return {
            ok: true,
            slot,
            args: { ...rest, conteudoBase64: slot.bytes.toString('base64'), nomeArquivo: slot.nomeArquivo, sha256Esperado: slot.sha256 },
        };
    }

    // Após uma chamada com confirm=true, os bytes não são reaproveitados.
    function consume(uploadId) {
        const slot = byId.get(uploadId);
        if (slot) drop(slot);
    }

    return { prepare, beginReceive, finishReceive, abortReceive, resolveArgs, consume, sweep, dropOwner, size: () => byId.size };
}

export function uploadUrl(publicBase, secret) {
    return `${String(publicBase).replace(/\/+$/, '')}${UPLOAD_PATH}/${secret}`;
}

// Origem pública do gateway: MCP_PUBLIC_URL (sem o /mcp) ou o host da requisição.
export function publicBaseFor(req) {
    const configured = String(process.env.MCP_PUBLIC_URL || '').trim();
    if (configured) {
        try { return new URL(configured).origin; } catch { /* cai para a requisição */ }
    }
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    return `${proto}://${host}`;
}

export function prepareText({ uploadId, url, expiresAt, nomeArquivo, clientName }) {
    const mins = Math.max(1, Math.round((expiresAt - Date.now()) / 60000));
    return [
        `Link de uso único preparado${clientName ? ` para ${clientName}` : ''} (expira em ${mins} min).`,
        `uploadId: ${uploadId}`,
        '',
        'Envie o arquivo pelo terminal do seu runtime (o caminho é o do arquivo local):',
        `  curl -sS --fail-with-body -X PUT --data-binary @"<caminho>/${nomeArquivo}" -H "Content-Type: application/java-archive" "${url}"`,
        'No PowerShell do Windows, use curl.exe (não o alias curl).',
        '',
        `A resposta deve trazer "ok": true com bytes e sha256. Depois chame ${UPLOAD_TOOL} com uploadId=${uploadId}, codModulo, codJar, sha256Esperado e classesEsperadas, primeiro sem confirm.`,
        'O link aceita um único envio; se falhar, prepare outro. Não reproduza o conteúdo do arquivo na conversa.',
    ].join('\n');
}
