import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { sqlProblem, checkCall, READ_TOOLS, CONFIRM_REQUIRED } from '../core/tool-policy.js';
import { resolveAgentProfile, isProduction, agentProfiles, prodWriteAgents, hasHomologation } from '../agent-profiles.js';

// ---------- 1. Regras de SQL ----------
const ok = [
    "SELECT TRIGGER_NAME, STATUS FROM ALL_TRIGGERS WHERE TRIGGER_NAME = 'TRG_X'",
    "select 1 from dual;",
    "WITH t AS (SELECT CODPARC FROM TGFPAR WHERE ROWNUM <= 5) SELECT * FROM t",
    "SELECT REPLACE(NOMEPARC, 'A', 'B') FROM TGFPAR WHERE CODPARC = 1",
    "SELECT OBSERVACAO FROM TGFCAB WHERE OBSERVACAO LIKE '%DELETE%' AND ROWNUM <= 1",
    "SELECT COMMENTS FROM ALL_TAB_COMMENTS WHERE TABLE_NAME = 'TGFCAB'",
    "SELECT UPDATED_AT FROM AD_LOG WHERE ROWNUM <= 1"
];
for (const s of ok) assert.equal(sqlProblem(s), null, `deveria aceitar: ${s}`);

const bad = [
    "",
    "SELECT * FROM TGFPAR; UPDATE TGFPAR SET AD_REVISADO = 'S' WHERE CODPARC = 1",
    "UPDATE TGFPAR SET AD_REVISADO = 'S'",
    "DELETE FROM TGFCAB",
    "SELECT * FROM TGFCAB FOR UPDATE",
    "SELECT * FROM TGFCAB WHERE 1=1 /* x */ ; DROP TABLE TGFCAB",
    "WITH FUNCTION f RETURN NUMBER IS BEGIN RETURN 1; END; SELECT f FROM dual",
    "BEGIN STP_RECALC; END;",
    "SELECT CODPARC INTO :x FROM TGFPAR",
    "MERGE INTO TGFPAR USING dual ON (1=1) WHEN MATCHED THEN UPDATE SET X=1",
    "-- comentário\nTRUNCATE TABLE AD_LOG"
];
for (const s of bad) assert.notEqual(sqlProblem(s), null, `deveria recusar: ${s}`);

// ---------- 2. checkCall ----------
assert.equal(checkCall('mge_dd_listar_eventos', {}, false), null);
assert.equal(checkCall('mge_dd_remover_evento', { nuEvento: 1, confirm: true }, false).isError, true);
assert.equal(checkCall('mge_faturar_nota', { nunota: 1 }, false).isError, true);
const dry = checkCall('mge_faturar_nota', { nunota: 1 }, true);
assert.equal(dry.isError, undefined);
assert.match(dry.content[0].text, /"dryRun": true/);
assert.equal(checkCall('mge_faturar_nota', { nunota: 1, confirm: true }, true), null);
for (const t of CONFIRM_REQUIRED) assert.ok(!READ_TOOLS.has(t), `${t} não pode ser de leitura`);
assert.equal(checkCall('mge_dbexplorer_query', { sql: 'UPDATE X SET Y=1' }, true).isError, true);

