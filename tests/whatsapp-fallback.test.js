// Fallback automático Claude -> Antigravity no assistente do WhatsApp.
// Tenta quebrar: limite de 5h do Claude não detectado, sessão de um provedor vazando para o outro,
// ferramenta de escrita liberada no Antigravity, arquivo temporário de imagem sobrando no disco,
// erro técnico vazando para a pessoa, pausa do Claude travando para sempre após recuperação.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { errorKindOf, READ_TOOLS } from '../whatsapp/src/claude.js';
import {
    agyArgs,
    agyMcpConfigFor,
    agyMcpConfigFromClaudeFile,
    agySettings,
    antigravityAvailable,
    criarFallbackState,
    DEFAULT_AGY_MODEL,
    errorKindOfAntigravity,
    resultadoDoAntigravity,
    runAntigravity,
} from '../whatsapp/src/antigravity.js';
import { loadConfig } from '../whatsapp/src/config.js';
import { createCompanyAssistant } from '../whatsapp/src/company.js';
import { createAssistant } from '../whatsapp/src/assistant.js';

const NUM = { instance: 'snkia-n-556299990000', phone: '5562999990000', empresas: [{ clientId: 'z', nome: 'Zapi' }], kind: 'company' };
const MARIA = '556291230001';
const OWNER = '5511912345678';
let seq = 0;
const inbound = (from, text = 'saldo do produto 10') => ({
    event: 'messages.upsert',
    data: { key: { id: `FB${++seq}`, fromMe: false, remoteJid: `${from}@s.whatsapp.net` }, message: { conversation: text } },
});
const own = (text = 'saldo?', id = `OWN${++seq}`) => ({
    event: 'messages.upsert',
    data: { key: { id, fromMe: true, remoteJid: `${OWNER}@s.whatsapp.net` }, message: { conversation: text } },
});

// 1) errorKindOf reconhece o formato real do limite de 5h da assinatura do Claude e credencial
{
    assert.equal(errorKindOf({
        is_error: true,
        api_error_status: 429,
        api_error_type: 'rate_limit_error',
        api_error: 'usage_limit_reached',
        result: "You've hit your 5-hour limit · resets 3pm (UTC)",
    }), 'limite-do-claude');
    assert.equal(errorKindOf({ is_error: true, result: "You've hit your weekly limit" }), 'limite-do-claude');
    assert.equal(errorKindOf({ is_error: true, result: 'Credit balance is too low' }), 'limite-do-claude');
    assert.equal(errorKindOf({ is_error: true, api_error_status: 401, result: 'unauthorized' }), 'credencial-do-claude');
    assert.equal(errorKindOf({ is_error: true, result: 'OAuth token revoked' }), 'credencial-do-claude');
    assert.equal(errorKindOf({ is_error: true, result: 'unexpected server glitch' }), 'erro-do-claude');
}

