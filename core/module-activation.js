import { databaseType } from './database.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { BASE_URL, envTarget, SANKHYA_USER, SANKHYA_PASS } from './config.js';
import { callJson } from './http.js';
import { relayDefaultResource } from './relay.js';
import { buildJarWrite, executeDmexe, safeDmexeError } from './dmexe.js';
import { restartModuleEntities } from './entity-restart.js';
import { resolveActivationConfig, resolveRegistrationConfig, resolveInvalidationConfig, activationStatus } from './activation-config.js';
import { callPortalInternal } from './portal-resolve.js';
import { readZipEntries } from './construtor-telas.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const runFile = promisify(execFile);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PREFIX = 'DM_MCP_ACTIVATION_V1:';

async function activationDocument() {
    // Portal (incremento): o ativador vem do cadastro do cliente, injetado como
    // um documento de um perfil só. Tem precedência sobre o arquivo estático.
    const inline = process.env.SANKHYA_MODULE_ACTIVATION_INLINE;
    if (inline && inline.trim()) {
        try { return JSON.parse(inline); }
        catch { throw new Error('Configuração do ativador (inline do portal) inválida.'); }
    }
    const file = process.env.SANKHYA_MODULE_ACTIVATION_CONFIG || path.join(root, 'module-activation.config.json');
    try { return JSON.parse(await fs.readFile(file, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return null; throw new Error('Configuração do ativador ausente ou inválida.'); }
}

const activationContext = () => ({ target: envTarget, profile: process.env.SANKHYA_PROFILE || null, baseUrl: BASE_URL, root });
export async function activationConfig() {
    return resolveActivationConfig(await activationDocument(), activationContext());
}
export async function registrationConfig() {
    return resolveRegistrationConfig(await activationDocument(), activationContext());
}
export async function invalidationConfig() {
    return resolveInvalidationConfig(await activationDocument(), activationContext());
}
export async function activatorStatus() {
    return activationStatus(await activationDocument(), activationContext());
}

export function validateClasses(names) {
    if (!Array.isArray(names) || !names.length || names.length > 30 || names.some(n => typeof n !== 'string' || !/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(n))) throw new Error('Informe de 1 a 30 classesEsperadas, com os nomes completos das classes do JAR.');
    return [...new Set(names)];
}

export function parseActivatorResponse(data, operation) {
    if (!['1', '2'].includes(String(data?.status))) {
        let message = data?.statusMessage?.$ ?? data?.statusMessage;
        if (typeof message === 'string' && /^[A-Za-z0-9+/=\s]+$/.test(message) && message.trim().length % 4 === 0) {
            const decoded = Buffer.from(message.trim(), 'base64').toString('utf8');
            if (!decoded.includes('\uFFFD')) message = decoded;
        }
        throw new Error(`O serviço nativo recusou o ativador: ${safeDmexeError(message).slice(0, 600)} Nenhum login será repetido automaticamente.`);
    }
    let message = data.statusMessage?.$ ?? data.statusMessage;
    if (typeof message !== 'string') throw new Error('Retorno do ativador sem protocolo verificável.');
    message = message.trim();
    if (!message.startsWith(PREFIX)) {
        const bytes = Buffer.from(message, 'base64');
        const utf8 = bytes.toString('utf8');
        message = (utf8.includes('\uFFFD') ? bytes.toString('latin1') : utf8).trim();
    }
    if (!message.startsWith(PREFIX)) throw new Error('Retorno do ativador sem protocolo verificável.');
    let out;
    try { out = JSON.parse(message.slice(PREFIX.length)); } catch { throw new Error('JSON do ativador inválido.'); }
    if (out.protocol !== 1 || out.operation !== operation) throw new Error('Protocolo/operação do ativador divergente.');
    return out;
}

export function validateActivatorJarKey(out, expected) {
    function identifier(value, field) {
        // JSONObject(Map) da biblioteca do ERP serializa BigDecimal como texto.
        // Aceitar só números inteiros seguros ou sua representação decimal canônica.
        // Number() isolado também aceitaria null, booleanos, espaços e notação científica.
        if (typeof value === 'string' && /^[1-9][0-9]{0,15}$/.test(value)) value = Number(value);
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
            throw new Error(`Chave de JAR inválida no retorno do ativador: ${field} deve ser inteiro positivo seguro.`);
        }
        return value;
    }
    if (!Number.isSafeInteger(expected.codModulo) || expected.codModulo <= 0
        || !Number.isSafeInteger(expected.codJar) || expected.codJar <= 0) throw new Error('Chave de JAR solicitada inválida.');
    const codModulo = identifier(out.codModulo, 'codModulo');
    const codJar = identifier(out.codJar, 'codJar');
    if (codModulo !== expected.codModulo || codJar !== expected.codJar) {
        throw new Error(`O ativador respondeu para outra chave de JAR. Esperada: módulo ${expected.codModulo}, CODJAR ${expected.codJar}; recebida: módulo ${codModulo}, CODJAR ${codJar}.`);
    }
    // O restante do fluxo recebe IDs numéricos, sem alterar hashes ou outros campos.
    return { ...out, codModulo, codJar };
}

// Grava os nós descobertos pelo REGISTER no cadastro do cliente (portal), quando
// a sessão veio do portal. Best-effort: nunca derruba o REGISTER.
async function persistDiscoveredNodes(config, nodes, cluster) {
    const clientId = config.profile || process.env.SANKHYA_PROFILE;
    if (!clientId || !process.env.PORTAL_URL || !process.env.PORTAL_INTERNAL_KEY) {
        return { ok: false, motivo: 'portal não configurado para write-back' };
    }
    try {
        const body = { nodes };
        if (typeof cluster === 'boolean') body.cluster = cluster;
        const res = await callPortalInternal(
            `/internal/clients/${encodeURIComponent(clientId)}/activator-nodes`, body);
        if (!res.ok) return { ok: false, motivo: `portal respondeu HTTP ${res.status}` };
        return { ok: true, nos: nodes.length, cluster: body.cluster,
            proximoPasso: 'Nós gravados no cadastro do cliente. Esta sessão ainda usa o cadastro anterior: reconecte o MCP (nova sessão) antes do upload gerenciado.' };
    } catch (e) {
        return { ok: false, motivo: e.message };
    }
}

export async function invokeActivator(config, operation, args = {}) {
    if (config.registrationOnly && operation !== 'REGISTER') throw new Error('Cadastro de descoberta permite somente REGISTER; ativação e cache exigem configuração habilitada e todos os nós esperados.');
    const params = { OPERACAO: operation, ...(args.codModulo ? { CODMODULO: args.codModulo, CODJAR: args.codJar } : {}),
        ...(args.sha256 ? { SHA256: args.sha256 } : {}), ...(args.classes ? { CLASSES: args.classes.join(',') } : {}),
        ...(args.entities ? { ENTITIES: args.entities.join(',') } : {}),
        // INVALIDATE_CLUSTER faz o fan-out interno nó-a-nó por dentro do ERP: precisa saber
        // qual botão (actionID/entidade) replicar nos outros nós, e recebe a credencial de
        // serviço que o MCP já tem (o ativador não lê senha do ERP). -D nos nós é só fallback.
        // Nunca use nomes "MASTER_*": o Sankhya os trata como campos do registro mestre e tenta
        // carregá-lo pela PK antes da ação ("Elemento de um EntityPrimaryKey não pode ser nulo").
        ...(operation === 'INVALIDATE_CLUSTER' ? { ACTION_ID: config.actionId, BTN_ENTITY: config.masterEntity,
            ...(SANKHYA_USER && SANKHYA_PASS ? { NODEAUTH_USER: SANKHYA_USER, NODEAUTH_PASS: SANKHYA_PASS } : {}) } : {}),
        EXPECTED_NODES: config.expectedNodes.join(',') };
    const result = await callJson('ActionButtonsSP.executeJava', { javaCall: {
        actionID: String(config.actionId), masterEntityName: config.masterEntity, rows: { row: [] },
        params: { param: Object.entries(params).map(([paramName, value]) => ({ paramName, type: 'S', $: String(value) })) }
    } }, { retrySession: 'status3', resourceID: config.resourceId || relayDefaultResource(config.masterEntity) });
    const out = parseActivatorResponse(result.data, operation);
    if (operation === 'REGISTER') {
        const nodes = out.nodes;
        if (out.registered !== true || typeof out.cluster !== 'boolean' || !Array.isArray(nodes)
            || nodes.some(node => typeof node !== 'string' || !node.trim() || node !== node.trim() || node.includes(','))
            || new Set(nodes).size !== nodes.length || !nodes.includes(out.node)
            || nodes.length < (out.cluster ? 2 : 1) || (!out.cluster && nodes.length !== 1)) throw new Error('REGISTER retornou identidade ou topologia inválida/incompleta.');
        if (config.cluster != null && out.cluster !== config.cluster
            || config.expectedNodes.length && (nodes.length !== config.expectedNodes.length || !config.expectedNodes.every(node => nodes.includes(node)))) {
            throw new Error('REGISTER retornou topologia diferente da configuração esperada.');
        }
        // Write-back: persiste os nós descobertos no cadastro do cliente (portal),
        // para que ACTIVATE/RESET_EVENTS validem contra eles sem digitação. Best-effort.
        out.nodesPersistidos = await persistDiscoveredNodes(config, nodes, out.cluster);
    } else if (operation === 'INVALIDATE') {
        // Invalidação é broadcast nativo: o nó atendente não precisa estar em expectedNodes
        // (nenhum ACK por nó é aguardado). Confere apenas o tipo de topologia e a identidade do nó.
        if (out.cluster !== config.cluster) throw new Error('O ativador respondeu por topologia diferente da configuração.');
        if (typeof out.node !== 'string' || !out.node.trim()) throw new Error('O ativador não identificou o nó atendente.');
    } else if (operation === 'INVALIDATE_CLUSTER') {
        // Fan-out interno: o nó atendente é o que o balanceador escolheu (não precisa estar em
        // expectedNodes); o próprio ERP descobre os nós e replica a invalidação internamente.
        if (out.cluster !== config.cluster) throw new Error('O ativador respondeu por topologia diferente da configuração.');
        if (typeof out.node !== 'string' || !out.node.trim()) throw new Error('O ativador não identificou o nó atendente.');
    } else if (out.cluster !== config.cluster || !config.expectedNodes.includes(out.node)) throw new Error('O ativador respondeu por nó ou topologia diferente da configuração.');
    return args.codModulo ? validateActivatorJarKey(out, args) : out;
}

async function directory(config, id) {
    if (!ID.test(id)) throw new Error('deploymentId inválido.');
    const dir = path.join(config.stateDir, id);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    return dir;
}
async function persist(config, state) {
    const dir = await directory(config, state.id);
    const temporary = path.join(dir, `${randomUUID()}.tmp`);
    await fs.writeFile(temporary, JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2), { mode: 0o600, flag: 'wx' });
    await fs.rename(temporary, path.join(dir, 'state.json'));
}
export async function deploymentState(config, id) {
    if (!ID.test(id)) throw new Error('deploymentId inválido.');
    const state = JSON.parse(await fs.readFile(path.join(config.stateDir, id, 'state.json'), 'utf8'));
    if (state.id !== id || state.target !== envTarget || state.baseUrl !== BASE_URL
        || (state.profile ?? null) !== (process.env.SANKHYA_PROFILE || null)) throw new Error('O deployment pertence a outro cliente/perfil/ambiente.');
    return state;
}
// Traduz a falha do validador local (java ArchiveChecks) separando a causa: antes,
// "java ausente no servidor do MCP" e "JAR recusado" viravam a mesma mensagem, e o
// diagnóstico ia para o servidor do ERP (onde não há nada a instalar).
export function validatorFailure(error, javaCommand = 'java') {
    const suffix = ' Nenhuma gravação enviada ao ERP.';
    if (error?.code === 'ENOENT') {
        return `Validador do JAR indisponível no servidor do MCP: comando "${javaCommand}" não encontrado. `
            + 'O validador roda no próprio gateway (não no ERP): instale um JRE na imagem/host do MCP ou defina SANKHYA_ACTIVATOR_JAVA.' + suffix;
    }
    if (error?.killed || error?.signal) return 'Validador do JAR não respondeu em 30 s no servidor do MCP.' + suffix;
    const stderr = String(error?.stderr || '');
    const motivo = (stderr.match(/Exception[^:\n]*:\s*([^\n]+)/) || [])[1]
        || stderr.split('\n').map(s => s.trim()).find(Boolean) || `saída ${error?.code ?? 'desconhecida'}`;
    return `JAR recusado pelo validador (ZIP/CRC/classes): ${motivo.slice(0, 300)}.` + suffix;
}

