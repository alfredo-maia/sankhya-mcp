// Solução definitiva: invalidação de cache de módulo NÓ A NÓ, por chamada direta
// ao IP de cada nó do cluster. Cada chamada executa a operação INVALIDATE do ativador
// de forma puramente LOCAL no nó atendido (confere SHA, invalida, recarrega do BLOB e
// verifica a classe) — sem depender do broadcast best-effort (Hazelcast ITopic) nem de
// processador registrado por nó. A confirmação vem de cada nó, de forma determinística.
import axios from 'axios';
import { SANKHYA_USER, SANKHYA_PASS, HTTP_TIMEOUT_MS } from './config.js';
import { parseActivatorResponse, validateClasses } from './module-activation.js';
import { nodeTargets } from './activation-config.js';
import { relayDefaultResource } from './relay.js';
import { assertClientVpnActive } from './vpn-guard.js';

async function loginNode(url) {
    await assertClientVpnActive();
    if (!SANKHYA_USER || !SANKHYA_PASS) throw new Error('Credenciais do ERP ausentes para login por nó.');
    const r = await axios.post(`${url}/mge/service.sbr?outputType=json&serviceName=MobileLoginSP.login`,
        { serviceName: 'MobileLoginSP.login', requestBody: { NOMUSU: { $: SANKHYA_USER }, INTERNO: { $: SANKHYA_PASS } } },
        { headers: { 'Content-Type': 'application/json;charset=UTF-8', Accept: 'application/json' }, timeout: HTTP_TIMEOUT_MS });
    const session = r.data?.responseBody?.jsessionid?.$;
    if (!session) throw new Error(`login recusado pelo nó (status ${String(r.data?.status)})`);
    return session;
}

async function logoutNode(url, session) {
    try {
        await axios.post(`${url}/mge/service.sbr?outputType=json&serviceName=MobileLoginSP.logout&mgeSession=${encodeURIComponent(session)}`,
            { serviceName: 'MobileLoginSP.logout', requestBody: {} },
            { headers: { Cookie: `JSESSIONID=${session}`, 'Content-Type': 'application/json;charset=UTF-8' }, timeout: HTTP_TIMEOUT_MS });
    } catch { /* logout é melhor-esforço; a sessão expira sozinha */ }
}

async function invalidateOnNode(url, config, args) {
    const session = await loginNode(url);
    try {
        const resourceId = config.resourceId || relayDefaultResource(config.masterEntity);
        const resParam = resourceId ? `&resourceID=${encodeURIComponent(resourceId)}` : '';
        const r = await axios.post(
            `${url}/mge/service.sbr?serviceName=ActionButtonsSP.executeJava&outputType=json&mgeSession=${encodeURIComponent(session)}${resParam}`,
            { serviceName: 'ActionButtonsSP.executeJava', requestBody: { javaCall: {
                actionID: String(config.actionId), masterEntityName: config.masterEntity, rows: { row: [] },
                params: { param: [
                    { paramName: 'OPERACAO', type: 'S', $: 'INVALIDATE' },
                    { paramName: 'CODMODULO', type: 'S', $: String(args.codModulo) },
                    { paramName: 'CODJAR', type: 'S', $: String(args.codJar) },
                    { paramName: 'SHA256', type: 'S', $: args.sha256 },
                    { paramName: 'CLASSES', type: 'S', $: args.classes.join(',') },
                    { paramName: 'BROADCAST', type: 'S', $: 'false' },
                ] } } } },
            { headers: { Cookie: `JSESSIONID=${session}`, 'Content-Type': 'application/json;charset=UTF-8', Accept: 'application/json' }, timeout: HTTP_TIMEOUT_MS });
        const out = parseActivatorResponse(r.data, 'INVALIDATE');
        return { ok: out.localVerified === true && out.sha256 === args.sha256, out };
    } finally { await logoutNode(url, session); }
}

export async function invalidateCluster(config, args) {
    if (!Number.isSafeInteger(args.codModulo) || args.codModulo <= 0 || !Number.isSafeInteger(args.codJar) || args.codJar <= 0) {
        throw new Error('codModulo e codJar devem ser inteiros positivos.');
    }
    const classes = validateClasses(args.classesEsperadas);
    const sha256 = String(args.sha256Esperado || '').toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error('sha256Esperado inválido.');
    const targets = nodeTargets(config);
    if (!targets.length) throw new Error('Sem nós para invalidar: configure expectedNodes (ou nodeUrls).');
    const porNo = [];
    for (const t of targets) {
        try {
            const r = await invalidateOnNode(t.url, config, { codModulo: args.codModulo, codJar: args.codJar, sha256, classes });
            porNo.push({ no: t.node, verificado: r.ok, noAtendente: r.out.localNode?.node ?? null,
                sha256: r.out.sha256 ?? null, ...(r.ok ? {} : { detalhe: 'nó respondeu mas não confirmou a classe/SHA' }) });
        } catch (e) {
            porNo.push({ no: t.node, verificado: false, erro: e.message });
        }
    }
    const confirmados = porNo.filter(p => p.verificado).length;
    const completo = confirmados === targets.length;
    return {
        estrategia: 'no-a-no-direto', codModulo: args.codModulo, codJar: args.codJar, sha256,
        total: targets.length, confirmados, completo, sucessoParcial: !completo,
        porNo,
        orientacao: completo
            ? 'Todos os nós invalidaram e recarregaram a classe nova (verificado localmente em cada um). Sem dependência de broadcast.'
            : 'Nem todos os nós confirmaram. Confira porNo (erro/detalhe) e repita: a operação é idempotente. Nós ausentes mantêm a classe antiga até invalidar.',
    };
}