// 2) MCP e isolamento do Antigravity: só READ_TOOLS (eager), sem escrita nem comandos
{
    const dir = mkdtempSync(path.join(tmpdir(), 'wa-agy-cfg-'));
    const claudeMcp = path.join(dir, 'mcp.json');
    writeFileSync(claudeMcp, JSON.stringify({
        mcpServers: { sankhya: { type: 'http', url: 'http://mcp:3107/mcp?profile=z', headers: { Authorization: 'Bearer smcp_tok' } } },
    }));
    const cfg = agyMcpConfigFromClaudeFile(claudeMcp);
    const s = cfg.mcpServers.sankhya;
    assert.equal(s.serverUrl, 'http://mcp:3107/mcp?profile=z');
    assert.equal(s.headers.Authorization, 'Bearer smcp_tok');
    assert.deepEqual(s.enabledTools, READ_TOOLS);
    for (const t of READ_TOOLS) assert.deepEqual(s.tools[t], { eager: true });
    for (const w of ['mge_crud_save', 'mge_crud_remove', 'mge_executar_botao_acao', 'mge_modulo_upload_jar']) {
        assert.ok(!s.enabledTools.includes(w), `${w} não pode estar liberada no Antigravity`);
    }
    assert.deepEqual(agyMcpConfigFor({ url: 'http://mcp/mcp', headers: { Authorization: 'Bearer x' } }).mcpServers.sankhya.enabledTools, READ_TOOLS);

    const semImg = agySettings({ agyDir: '/data/x/agy', parentDir: '/data/x' });
    assert.equal(semImg.agentMode, '');
    assert.equal(semImg.toolPermission, 'request-review');
    assert.deepEqual(semImg.trustedWorkspaces, ['/data/x/agy']);
    assert.equal(semImg.disableSlashCommands, true);
    assert.ok(semImg.permissions.deny.includes('command(*)'));
    assert.ok(semImg.permissions.deny.includes('read_file(*)'));
    assert.ok(semImg.permissions.deny.includes('write_file(*)'));
    assert.ok(semImg.permissions.deny.includes('read_url(*)'));
    assert.ok(semImg.permissions.allow.every((r) => r.startsWith('mcp(sankhya/')));
    assert.equal(semImg.modelProvider, undefined);

    const comImg = agySettings({ agyDir: '/data/x/agy', parentDir: '/data/x', imgDir: '/tmp/snkia-agy-img-1', useGeminiApiKey: true });
    assert.equal(comImg.modelProvider, 'gemini');
    assert.ok(comImg.permissions.allow.includes('read_file(/tmp/snkia-agy-img-1)'));
    assert.ok(!comImg.permissions.deny.includes('read_file(*)'));
    assert.ok(comImg.permissions.deny.includes('read_file(/data)'));
    assert.ok(comImg.permissions.deny.includes('read_file(/data/x/agy)'));
    assert.ok(comImg.permissions.deny.includes('read_file(/data/x)'));
    assert.ok(comImg.permissions.deny.includes('command(*)'));
    assert.ok(comImg.permissions.deny.includes('write_file(*)'));

    const args = agyArgs({ prompt: 'oi', settings: semImg, resumeId: 'CONV-1' });
    assert.ok(args.includes('--no-server'));
    assert.ok(args.includes('--disable-slash-commands'));
    assert.equal(args[args.indexOf('--model') + 1], DEFAULT_AGY_MODEL);
    assert.equal(args[args.indexOf('--conversation') + 1], 'CONV-1');
}

// 3) parsing e classificação de erros do Antigravity
{
    const ok = resultadoDoAntigravity('warning: something\n{"conversation_id":"C1","status":"SUCCESS","response":"*Saldo:* 10","num_turns":2}\n');
    assert.deepEqual(ok, { result: '*Saldo:* 10', session_id: 'C1', num_turns: 2, is_error: false, provider: 'antigravity' });
    const err = resultadoDoAntigravity('{"conversation_id":"","status":"ERROR","response":"","error":"RESOURCE_EXHAUSTED: quota exceeded","num_turns":0}');
    assert.equal(err.is_error, true);
    assert.equal(errorKindOfAntigravity(err), 'limite-do-antigravity');
    assert.equal(errorKindOfAntigravity({ result: 'authentication required' }), 'credencial-do-antigravity');
    assert.equal(errorKindOfAntigravity({ result: 'boom' }), 'erro-do-antigravity');
    assert.throws(() => resultadoDoAntigravity('lixo sem json'), /sem resultado/);
}