// O ERP Sankhya roda Java 8: classe com major version > 52 (Java 9+) passa no
// ZIP/CRC mas quebra no ERP com UnsupportedClassVersionError. O ArchiveChecks não
// confere versão; conferimos aqui lendo o cabeçalho de cada .class. Ficam de fora
// META-INF/versions/* (multi-release) e module-info.class: o Java 8 não os carrega.
export const ERP_MAX_CLASS_MAJOR = 52;
export function classVersionViolations(buffer, max = ERP_MAX_CLASS_MAJOR) {
    const out = [];
    for (const [name, data] of readZipEntries(buffer)) {
        if (!name.endsWith('.class') || name.startsWith('META-INF/versions/') || /(^|\/)module-info\.class$/.test(name)) continue;
        if (!data || data.length < 8 || data.readUInt32BE(0) !== 0xCAFEBABE) { out.push({ name, major: null }); continue; }
        const major = data.readUInt16BE(6);
        if (major > max) out.push({ name, major });
    }
    return out;
}
function describeViolations(violations) {
    const shown = violations.slice(0, 5).map(v => v.major === null
        ? `${v.name} (não é um .class legível)` : `${v.name} (versão ${v.major} = Java ${v.major - 44})`);
    return shown.join(', ') + (violations.length > 5 ? ` e mais ${violations.length - 5}` : '');
}

