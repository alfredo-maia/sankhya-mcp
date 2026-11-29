// Teste da captura automática (P4). Offline via seam. fireCapture é
// fire-and-forget, então esperamos um tick para o microtask rodar.
import assert from 'node:assert/strict';
import { fireCapture, captureEntities, isCapturable, __setPortalCaller, __reset } from '../core/memory-capture.js';
import { READ_TOOLS } from '../core/tool-policy.js';

const READ_TOOL = [...READ_TOOLS][0];       // uma tool de leitura real
const WRITE_TOOL = 'mge_zzz_escrita_fake';  // não está em READ_TOOLS
const okResult = { content: [{ type: 'text', text: 'ok' }] };
const errResult = { isError: true, content: [] };

let captured;
const tick = () => new Promise((r) => setImmediate(r));
const ctxOf = (feat, clientId = 'c1', identity = { kind: 'agent', token: 'smcp_x' }) => ({
    currentFeatures: () => feat,
    currentClientId: () => clientId,
    identity,
    uploadOwner: 'sess-uuid', // id estável da sessão MCP (base do session_id ai-memory)
});
const on = { memory: { enabled: true, capture: true } };

async function fire(ctx, name, args, result) {
    captured = null;
    __setPortalCaller((path, payload) => { captured = { path, payload }; return Promise.resolve({ ok: true }); });
    fireCapture(ctx, name, args, result);
    await tick();
}

async function run() {
    // captureEntities: whitelist + escalares curtos; descarta cliente/objeto/longo/não-whitelist
    const ent = captureEntities({ cliente: 'X', nomeInstancia: 'Produto', codModulo: 266, sql: 'SELECT *', payload: { a: 1 }, nomeTabela: 'x'.repeat(100) });
    assert.deepEqual(ent, { nomeInstancia: 'Produto', codModulo: 266 });
    assert.equal(ent.sql, undefined);
    assert.equal(ent.cliente, undefined);
    assert.equal(ent.nomeTabela, undefined); // longo demais

    // whitelist ampliada: captura `chave` (estrutural) e NEGA `valor` (dado gravado)
    const ent2 = captureEntities({ chave: 'PRECALLSERV', valor: 'segredo-123', nuNota: 456, senha: 'x' });
    assert.deepEqual(ent2, { chave: 'PRECALLSERV', nuNota: 456 });
    assert.equal(ent2.valor, undefined, 'valor é dado, não deve ser capturado');
    assert.equal(ent2.senha, undefined, 'senha nunca capturada');

    // isCapturable: só write + sucesso
    assert.equal(isCapturable(WRITE_TOOL, okResult), true);
    assert.equal(isCapturable(READ_TOOL, okResult), false);
    assert.equal(isCapturable(WRITE_TOOL, errResult), false);

    // 1. feature off => não chama
    await fire(ctxOf({ memory: { enabled: false, capture: true } }), WRITE_TOOL, {}, okResult);
    assert.equal(captured, null);
    // 2. capture off => não chama
    await fire(ctxOf({ memory: { enabled: true, capture: false } }), WRITE_TOOL, {}, okResult);
    assert.equal(captured, null);
    // 3. tool de leitura => não chama
    await fire(ctxOf(on), READ_TOOL, {}, okResult);
    assert.equal(captured, null);
    // 4. erro => não chama
    await fire(ctxOf(on), WRITE_TOOL, {}, errResult);
    assert.equal(captured, null);
    // 5. sem clientId => não chama
    await fire(ctxOf(on, null), WRITE_TOOL, {}, okResult);
    assert.equal(captured, null);

    // 6. write + sucesso + on => emite OBSERVAÇÃO (/observe) com payload certo
    await fire(ctxOf(on), WRITE_TOOL, { nomeInstancia: 'Produto', senha: 'x', cliente: 'c1' }, okResult);
    assert.ok(captured, 'deveria capturar');
    assert.equal(captured.path, '/internal/memory/observe');
    assert.equal(captured.payload.event, 'post-tool-use');
    assert.equal(captured.payload.sessionId, 'sess-uuid:c1', 'session_id = uploadOwner:clientId');
    assert.equal(captured.payload.tool, WRITE_TOOL);
    assert.equal(captured.payload.clientId, 'c1');
    assert.equal(captured.payload.agentToken, 'smcp_x');
    assert.deepEqual(captured.payload.entities, { nomeInstancia: 'Produto' });
    assert.equal(captured.payload.entities.senha, undefined);

    // 7. oauth => oauthToken
    await fire(ctxOf(on, 'c1', { kind: 'oauth', token: 'smcpoauth_y' }), WRITE_TOOL, {}, okResult);
    assert.equal(captured.payload.oauthToken, 'smcpoauth_y');
    assert.equal(captured.payload.agentToken, undefined);

    // 8. caller lança => não propaga (best-effort)
    __setPortalCaller(() => { throw new Error('caiu'); });
    assert.doesNotThrow(() => fireCapture(ctxOf(on), WRITE_TOOL, {}, okResult));
    await tick();

    __reset();
    console.log('OK: memory-capture (8 casos + entities/isCapturable)');
}

run().catch((e) => { console.error('FALHOU:', e.message); process.exit(1); });