// 4) runAntigravity de verdade com um binário `agy` falso: cria AGENTS.md e .agents/mcp_config.json (0600),
//    grava imagem temporária e apaga a pasta temporária mesmo após sucesso ou erro
{
    const root = mkdtempSync(path.join(tmpdir(), 'wa-agy-run-'));
    const fakeTmp = mkdtempSync(path.join(tmpdir(), 'wa-agy-tmp-'));
    const bin = path.join(root, 'fake-agy');
    const mcpPath = path.join(root, 'mcp.json');
    writeFileSync(mcpPath, JSON.stringify({
        mcpServers: { sankhya: { type: 'http', url: 'http://mcp/mcp?profile=z', headers: { Authorization: 'Bearer smcp_a' } } },
    }), { mode: 0o600 });
    writeFileSync(bin, `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const prompt = args[args.indexOf('-p') + 1];
const settings = JSON.parse(args[args.indexOf('--settings') + 1]);
const agentsMd = fs.readFileSync(path.join(process.cwd(), 'AGENTS.md'), 'utf8');
const mcpCfg = JSON.parse(fs.readFileSync(path.join(process.cwd(), '.agents', 'mcp_config.json'), 'utf8'));
const allowImg = settings.permissions.allow.find((r) => r.startsWith('read_file('));
let imgBytes = 0;
if (allowImg) {
  const dir = allowImg.slice('read_file('.length, -1);
  imgBytes = fs.readFileSync(path.join(dir, 'imagem-1.jpg')).length;
}
if (prompt.includes('FALHAR')) {
  console.log(JSON.stringify({ conversation_id: '', status: 'ERROR', response: '', error: 'quota limit', num_turns: 0 }));
  process.exit(1);
}
console.log(JSON.stringify({
  conversation_id: 'AGY-1',
  status: 'SUCCESS',
  response: 'ok auth=' + mcpCfg.mcpServers.sankhya.headers.Authorization + ' rules=' + agentsMd.includes('SOMENTE CONSULTA') + ' img=' + imgBytes,
  num_turns: 2,
}));
`);
    chmodSync(bin, 0o755);

    const img = [{ media_type: 'image/jpeg', data: Buffer.from('FAKEJPG123').toString('base64') }];
    const r = await runAntigravity({ prompt: 'veja a foto', link: { empresa: 'Zapi' }, mcpConfigPath: mcpPath, imagens: img },
        { bin, cwd: root, env: { HOME: root }, tmpDir: fakeTmp });
    assert.equal(r.is_error, false);
    assert.equal(r.session_id, 'AGY-1');
    assert.equal(r.result, 'ok auth=Bearer smcp_a rules=true img=10');
    assert.deepEqual(readdirSync(fakeTmp), [], 'pasta temporária da imagem é apagada após a execução');
    assert.equal(statSync(path.join(root, 'agy', '.agents', 'mcp_config.json')).mode & 0o777, 0o600);
    assert.ok(existsSync(path.join(root, 'agy', 'AGENTS.md')));

    const rErr = await runAntigravity({ prompt: 'FALHAR', link: {}, mcpConfigPath: mcpPath, imagens: img },
        { bin, cwd: root, env: { HOME: root }, tmpDir: fakeTmp });
    assert.equal(rErr.is_error, true);
    assert.deepEqual(readdirSync(fakeTmp), [], 'pasta temporária da imagem é apagada mesmo em erro');
}

// 5) loadConfig: aceita só Claude, só Antigravity (OAuth ou GEMINI_API_KEY) ou ambos; recusa sem nenhum
{
    const base = { EVOLUTION_API_KEY: 'evo-key', PORTAL_INTERNAL_KEY: '0123456789abcdef', HOME: mkdtempSync(path.join(tmpdir(), 'wa-home-empty-')) };
    assert.throws(() => loadConfig(base), /CLAUDE_CODE_OAUTH_TOKEN/);
    const onlyClaude = loadConfig({ ...base, CLAUDE_CODE_OAUTH_TOKEN: 'tok' });
    assert.equal(onlyClaude.hasClaude, true);
    assert.equal(onlyClaude.hasAntigravity, false);

    const onlyGeminiKey = loadConfig({ ...base, GEMINI_API_KEY: 'gem-key' });
    assert.equal(onlyGeminiKey.hasClaude, false);
    assert.equal(onlyGeminiKey.hasAntigravity, true);

    const homeComToken = mkdtempSync(path.join(tmpdir(), 'wa-home-agy-'));
    mkdirSync(path.join(homeComToken, '.gemini', 'antigravity-cli'), { recursive: true });
    writeFileSync(path.join(homeComToken, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), '{"token":"x"}');
    assert.equal(antigravityAvailable({ HOME: homeComToken }), true);
    const onlyAgyOAuth = loadConfig({ ...base, HOME: homeComToken });
    assert.equal(onlyAgyOAuth.hasClaude, false);
    assert.equal(onlyAgyOAuth.hasAntigravity, true);
    assert.throws(() => loadConfig({ ...base, HOME: homeComToken, WA_ANTIGRAVITY_FALLBACK: 'false' }), /CLAUDE_CODE_OAUTH_TOKEN/);
}