async function validateCandidate(buffer, config, id, classes) {
    if (buffer.length > 25 * 1024 * 1024) throw new Error('Instalação gerenciada aceita JAR até 25 MiB.');
    const file = path.join(await directory(config, id), 'candidate.jar');
    const javaCommand = process.env.SANKHYA_ACTIVATOR_JAVA || 'java';
    try {
        await fs.writeFile(file, buffer, { flag: 'wx', mode: 0o600 });
        try {
            await runFile(javaCommand, ['-cp', path.join(root, 'erp-activator/artifacts/1.1.1/dm-mcp-module-activator-1.1.1.jar'),
                'br.com.dm.sankhya.mcp.ArchiveChecks', file, classes.join(',')], { timeout: 30000, maxBuffer: 64000 });
        } catch (e) { throw new Error(validatorFailure(e, javaCommand)); }
    } finally { await fs.rm(file, { force: true }); }
    // ZIP/CRC já aprovados pelo validador Java; agora a compatibilidade com o ERP.
    const violations = classVersionViolations(buffer);
    if (violations.length) {
        throw new Error(`JAR incompatível com o ERP, que roda Java 8 (classes até a versão ${ERP_MAX_CLASS_MAJOR}): ${describeViolations(violations)}. `
            + 'Recompile com --release 8 (ou -source 8 -target 8). Nenhuma gravação enviada ao ERP.');
    }
}