// ---------- 3. Produção sempre somente leitura ----------
function fakeReq(profileName, allowWrite, agentId = '00000000-0000-0000-0000-000000000000') {
    const p = agentProfiles[profileName];
    const h = {
        'X-Sankhya-Url': p.url, 'X-Sankhya-User': p.user,
        'X-Sankhya-Agent': agentId,
        'X-Sankhya-Password': Buffer.from('test-only').toString('base64'),
        'X-Sankhya-Allow-Write': allowWrite
    };
    return { query: { profile: profileName }, header: (k) => h[k] };
}
const prodNames = Object.keys(agentProfiles).filter(n => isProduction(agentProfiles[n]));
const homNames = Object.keys(agentProfiles).filter(n => !isProduction(agentProfiles[n]));
assert.equal(prodNames.length, 6, 'esperados 6 perfis de produção');
assert.equal(homNames.length, 4, 'esperados 4 perfis de homologação');
for (const n of prodNames) assert.equal(resolveAgentProfile(fakeReq(n, 'true')).env.SANKHYA_ALLOW_WRITE, 'false', n);
for (const n of homNames) {
    assert.equal(resolveAgentProfile(fakeReq(n, 'true')).env.SANKHYA_ALLOW_WRITE, 'true', n);
    assert.equal(resolveAgentProfile(fakeReq(n, 'false')).env.SANKHYA_ALLOW_WRITE, 'false', n);
}
// Produção: só agente de prod-write-agents.json grava, e só quando pede.
const LIDER_TURBO = '605a370b-ac7f-41a5-90e2-cdecf8fc1d61';
const QA_TURBO = '934765bd-eacc-4560-b4cf-ed97b62aed9e';
const LIDER_RAPIDO = '1827e82f-54db-4ffc-8d10-e340fc0739aa';
const QA_RAPIDO = 'ddf2ef2c-b0c1-49d5-aea5-1f993223d0ed';
const EXECUTOR_RAPIDO = 'cbe78f81-8f15-4a8c-ac7e-52eb4e14342d';
assert.deepEqual([...prodWriteAgents], [[LIDER_TURBO, 'todos'], [QA_TURBO, 'sem_homologacao'], [LIDER_RAPIDO, 'todos'], [QA_RAPIDO, 'sem_homologacao']], 'lista de escrita em produção mudou: revise o teste');
const semHomolog = prodNames.filter(n => !hasHomologation(n));
assert.deepEqual(semHomolog, ['sankhya-mota-producao', 'sankhya-perfumista-producao'], 'só MOTA e PERFUMISTA não têm homologação cadastrada');
for (const n of prodNames) {
    assert.equal(resolveAgentProfile(fakeReq(n, 'true', LIDER_TURBO)).env.SANKHYA_ALLOW_WRITE, 'true', n);
    assert.equal(resolveAgentProfile(fakeReq(n, 'true', LIDER_TURBO.toUpperCase())).env.SANKHYA_ALLOW_WRITE, 'true', n);
    assert.equal(resolveAgentProfile(fakeReq(n, 'false', LIDER_TURBO)).env.SANKHYA_ALLOW_WRITE, 'false', n);
    // qa do Turbo: escreve só na produção de cliente sem homologação, e só quando pede.
    assert.equal(resolveAgentProfile(fakeReq(n, 'true', QA_TURBO)).env.SANKHYA_ALLOW_WRITE, semHomolog.includes(n) ? 'true' : 'false', n);
    assert.equal(resolveAgentProfile(fakeReq(n, 'false', QA_TURBO)).env.SANKHYA_ALLOW_WRITE, 'false', n);
    // Squad SNK Rápido: mesmo desenho; o executor segue só leitura em produção.
    assert.equal(resolveAgentProfile(fakeReq(n, 'true', LIDER_RAPIDO)).env.SANKHYA_ALLOW_WRITE, 'true', n);
    assert.equal(resolveAgentProfile(fakeReq(n, 'true', QA_RAPIDO)).env.SANKHYA_ALLOW_WRITE, semHomolog.includes(n) ? 'true' : 'false', n);
    assert.equal(resolveAgentProfile(fakeReq(n, 'true', EXECUTOR_RAPIDO)).env.SANKHYA_ALLOW_WRITE, 'false', n);
}
// Um processo de leitura não pode atender escrita, nem um de escrita atender leitura.
const socialProfile = 'sankhya-social-producao-interno';
const readAccess = resolveAgentProfile(fakeReq(socialProfile, 'false', LIDER_TURBO));
assert.equal(readAccess.env.SANKHYA_PROFILE, socialProfile);
assert.equal(checkCall('mge_modulo_status_ativador', {}, false), null);
const writeAccess = resolveAgentProfile(fakeReq(socialProfile, 'true', LIDER_TURBO));
assert.notEqual(readAccess.key, writeAccess.key, 'o pool deve separar leitura e escrita efetivamente autorizada');
assert.equal(resolveAgentProfile(fakeReq(socialProfile, 'false', LIDER_TURBO)).key, readAccess.key);
assert.equal(resolveAgentProfile(fakeReq(socialProfile, 'true', LIDER_TURBO)).key, writeAccess.key);
assert.equal(resolveAgentProfile(fakeReq(socialProfile, 'true', QA_TURBO)).key,
    resolveAgentProfile(fakeReq(socialProfile, 'false', QA_TURBO)).key, 'pedido recusado continua no pool de leitura');