// 6) número da empresa: Claude estoura limite de 5h -> fallback automático para Antigravity,
//    pausa do Claude evita desperdício, sessões ficam separadas, e volta ao Claude após a pausa
{
    const dataDir = mkdtempSync(path.join(tmpdir(), 'wa-fb-emp-'));
    const sent = []; const logs = []; const claudeCalls = []; const agyCalls = [];
    let clock = Date.UTC(2026, 11, 22, 13, 30);
    let claudeMode = 'limit';
    const evolution = {
        sendText: async (i, n, t) => { sent.push({ i, n, t }); return { key: { id: `R${sent.length}` } }; },
        presence: async () => ({}),
    };
    const runClaude = async (args) => {
        const resumeIdx = args.indexOf('--resume');
        claudeCalls.push({ prompt: args[1], resumeId: resumeIdx >= 0 ? args[resumeIdx + 1] : null });
        if (claudeMode === 'limit') {
            return { is_error: true, api_error_status: 429, api_error_type: 'rate_limit_error', api_error: 'usage_limit_reached',
                result: "You've hit your 5-hour limit · resets 3pm (UTC)", session_id: 'CL-ERR', num_turns: 1 };
        }
        if (claudeMode === 'throw') throw new Error('claude saiu com 1: killed');
        return { is_error: false, result: `claude: ${args[1]}`, session_id: 'CL-1', num_turns: 1 };
    };
    const runFallback = async (params) => {
        agyCalls.push({ prompt: params.prompt, resumeId: params.resumeId, model: params.model });
        return { is_error: false, result: `agy: ${params.prompt}`, session_id: 'AGY-1', num_turns: 1, provider: 'antigravity' };
    };
    const fallbackState = criarFallbackState({ claudeCooldownMs: 5 * 60 * 1000, now: () => clock });
    const a = createCompanyAssistant(NUM, {
        evolution, runClaude, runFallback, fallbackState, antigravityModel: 'gemini-4-carbon-medium',
        log: (m, x) => logs.push({ m, ...x }), dataDir, mcpUrl: 'http://mcp/mcp', maxPerDay: 20, now: () => clock,
        sender: async () => ({ state: 'ok', token: 'smcp_maria', clientId: 'z', empresa: 'Zapi', ownerName: 'Maria', maxPerDay: 20 }),
    });

    // 1ª pergunta: Claude bate no limite -> cai no Antigravity; a pessoa recebe resposta normal
    await a.onEvent(inbound(MARIA, 'vendas de hoje'));
    assert.equal(claudeCalls.length, 1);
    assert.equal(agyCalls.length, 1);
    assert.equal(agyCalls[0].resumeId, null);
    assert.equal(agyCalls[0].model, 'gemini-4-carbon-medium');
    assert.equal(sent.at(-1).t, '🤖 agy: vendas de hoje');
    assert.ok(logs.some((l) => l.m === 'erro do claude' && l.motivo === 'limite-do-claude'));
    assert.ok(logs.some((l) => l.m === 'fallback para antigravity' && l.motivo === 'limite-do-claude'));
    assert.ok(logs.some((l) => l.m === 'resposta' && l.provedor === 'antigravity' && l.erro === false));

    // 2ª pergunta (1 min depois, dentro da pausa de 5 min): vai direto ao Antigravity e retoma AGY-1
    clock += 60 * 1000;
    await a.onEvent(inbound(MARIA, 'e por filial?'));
    assert.equal(claudeCalls.length, 1, 'não desperdiça chamada no Claude durante a pausa');
    assert.equal(agyCalls.length, 2);
    assert.equal(agyCalls[1].resumeId, 'AGY-1', 'retoma a conversa do Antigravity');
    assert.equal(sent.at(-1).t, '🤖 agy: e por filial?');

    // 3ª pergunta (após vencer a pausa de 5 min): Claude voltou -> responde no Claude sem usar AGY-1
    clock += 5 * 60 * 1000 + 1;
    claudeMode = 'ok';
    await a.onEvent(inbound(MARIA, 'saldo produto 10'));
    assert.equal(claudeCalls.length, 2);
    assert.equal(claudeCalls[1].resumeId, null, 'não envia conversation_id do Antigravity ao Claude');
    assert.equal(sent.at(-1).t, '🤖 claude: saldo produto 10');

    // 4ª pergunta: continua no Claude com CL-1
    clock += 30 * 1000;
    await a.onEvent(inbound(MARIA, 'detalha'));
    assert.equal(claudeCalls[2].resumeId, 'CL-1');

    // 5ª pergunta: Claude explode com exceção -> cai no Antigravity retomando AGY-1 (ainda dentro dos 30 min)
    claudeMode = 'throw';
    clock += 30 * 1000;
    await a.onEvent(inbound(MARIA, 'e ontem?'));
    assert.equal(agyCalls.length, 3);
    assert.equal(agyCalls[2].resumeId, 'AGY-1', 'não envia session_id do Claude ao Antigravity');
    assert.equal(sent.at(-1).t, '🤖 agy: e ontem?');

    // /novo limpa as sessões dos dois provedores
    await a.onEvent(inbound(MARIA, '/novo'));
    const st = JSON.parse(readFileSync(path.join(dataDir, NUM.instance, MARIA, 'state.json'), 'utf8'));
    assert.equal(st.sessionId, null);
    assert.equal(st.fallbackSessionId, null);
}

