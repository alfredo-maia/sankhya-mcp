import assert from 'node:assert/strict';
import {
    isMemoryTool,
    memoryToolDefs,
    handleMemoryCall,
    __setPortalCaller,
    __reset,
} from '../core/memory-tools.js';

// Sem rede: o caller do portal (callPortalInternal) é mockado por
// __setPortalCaller. O mock devolve um objeto no shape do Response cru
// ({ ok, status, text() }), igual ao que callPortalInternal entrega. Cada
// cenário captura a última chamada (path + body) para checar o mapeamento.

let last = null;
function mockPortal(responder) {
    __setPortalCaller(async (path, body) => {
        last = { path, body };
        return responder(path, body);
    });
}
// Fabrica um Response cru fake. `payload` string => corpo cru; objeto => JSON.
function fakeRes(ok, status, payload) {
    const raw = typeof payload === 'string' ? payload : JSON.stringify(payload ?? {});
    return { ok, status, text: async () => raw };
}

// ---------- 1. isMemoryTool() ----------
for (const n of [
    'sankhya_memoria_lembrar',
    'sankhya_memoria_recuperar',
    'sankhya_memoria_listar',
    'sankhya_memoria_esquecer',
]) {
    assert.equal(isMemoryTool(n), true, `${n} deveria ser tool de memória`);
}
assert.equal(isMemoryTool('mge_dbexplorer_query'), false);
assert.equal(isMemoryTool('sankhya_selecionar_cliente'), false);
assert.equal(isMemoryTool('sankhya_ajuda_x'), false, 'ajuda não é memória');
assert.equal(isMemoryTool('sankhya_memoria_outra'), false, 'nome fora das 4 não conta');
assert.equal(isMemoryTool(undefined), false);
assert.equal(isMemoryTool(''), false);

// ---------- 2. memoryToolDefs() ----------
const defs = memoryToolDefs();
assert.equal(defs.length, 4, 'deveria ter 4 defs');
const byName = Object.fromEntries(defs.map(d => [d.name, d]));
assert.deepEqual(
    Object.keys(byName).sort(),
    ['sankhya_memoria_esquecer', 'sankhya_memoria_lembrar', 'sankhya_memoria_listar', 'sankhya_memoria_recuperar'],
    'nomes das defs',
);
for (const d of defs) {
    assert.equal(typeof d.description, 'string');
    assert.ok(d.description.length > 0, `${d.name} deveria ter description pt-BR`);
    assert.equal(d.inputSchema.type, 'object', `${d.name} inputSchema.type`);
    assert.equal(typeof d.inputSchema.properties, 'object', `${d.name} inputSchema.properties`);
    assert.ok(Array.isArray(d.inputSchema.required), `${d.name} required deveria ser array`);
}
// required corretos
assert.deepEqual(byName.sankhya_memoria_lembrar.inputSchema.required, ['texto']);
assert.deepEqual(byName.sankhya_memoria_recuperar.inputSchema.required, ['consulta']);
assert.deepEqual(byName.sankhya_memoria_esquecer.inputSchema.required, ['id']);
assert.deepEqual(byName.sankhya_memoria_listar.inputSchema.required, []);
// tipos dos campos
assert.equal(byName.sankhya_memoria_lembrar.inputSchema.properties.texto.type, 'string');
assert.equal(byName.sankhya_memoria_lembrar.inputSchema.properties.equipe.type, 'boolean');
assert.equal(byName.sankhya_memoria_recuperar.inputSchema.properties.limite.type, 'integer');

// ---------- 3. handleMemoryCall — mapeamento agente ----------
const agent = { kind: 'agent', token: 'smcp_tokA', clientId: 'cli-1' };

// 3a. lembrar (pessoal) → agentToken + clientId + scope personal + path remember
mockPortal(() => fakeRes(true, 200, { ok: true, id: 'm1' }));
let r = await handleMemoryCall('sankhya_memoria_lembrar', { texto: 'gosto de TDD' }, agent);
assert.equal(last.path, '/internal/memory/remember');
assert.deepEqual(last.body, { agentToken: 'smcp_tokA', clientId: 'cli-1', scope: 'personal', text: 'gosto de TDD' });
assert.notEqual(r.isError, true);
assert.match(r.content[0].text, /Memória salva\./);
assert.match(r.content[0].text, /m1/, 'id deveria aparecer quando vem na resposta');

// lembrar sem id na resposta → só "Memória salva."
mockPortal(() => fakeRes(true, 200, { ok: true }));
r = await handleMemoryCall('sankhya_memoria_lembrar', { texto: 'x' }, agent);
assert.equal(r.content[0].text, 'Memória salva.');

// 3b. recuperar → path recall + query/limit
mockPortal(() => fakeRes(true, 200, {
    results: [
        { id: 'a1', scope: 'personal', text: 'prefere Oracle' },
        { id: 'b2', scope: 'team', text: 'deploy às sextas' },
    ],
}));
r = await handleMemoryCall('sankhya_memoria_recuperar', { consulta: 'banco', limite: 5 }, agent);
assert.equal(last.path, '/internal/memory/recall');
assert.deepEqual(last.body, { agentToken: 'smcp_tokA', clientId: 'cli-1', query: 'banco', limit: 5 });
assert.match(r.content[0].text, /1\. \[pessoal\] prefere Oracle/);
assert.match(r.content[0].text, /2\. \[time\] deploy às sextas/);
assert.match(r.content[0].text, /b2/, 'id do item deveria aparecer');