// resolveAgentProfile cria ~/.cache/sankhya-agent-env/<hash>; remove os dos agentes de teste.
for (const n of Object.keys(agentProfiles)) {
    for (const id of [undefined, LIDER_TURBO, LIDER_TURBO.toUpperCase(), QA_TURBO, LIDER_RAPIDO, QA_RAPIDO, EXECUTOR_RAPIDO]) {
        fs.rmSync(path.dirname(resolveAgentProfile(fakeReq(n, 'false', id)).env.SANKHYA_COOKIES_PATH), { recursive: true, force: true });
    }
}

// ---------- 4. index.js por stdio, sem ERP ----------
const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'policy-test-'));
async function withServer(allowWrite, fn) {
    const env = { ...process.env, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '',
        SANKHYA_TARGET: 'SOCIAL', SANKHYA_MGE_PASS: 'test-only',
        SANKHYA_BASE_URL: 'http://127.0.0.1:9', SANKHYA_ALLOW_WRITE: allowWrite,
        SANKHYA_LOG_PATH: path.join(logDir, `audit-${allowWrite}.log`),
        SANKHYA_COOKIES_PATH: path.join(logDir, `cookies-${allowWrite}.json`) };
    const client = new Client({ name: 'policy-test', version: '1' });
    await client.connect(new StdioClientTransport({ command: 'node', args: ['index.js'], env, stderr: 'pipe' }));
    try { await fn(client); } finally { await client.close(); }
}

await withServer('false', async (c) => {
    const names = (await c.listTools()).tools.map(t => t.name);
    assert.ok(names.length > 0);
    for (const n of names) assert.ok(READ_TOOLS.has(n), `somente leitura não deveria listar ${n}`);
    for (const t of ['mge_faturar_nota', 'mge_action_button', 'mge_dd_criar_campo', 'mge_generic_raw_service', 'mge_dmexe', 'mge_modulo_upload_jar', 'mge_dd_ativar_desativar_evento']) {
        const r = await c.callTool({ name: t, arguments: { confirm: true } });
        assert.equal(r.isError, true, t);
        assert.match(r.content[0].text, /somente leitura/, t);
    }
    const q = await c.callTool({ name: 'mge_dbexplorer_query', arguments: { sql: "SELECT 1 FROM dual; DELETE FROM TGFCAB" } });
    assert.equal(q.isError, true);
    assert.match(q.content[0].text, /Consulta recusada/);
});

await withServer('true', async (c) => {
    const tools = (await c.listTools()).tools;
    const fat = tools.find(t => t.name === 'mge_faturar_nota');
    assert.ok(fat, 'escrita habilitada deveria listar mge_faturar_nota');
    assert.ok(fat.inputSchema.properties.confirm, 'mge_faturar_nota deveria anunciar confirm');
    for (const t of CONFIRM_REQUIRED) {
        const r = await c.callTool({ name: t, arguments: { serviceName: 'X', payload: '{}' } });
        assert.notEqual(r.isError, true, t);
        assert.match(r.content[0].text, /"dryRun": true/, t);
    }
    const q = await c.callTool({ name: 'mge_dbexplorer_query', arguments: { sql: "UPDATE TGFPAR SET X = 1" } });
    assert.equal(q.isError, true);
});

// Nenhuma das chamadas acima pode ter chegado ao ERP: o BASE_URL aponta para a porta 9 (discard)
// e as respostas vieram da política. Confirma que o audit log não registra execução.
for (const f of fs.readdirSync(logDir).filter(f => f.startsWith('audit'))) {
    const s = fs.readFileSync(path.join(logDir, f), 'utf8');
    assert.ok(!/EXECUTANDO|tool_call_failed/.test(s), `${f} registrou execução`);
}
console.log(`OK: SQL (${ok.length} aceitos, ${bad.length} recusados), checkCall, produção forçada somente leitura (${prodNames.length} perfis), stdio com escrita on/off; nenhuma chamada ao ERP.`);