// 7) modo pessoal: fallback também funciona quando Claude falha; se ambos falharem, avisa sem vazamento técnico
{
    const dataDir = mkdtempSync(path.join(tmpdir(), 'wa-fb-pes-'));
    const link = { instance: 'snkia-teste99', ownerNumber: OWNER, token: 'smcp_p', clientId: 'z', empresa: 'Zapi' };
    const sent = []; const logs = [];
    let agyFail = false;
    const a = createAssistant(link, {
        evolution: { sendText: async (i, n, t) => { sent.push(t); return {}; }, presence: async () => ({}) },
        runClaude: async () => ({ is_error: true, api_error_status: 429, result: "You've hit your 5-hour limit" }),
        runFallback: async (params) => agyFail
            ? { is_error: true, result: 'OAuth token invalid / internal stack', session_id: null, num_turns: 0, provider: 'antigravity' }
            : { is_error: false, result: `fallback ok: ${params.prompt}`, session_id: 'AGY-P1', num_turns: 1, provider: 'antigravity' },
        log: (m, x) => logs.push({ m, ...x }), dataDir, mcpUrl: 'http://mcp/mcp',
        sender: async () => ({ state: 'ok' }),
    });

    await a.onEvent(own('quanto vendi?'));
    assert.equal(sent[0], '🤖 fallback ok: quanto vendi?');
    assert.equal(a.state.fallbackSessionId, 'AGY-P1');

    agyFail = true;
    await a.onEvent(own('de novo'));
    assert.match(sent[1], /indisponível/);
    assert.doesNotMatch(sent[1], /OAuth|token|stack/i);
    assert.ok(logs.some((l) => l.m === 'erro do antigravity' && l.motivo === 'credencial-do-antigravity'));
}

console.log('whatsapp-fallback: ok');
