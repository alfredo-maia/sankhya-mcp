// Teste do briefing automático de memória (P3 time + P6c atividade). Offline/
// determinístico via o seam __setPortalCaller. O briefing faz DUAS chamadas:
// /internal/memory/list (notas do time) e /internal/memory/activity (atividade
// recente). O seam roteia por path e registra os payloads de cada uma.
import assert from 'node:assert/strict';
import { memoryBriefingBlock, __setPortalCaller, __reset } from '../core/memory-briefing.js';

const fakeRes = (ok, body) => ({ ok, async json() { return body; } });
const ctxOf = (feat, identity = { kind: 'agent', token: 'smcp_x' }) => ({
    currentFeatures: () => feat,
    identity,
});

// Seam ciente de path: define a resposta de /list e /activity separadamente e
// registra os payloads em `calls[path]`.
let calls;
const LIST = '/internal/memory/list';
const ACT = '/internal/memory/activity';
function setCaller({ list, listOk = true, activity, activityOk = true } = {}) {
    calls = {};
    __setPortalCaller((path, payload) => {
        calls[path] = payload;
        if (path === LIST) return Promise.resolve(fakeRes(listOk, list));
        if (path === ACT) return Promise.resolve(fakeRes(activityOk, activity));
        return Promise.resolve(fakeRes(false, {}));
    });
}
const on = { memory: { enabled: true, briefing: true } };

async function run() {
    // 1. feature de memória desligada => '' (nem chama o portal)
    setCaller({ list: { items: [{ text: 'x' }] }, activity: { items: ['y'] } });
    calls = {};
    assert.equal(await memoryBriefingBlock(ctxOf({ memory: { enabled: false, briefing: true } }), 'c1'), '');
    assert.deepEqual(calls, {}, 'não chama o portal com memória off');

    // 2. briefing desligado => ''
    assert.equal(await memoryBriefingBlock(ctxOf({ memory: { enabled: true, briefing: false } }), 'c1'), '');

    // 3. sem clientId => '' (e nem chama o portal)
    calls = {};
    assert.equal(await memoryBriefingBlock(ctxOf(on), null), '');
    assert.deepEqual(calls, {}, 'não deve chamar o portal sem clientId');

    // 4. time + atividade presentes => os DOIS blocos, escopos/paths certos
    setCaller({
        list: { items: [{ id: 'notes/a.md', text: 'Comprar sempre na TOP 100' }, { id: 'notes/b.md', text: 'Fechamento dia 25' }] },
        activity: { items: ['atividade ERP: mge_pref_salvar · chave=PRECALLSERV', 'atividade ERP: mge_nota_incluir · nuNota=456'] },
    });
    const block = await memoryBriefingBlock(ctxOf(on), 'c1');
    assert.match(block, /MEMÓRIA DA EMPRESA/);
    assert.match(block, /Comprar sempre na TOP 100/);
    assert.match(block, /ATIVIDADE RECENTE DA EMPRESA/);
    assert.match(block, /chave=PRECALLSERV/);
    assert.match(block, /nuNota=456/);
    assert.equal(calls[LIST].scope, 'team');
    assert.equal(calls[LIST].clientId, 'c1');
    assert.equal(calls[LIST].agentToken, 'smcp_x');
    assert.equal(calls[ACT].clientId, 'c1');
    assert.equal(calls[ACT].limit, 3, 'atividade capada a 3');
    // ordem: MEMÓRIA antes de ATIVIDADE
    assert.ok(block.indexOf('MEMÓRIA DA EMPRESA') < block.indexOf('ATIVIDADE RECENTE'), 'time antes de atividade');

    // 5. só time (atividade vazia) => só o bloco de time
    setCaller({ list: { items: [{ text: 'Nota de time' }] }, activity: { items: [] } });
    const b5 = await memoryBriefingBlock(ctxOf(on), 'c1');
    assert.match(b5, /MEMÓRIA DA EMPRESA/);
    assert.doesNotMatch(b5, /ATIVIDADE RECENTE/);

    // 6. só atividade (time vazio) => só o bloco de atividade
    setCaller({ list: { items: [] }, activity: { items: ['atividade ERP: mge_pref_salvar · chave=X'] } });
    const b6 = await memoryBriefingBlock(ctxOf(on), 'c1');
    assert.doesNotMatch(b6, /MEMÓRIA DA EMPRESA/);
    assert.match(b6, /ATIVIDADE RECENTE DA EMPRESA/);
    assert.match(b6, /chave=X/);

    // 7. ambos vazios => ''
    setCaller({ list: { items: [] }, activity: { items: [] } });
    assert.equal(await memoryBriefingBlock(ctxOf(on), 'c1'), '');

    // 8. /activity não-ok não derruba o bloco de time (isolamento)
    setCaller({ list: { items: [{ text: 'Nota resiliente' }] }, activity: {}, activityOk: false });
    const b8 = await memoryBriefingBlock(ctxOf(on), 'c1');
    assert.match(b8, /Nota resiliente/);
    assert.doesNotMatch(b8, /ATIVIDADE RECENTE/);

    // 9. /list não-ok mas /activity ok => só atividade (isolamento inverso)
    setCaller({ list: {}, listOk: false, activity: { items: ['atividade ERP: mge_x'] } });
    const b9 = await memoryBriefingBlock(ctxOf(on), 'c1');
    assert.doesNotMatch(b9, /MEMÓRIA DA EMPRESA/);
    assert.match(b9, /ATIVIDADE RECENTE/);

    // 10. caller lança => '' (best-effort, nunca propaga)
    __setPortalCaller(() => { throw new Error('transporte caiu'); });
    assert.equal(await memoryBriefingBlock(ctxOf(on), 'c1'), '');

    // 11. identidade oauth => manda oauthToken (e não agentToken) nas duas chamadas
    setCaller({ list: { items: [{ text: 'nota' }] }, activity: { items: ['ativ'] } });
    await memoryBriefingBlock(ctxOf(on, { kind: 'oauth', token: 'smcpoauth_y' }), 'c1');
    assert.equal(calls[LIST].oauthToken, 'smcpoauth_y');
    assert.equal(calls[LIST].agentToken, undefined);
    assert.equal(calls[ACT].oauthToken, 'smcpoauth_y');

    __reset();
    console.log('OK: memory-briefing (11 casos — P3 time + P6c atividade)');
}

run().catch((e) => { console.error('FALHOU:', e.message); process.exit(1); });