export async function prepareDeployment(config, args, buffer, dependencies = {}) {
    if (args.codModulo === config.activatorModuleId) throw new Error('O módulo estável do ativador não pode ser atualizado por este fluxo.');
    const classes = validateClasses(args.classesEsperadas);
    const sha256 = digest(buffer);
    if (!HASH.test((args.sha256Esperado || '').toLowerCase()) || args.sha256Esperado?.toLowerCase() !== sha256) throw new Error('Instalação gerenciada exige sha256Esperado revisado e completo.');
    const id = randomUUID();
    await (dependencies.validateCandidate || validateCandidate)(buffer, config, id, classes);
    const previous = await invokeActivator(config, 'BACKUP', args);
    if (databaseType() === 'sqlserver' && !previous.databaseLockDialects?.includes('sqlserver')) throw new Error('Ativação gerenciada SQL Server exige ativador 1.1.1 ou superior com trava compatível; nenhuma gravação enviada.');
    const state = { schema: 1, id, target: envTarget, profile: process.env.SANKHYA_PROFILE || null, baseUrl: BASE_URL, codModulo: args.codModulo, codJar: args.codJar,
        sha256, classes, phase: 'prepared', attempts: 0, previous: { exists: previous.exists } };
    if (previous.exists === true) {
        const bytes = Buffer.from(previous.contentBase64 || '', 'base64');
        if (!HASH.test(previous.sha256 || '') || digest(bytes) !== previous.sha256 || bytes.length !== previous.bytes) throw new Error('Backup anterior não pôde ser conferido; nenhuma gravação enviada.');
        const dir = await directory(config, id);
        await fs.writeFile(path.join(dir, 'previous.jar'), bytes, { mode: 0o600, flag: 'wx' });
        state.previous = { exists: true, sha256: previous.sha256, bytes: bytes.length, fileName: previous.fileName };
    } else if (previous.exists !== false) throw new Error('Resposta do backup sem confirmação de existência.');
    await persist(config, state);
    return state;
}

