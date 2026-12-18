// Sem ERP: o upload gerenciado escolhe a via de invalidação pelo cadastro do ativador.
// Com clusterInvalidation='internal' ele chama INVALIDATE_CLUSTER (fan-out interno) e nunca o
// ACTIVATE; sem o campo, segue o ACTIVATE. Regressão: o portal mandava 'internal', mas o gateway
// descartava o campo ao montar o inline e o upload da Social caía sempre no ACTIVATE.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'activation-upload-strategy-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '',
    SANKHYA_TARGET: 'AGENT_ENV', SANKHYA_PROFILE: 'cli-1', SANKHYA_MGE_PASS: 'test-only',
    SANKHYA_ALLOW_WRITE: 'true', SANKHYA_BASE_URL: 'http://127.0.0.1:9',
    SANKHYA_LOG_PATH: path.join(dir, 'audit.log'), SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json') });

const SHA = 'a'.repeat(64);
const CLASSES = ['br.exemplo.Acao'];
const { default: axios } = await import('axios');
const original = axios.post;
try {
    const { finishDeployment } = await import('../core/module-activation.js');
    const { setCachedSession } = await import('../core/session.js');

    async function run(clusterInvalidation) {
        const ops = [];
        axios.post = async (url, payload) => {
            if (!String(url).includes('ActionButtonsSP.executeJava')) return { data: { status: '1', responseBody: { rows: [] } } };
            const params = Object.fromEntries(payload.requestBody.javaCall.params.param.map(p => [p.paramName, p.$]));
            ops.push(params.OPERACAO);
            const base = { protocol: 1, operation: params.OPERACAO, codModulo: 77, codJar: 1, cluster: true, node: 'A' };
            if (params.OPERACAO === 'INSPECT') return reply({ ...base, exists: true, sha256: SHA });
            if (params.OPERACAO === 'INVALIDATE_CLUSTER') {
                return reply({ ...base, sha256: SHA, completo: true, confirmados: 2, total: 2, perNode: { A: true, B: true }, errors: [] });
            }
            // ACTIVATE: confirmação completa dos dois nós
            const ack = n => ({ node: n, sha256: SHA, classes: CLASSES, verified: true });
            return reply({ ...base, completed: true, sha256: SHA, schedulerUpdated: true,
                expectedNodes: ['A', 'B'], acknowledgements: { A: ack('A'), B: ack('B') }, pendingNodes: [], errors: [] });
        };
        const config = { actionId: 1109, activatorModuleId: 264, masterEntity: 'DMEXE', cluster: true,
            expectedNodes: ['A', 'B'], activationAttempts: 2, stateDir: path.join(dir, 'states'),
            ...(clusterInvalidation ? { clusterInvalidation } : {}) };
        const state = { schema: 1, id: randomUUID(), codModulo: 77, codJar: 1, sha256: SHA, classes: CLASSES,
            phase: 'prepared', attempts: 0, previous: { exists: false } };
        setCachedSession({ jsessionid: 'test-only', obtainedAt: Date.now() });
        const out = await finishDeployment(config, state);
        return { ops, out };
    }
    function reply(obj) { return { data: { status: '1', statusMessage: 'DM_MCP_ACTIVATION_V1:' + JSON.stringify(obj) } }; }

    const internal = await run('internal');
    assert.deepEqual(internal.ops, ['INSPECT', 'INVALIDATE_CLUSTER'], 'internal: fan-out interno, sem ACTIVATE');
    assert.equal(internal.out.ativacaoRuntimeConfirmada, true);
    assert.equal(internal.out.activation.strategy, 'internal');

    const padrao = await run(undefined);
    assert.deepEqual(padrao.ops, ['INSPECT', 'ACTIVATE'], 'sem o campo: segue o ACTIVATE');
    assert.equal(padrao.out.ativacaoRuntimeConfirmada, true);
} finally {
    axios.post = original;
    rmSync(dir, { recursive: true, force: true });
}
console.log('OK: upload gerenciado escolhe INVALIDATE_CLUSTER com clusterInvalidation=internal e ACTIVATE sem ele.');
