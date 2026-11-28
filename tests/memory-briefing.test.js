// Teste do briefing automático de memória (P3). Offline/determinístico via o
// seam __setPortalCaller. Mesmo estilo de tests/memory-tools.test.js.
import assert from 'node:assert/strict';
import { memoryBriefingBlock, __setPortalCaller, __reset } from '../core/memory-briefing.js';

const fakeRes = (ok, body) => ({ ok, async json() { return body; } });
const ctxOf = (feat, identity = { kind: 'agent', token: 'smcp_x' }) => ({
    currentFeatures: () => feat,
    identity,
});

let captured;
const callerReturning = (ok, body) => (path, payload) => { captured = { path, payload }; return Promise.resolve(fakeRes(ok, body)); };

async function run() {
    // 1. feature de memória desligada => ''
    __setPortalCaller(callerReturning(true, { items: [{ text: 'x' }] }));
    assert.equal(await memoryBriefingBlock(ctxOf({ memory: { enabled: false, briefing: true } }), 'c1'), '');

    // 2. briefing desligado => ''
    assert.equal(await memoryBriefingBlock(ctxOf({ memory: { enabled: true, briefing: false } }), 'c1'), '');

    // 3. sem clientId => '' (e nem chama o portal)
    captured = null;
    assert.equal(await memoryBriefingBlock(ctxOf({ memory: { enabled: true, briefing: true } }), null), '');
    assert.equal(captured, null, 'não deve chamar o portal sem clientId');

    // 4. habilitado + itens => bloco formatado com os textos, escopo time
    __setPortalCaller(callerReturning(true, { items: [{ id: 'notes/a.md', text: 'Comprar sempre na TOP 100' }, { id: 'notes/b.md', text: 'Fechamento dia 25' }] }));
    const block = await memoryBriefingBlock(ctxOf({ memory: { enabled: true, briefing: true } }), 'c1');
    assert.match(block, /MEMÓRIA DA EMPRESA/);
    assert.match(block, /Comprar sempre na TOP 100/);
    assert.match(block, /Fechamento dia 25/);
    assert.equal(captured.path, '/internal/memory/list');
    assert.equal(captured.payload.scope, 'team');
    assert.equal(captured.payload.clientId, 'c1');
    assert.equal(captured.payload.agentToken, 'smcp_x');

    // 5. lista vazia => ''
    __setPortalCaller(callerReturning(true, { items: [] }));
    assert.equal(await memoryBriefingBlock(ctxOf({ memory: { enabled: true, briefing: true } }), 'c1'), '');

    // 6. resposta não-ok => '' (não lança)
    __setPortalCaller(callerReturning(false, { error: 'nope' }));
    assert.equal(await memoryBriefingBlock(ctxOf({ memory: { enabled: true, briefing: true } }), 'c1'), '');

    // 7. caller lança => '' (best-effort, nunca propaga)
    __setPortalCaller(() => { throw new Error('transporte caiu'); });
    assert.equal(await memoryBriefingBlock(ctxOf({ memory: { enabled: true, briefing: true } }), 'c1'), '');

    // 8. identidade oauth => manda oauthToken (e não agentToken)
    __setPortalCaller(callerReturning(true, { items: [{ text: 'nota' }] }));
    await memoryBriefingBlock(ctxOf({ memory: { enabled: true, briefing: true } }, { kind: 'oauth', token: 'smcpoauth_y' }), 'c1');
    assert.equal(captured.payload.oauthToken, 'smcpoauth_y');
    assert.equal(captured.payload.agentToken, undefined);

    __reset();
    console.log('OK: memory-briefing (8 casos)');
}

run().catch((e) => { console.error('FALHOU:', e.message); process.exit(1); });