export async function markDeployment(config, state, phase, extra = {}) {
    Object.assign(state, extra, { phase }); await persist(config, state);
}

export async function finishDeployment(config, state) {
    try {
        await markDeployment(config, state, 'verifying_blob', { activation: null, entityRestart: null, blobHashVerified: false, error: null });
        const inspected = await invokeActivator(config, 'INSPECT', state);
        if (!inspected.exists || inspected.sha256 !== state.sha256) throw new Error('BLOB atual não corresponde ao SHA-256 deste deployment; ativação bloqueada.');
        await markDeployment(config, state, 'blob_verified', { blobHashVerified: true });
        let activation;
        if (config.clusterInvalidation === 'internal') {
            // Via SEM VPN: o nó atendente faz o fan-out interno (INVALIDATE_CLUSTER) aos demais nós.
            // Substitui o handshake ACTIVATE (que depende de registro por nó) pela invalidação
            // confirmada nó a nó por dentro do ERP. O upload passa a invalidar o cluster sozinho.
            state.attempts++;
            await markDeployment(config, state, 'activating');
            const r = await invokeActivator(config, 'INVALIDATE_CLUSTER', state);
            activation = { completed: r.completo === true, strategy: 'internal', perNode: r.perNode,
                confirmados: r.confirmados, total: r.total, errors: r.errors, sha256: r.sha256 };
            state.activation = activation;
            if (!activation.completed) throw new Error('Invalidação em cluster (interna) não confirmou todos os nós: ' + safeDmexeError(JSON.stringify(r.errors || [])));
        } else {
            for (let attempt = 0; attempt < config.activationAttempts; attempt++) {
                state.attempts++;
                await markDeployment(config, state, 'activating');
                activation = await invokeActivator(config, 'ACTIVATE', state);
                const keys = Object.keys(activation.acknowledgements || {});
                const verified = config.expectedNodes.every(n => activation.acknowledgements?.[n]?.verified === true && activation.acknowledgements[n].node === n
                    && activation.acknowledgements[n].sha256 === state.sha256
                    && Array.isArray(activation.acknowledgements[n].classes)
                    && state.classes.every(c => activation.acknowledgements[n].classes.includes(c)));
                const sameNodes = Array.isArray(activation.expectedNodes) && activation.expectedNodes.length === config.expectedNodes.length
                    && config.expectedNodes.every(n => activation.expectedNodes.includes(n));
                if (activation.completed === true && activation.sha256 === state.sha256 && activation.schedulerUpdated === true && verified && sameNodes && keys.length === config.expectedNodes.length) break;
                activation.completed = false;
                // Only missing node confirmations are retried automatically. Never retry upload/login.
                if (!activation.pendingNodes?.length || activation.errors?.length
                    || Object.values(activation.acknowledgements || {}).some(r => r.verified === false || r.error)) break;
            }
            state.activation = activation;
            if (!activation?.completed) throw new Error('Ativação sem confirmação de todos os nós.');
        }
        const reinicio = await restartModuleEntities(state.codModulo);
        await markDeployment(config, state, reinicio.concluido ? 'complete' : 'entities_pending', { entityRestart: reinicio });
        return summary(state);
    } catch (e) {
        await markDeployment(config, state, 'activation_pending', { error: safeDmexeError(e.message) });
        return summary(state);
    }
}

