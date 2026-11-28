import assert from 'node:assert/strict';
import {
    ajudaEnabled,
    isAjudaTool,
    ajudaToolDefs,
    callAjuda,
    __setClientFactory,
    __reset,
} from '../core/ajuda-proxy.js';

// O runner (scripts/run-tests.js) filtra SANKHYA_* do ambiente herdado, então o
// próprio teste define SANKHYA_AJUDA_* e limpa o estado entre cenários. Sem rede:
// o transporte/Client é mockado por __setClientFactory.

function clearEnv() {
    delete process.env.SANKHYA_AJUDA_ENABLE;
    delete process.env.SANKHYA_AJUDA_URL;
    delete process.env.SANKHYA_AJUDA_TOKEN;
    delete process.env.SANKHYA_AJUDA_TOKEN_FILE;
}

// ---------- 1. ajudaEnabled() ----------
clearEnv();
__reset();

// desligado por padrão (ENABLE ausente)
process.env.SANKHYA_AJUDA_TOKEN = 'tok-xyz';
assert.equal(ajudaEnabled(), false, 'sem ENABLE deveria ser false');

// ENABLE != 'true' também é false
process.env.SANKHYA_AJUDA_ENABLE = '1';
assert.equal(ajudaEnabled(), false, "ENABLE='1' não conta como ligado");
process.env.SANKHYA_AJUDA_ENABLE = 'TRUE';
assert.equal(ajudaEnabled(), false, "ENABLE='TRUE' (maiúsculo) não conta");

// ligado mas sem token => false (URL tem default, não basta)
process.env.SANKHYA_AJUDA_ENABLE = 'true';
delete process.env.SANKHYA_AJUDA_TOKEN;
assert.equal(ajudaEnabled(), false, 'sem token deveria ser false');

// ENABLE=true + token (+ URL default) => true
process.env.SANKHYA_AJUDA_TOKEN = 'tok-xyz';
assert.equal(ajudaEnabled(), true, 'enable+token+url deveria ser true');

// URL explícita também mantém true
process.env.SANKHYA_AJUDA_URL = 'https://ajuda.aponta.cloud/';
assert.equal(ajudaEnabled(), true, 'enable+token+url explícita deveria ser true');

// ---------- 2. isAjudaTool() ----------
assert.equal(isAjudaTool('sankhya_ajuda_search_knowledge_unified'), true);
assert.equal(isAjudaTool('sankhya_ajuda_x'), true);
assert.equal(isAjudaTool('mge_dbexplorer_query'), false);
assert.equal(isAjudaTool('sankhya_selecionar_cliente'), false, 'prefixo sankhya_ sem _ajuda_ não conta');
assert.equal(isAjudaTool(undefined), false);
assert.equal(isAjudaTool(''), false);

// ---------- 3. ajudaToolDefs() BEST-EFFORT ----------

// 3a. Desligado => [] sem tocar rede (sem factory instalada).
clearEnv();
__reset();
assert.deepEqual(await ajudaToolDefs(), [], 'desligado deveria retornar []');

// 3b. Ligado mas inacessível (factory lança) => [] sem propagar.
clearEnv();
__reset();
process.env.SANKHYA_AJUDA_ENABLE = 'true';
process.env.SANKHYA_AJUDA_TOKEN = 'tok-xyz';
let connectAttempts = 0;
__setClientFactory(async () => {
    connectAttempts += 1;
    throw new Error('ECONNREFUSED (simulado)');
});
const defsOnError = await ajudaToolDefs();
assert.deepEqual(defsOnError, [], 'inacessível deveria retornar [] (best-effort)');
assert.equal(connectAttempts, 1, 'deveria ter tentado conectar uma vez');

// 3c. Ligado e acessível (factory mock) => defs crus, cacheados (1 só listTools).
clearEnv();
__reset();
process.env.SANKHYA_AJUDA_ENABLE = 'true';
process.env.SANKHYA_AJUDA_TOKEN = 'tok-xyz';
let listCalls = 0;
const fakeTools = [
    { name: 'sankhya_ajuda_search_knowledge_unified', description: 'busca' },
    { name: 'sankhya_ajuda_get_article_details', description: 'detalhe' },
];
__setClientFactory(async () => ({
    listTools: async () => {
        listCalls += 1;
        return { tools: fakeTools };
    },
    callTool: async ({ name }) => ({ content: [{ type: 'text', text: `ok:${name}` }] }),
    close: () => {},
}));
const defs1 = await ajudaToolDefs();
assert.deepEqual(defs1, fakeTools, 'deveria retornar as defs crus do ajuda');
const defs2 = await ajudaToolDefs();
assert.deepEqual(defs2, fakeTools, 'segunda chamada vem do cache');
assert.equal(listCalls, 1, 'listTools deveria ser chamado uma única vez (cache)');

// ---------- 4. callAjuda() encaminha e pode lançar ----------

// 4a. Encaminha com shape MCP.
const res = await callAjuda('sankhya_ajuda_get_article_details', { article_id: 1 });
assert.deepEqual(res, { content: [{ type: 'text', text: 'ok:sankhya_ajuda_get_article_details' }] });

// 4b. Erro de transporte: tenta 1 reconexão; se persistir, propaga (não engole).
__reset();
let calls = 0;
__setClientFactory(async () => ({
    listTools: async () => ({ tools: [] }),
    callTool: async () => {
        calls += 1;
        throw new Error('transport boom');
    },
    close: () => {},
}));
await assert.rejects(() => callAjuda('sankhya_ajuda_x', {}), /transport boom/, 'erro persistente deveria propagar');
assert.equal(calls, 2, 'deveria tentar a chamada original + 1 reconexão');

// ---------- limpeza ----------
__reset();
clearEnv();

console.log(
    'OK: ajudaEnabled (enable/token/url), isAjudaTool, ajudaToolDefs best-effort (desligado/inacessível/cache), callAjuda (forward + reconexão).',
);