// recuperar vazio → mensagem amigável
mockPortal(() => fakeRes(true, 200, { results: [] }));
r = await handleMemoryCall('sankhya_memoria_recuperar', { consulta: 'nada' }, agent);
assert.notEqual(r.isError, true);
assert.match(r.content[0].text, /Nenhuma memória encontrada/);

// 3c. listar (pessoal) → path list + scope personal
mockPortal(() => fakeRes(true, 200, { items: [{ id: 'p1', text: 'nota pessoal' }] }));
r = await handleMemoryCall('sankhya_memoria_listar', {}, agent);
assert.equal(last.path, '/internal/memory/list');
assert.deepEqual(last.body, { agentToken: 'smcp_tokA', clientId: 'cli-1', scope: 'personal', limit: undefined });
assert.match(r.content[0].text, /Memórias pessoais/);
assert.match(r.content[0].text, /1\. \[pessoal\] nota pessoal/);

// 3d. esquecer (pessoal) → path forget + id, SEM scope; só confirma se deleted
mockPortal(() => fakeRes(true, 200, { deleted: true, scope: 'personal' }));
r = await handleMemoryCall('sankhya_memoria_esquecer', { id: 'z9' }, agent);
assert.equal(last.path, '/internal/memory/forget');
assert.deepEqual(last.body, { agentToken: 'smcp_tokA', clientId: 'cli-1', id: 'z9' });
assert.equal(r.content[0].text, 'Memória removida (pessoal).');

// 3d-bis. esquecer equipe:true → manda scope 'team'; confirma "do time"
mockPortal(() => fakeRes(true, 200, { deleted: true, scope: 'team' }));
r = await handleMemoryCall('sankhya_memoria_esquecer', { id: 'z9', equipe: true }, agent);
assert.equal(last.body.scope, 'team', 'equipe=true no esquecer deveria mandar scope team');
assert.equal(r.content[0].text, 'Memória removida (do time).');

// 3d-ter. nada removido → NÃO diz "removida" (sem sucesso falso)
mockPortal(() => fakeRes(true, 200, { deleted: false, scope: 'personal' }));
r = await handleMemoryCall('sankhya_memoria_esquecer', { id: 'inexistente' }, agent);
assert.match(r.content[0].text, /Não encontrei essa memória/);

// ---------- 4. equipe:true → scope 'team' ----------
mockPortal(() => fakeRes(true, 200, { ok: true, id: 'm2' }));
await handleMemoryCall('sankhya_memoria_lembrar', { texto: 'regra do time', equipe: true }, agent);
assert.equal(last.body.scope, 'team', 'equipe=true no lembrar deveria mandar scope team');

mockPortal(() => fakeRes(true, 200, { items: [] }));
r = await handleMemoryCall('sankhya_memoria_listar', { equipe: true, limite: 3 }, agent);
assert.equal(last.body.scope, 'team', 'equipe=true no listar deveria mandar scope team');
assert.equal(last.body.limit, 3);
assert.match(r.content[0].text, /Nenhuma memória do time/);

// ---------- 5. kind='oauth' → oauthToken ----------
const oauth = { kind: 'oauth', token: 'smcpoauth_tokB', clientId: 'cli-9' };
mockPortal(() => fakeRes(true, 200, { ok: true }));
await handleMemoryCall('sankhya_memoria_lembrar', { texto: 'via oauth' }, oauth);
assert.deepEqual(last.body, { oauthToken: 'smcpoauth_tokB', clientId: 'cli-9', scope: 'personal', text: 'via oauth' });
assert.equal(last.body.agentToken, undefined, 'oauth não deveria mandar agentToken');

// ---------- 6. portal não-ok com {message} → textResult isError ----------
mockPortal(() => fakeRes(false, 403, { message: 'memória não configurada' }));
r = await handleMemoryCall('sankhya_memoria_recuperar', { consulta: 'x' }, agent);
assert.equal(r.isError, true, 'erro limpo do portal deveria ser isError');
assert.equal(r.content[0].text, 'memória não configurada', 'deveria repassar a mensagem do portal');

// non-ok com {error} também é repassado
mockPortal(() => fakeRes(false, 400, { error: 'id inválido' }));
r = await handleMemoryCall('sankhya_memoria_esquecer', { id: 'bad' }, agent);
assert.equal(r.isError, true);
assert.equal(r.content[0].text, 'id inválido');

// non-ok sem corpo → mensagem com o status, ainda isError (não lança)
mockPortal(() => fakeRes(false, 500, ''));
r = await handleMemoryCall('sankhya_memoria_listar', {}, agent);
assert.equal(r.isError, true);
assert.match(r.content[0].text, /HTTP 500/);

// ---------- 7. falha de transporte → propaga (http-server tem try/catch) ----------
__setPortalCaller(async () => { throw new Error('ECONNREFUSED (simulado)'); });
await assert.rejects(
    () => handleMemoryCall('sankhya_memoria_lembrar', { texto: 'x' }, agent),
    /ECONNREFUSED/,
    'erro de transporte deveria propagar',
);

// ---------- limpeza ----------
__reset();

console.log(
    'OK: isMemoryTool (4 true / outras false), memoryToolDefs (4 defs + required), handleMemoryCall (agente/oauth, scope personal/team, paths remember/recall/list/forget, não-ok→isError, sucesso formatado, transporte propaga).',
);