export function summary(state) {
    return { deploymentId: state.id, perfil: state.profile ?? null, codModulo: state.codModulo, codJar: state.codJar, classesEsperadas: state.classes,
        updatedAt: state.updatedAt, phase: state.phase, gravadoNoBanco: state.blobHashVerified || state.writeConfirmed ? true : null, checksumBlobConfirmado: state.blobHashVerified === true,
        ativacaoRuntimeConfirmada: state.activation?.completed === true, sucessoParcial: state.phase !== 'complete',
        naoRepetirGravacao: state.phase !== 'prepared', backupDisponivel: state.previous?.exists === true,
        sha256: state.sha256, activation: state.activation, reinicioEntidades: state.entityRestart,
        erro: state.error, orientacao: state.phase === 'complete' ? undefined : 'Não repita o upload. Use mge_modulo_ativar_jar com deploymentId para conferir o BLOB e retomar apenas a ativação.' };
}

export async function listDeployments(config, codModulo, limit = 20) {
    if (codModulo != null && (!Number.isSafeInteger(codModulo) || codModulo <= 0)) throw new Error('codModulo inválido.');
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error('limit deve estar entre 1 e 50.');
    let entries;
    try { entries = await fs.readdir(config.stateDir, { withFileTypes: true }); }
    catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    const records = [];
    for (const entry of entries) {
        if (!entry.isDirectory() || !ID.test(entry.name)) continue;
        try {
            const state = await deploymentState(config, entry.name);
            if (codModulo == null || state.codModulo === codModulo) records.push(summary(state));
        } catch { /* incomplete candidate or another environment: never expose it */ }
    }
    return records.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))).slice(0, limit);
}

export async function rollbackDeployment(config, state, classesEsperadas) {
    const classes = validateClasses(classesEsperadas);
    if (!state.previous?.exists) throw new Error('Este deployment não tinha JAR anterior. Remoção de JAR novo não é feita automaticamente.');
    const current = await invokeActivator(config, 'INSPECT', state);
    if (databaseType() === 'sqlserver' && !current.databaseLockDialects?.includes('sqlserver')) throw new Error('Rollback gerenciado SQL Server exige ativador 1.1.1 ou superior; nenhuma gravação enviada.');
    if (![state.sha256, state.previous.sha256, state.forwardSha256].includes(current.sha256)) throw new Error('Há outra versão no banco; rollback bloqueado para não sobrescrever implantação posterior.');
    const bytes = await fs.readFile(path.join(config.stateDir, state.id, 'previous.jar'));
    if (digest(bytes) !== state.previous.sha256) throw new Error('Backup com checksum divergente.');
    const expected = state.previous.sha256;
    if (current.sha256 !== expected) {
        await markDeployment(config, state, 'rollback_writing', { forwardSha256: state.forwardSha256 || state.sha256, sha256: expected, classes, blobHashVerified: false, writeConfirmed: false, activation: null, entityRestart: null });
        try { await executeDmexe(buildJarWrite(bytes, { fileName: state.previous.fileName, codModulo: state.codModulo, codJar: state.codJar })); await markDeployment(config, state, 'rollback_written', { writeConfirmed: true }); }
        catch (e) { await markDeployment(config, state, 'rollback_write_unknown', { error: safeDmexeError(e.message) }); return summary(state); }
    } else await markDeployment(config, state, 'rollback_written', { sha256: expected, classes });
    return finishDeployment(config, state);
}
