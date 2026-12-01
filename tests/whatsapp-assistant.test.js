// Assistente no WhatsApp (whatsapp/): sempre reativo, só o dono no chat consigo mesmo,
// Claude isolado (sem ferramentas internas, só consulta) e sem loop com as próprias respostas.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { classify, digitsOf, REPLY_MARK } from '../whatsapp/src/filter.js';
import { claudeArgs, READ_TOOLS, systemPrompt } from '../whatsapp/src/claude.js';
import { parseLinks } from '../whatsapp/src/config.js';
import { createAssistant, mcpConfigFor, SESSION_TTL_MS } from '../whatsapp/src/assistant.js';

const OWNER = '5511912345678';
const link = { instance: 'snkia-assist-teste', ownerNumber: OWNER, ownerName: 'Ana', empresa: 'Social',
    clientId: '8e0dffc3-cb56-4f55-ae94-acf1ba796ea8', token: 'smcp_teste' };
const msg = (key, text = 'saldo do produto 10') => ({ event: 'messages.upsert', data: { key: { id: 'M1', fromMe: true, ...key }, message: { conversation: text } } });

// 1) filtro: só o dono, no chat consigo mesmo
assert.equal(digitsOf('5511912345678:12@s.whatsapp.net'), OWNER);
assert.deepEqual(classify(msg({ remoteJid: `${OWNER}@s.whatsapp.net` }), link), { text: 'saldo do produto 10' });
assert.deepEqual(classify(msg({ remoteJid: '123456789@lid', remoteJidAlt: `${OWNER}@s.whatsapp.net` }), link), { text: 'saldo do produto 10' }, 'chat consigo mesmo endereçado por LID');
assert.equal(classify(msg({ remoteJid: '5521900000000@s.whatsapp.net' }), link).skip, 'outro-chat', 'mensagem do dono para outra pessoa');
assert.equal(classify(msg({ remoteJid: `${OWNER}@s.whatsapp.net`, fromMe: false }), link).skip, 'nao-e-do-dono');
assert.equal(classify(msg({ remoteJid: '120363000000@g.us', remoteJidAlt: `${OWNER}@s.whatsapp.net` }), link).skip, 'grupo');
assert.equal(classify(msg({ remoteJid: `${OWNER}@s.whatsapp.net` }, `${REPLY_MARK} resposta`), link).skip, 'marca-propria');
assert.equal(classify(msg({ remoteJid: `${OWNER}@s.whatsapp.net` }), link, new Set(['M1'])).skip, 'resposta-propria');
assert.equal(classify({ event: 'messages.upsert', data: { key: { fromMe: true, remoteJid: `${OWNER}@s.whatsapp.net` }, message: { imageMessage: {} } } }, link).skip, 'sem-texto');
assert.equal(classify({ event: 'contacts.update' }, link), null);

// 2) Claude isolado: nenhuma ferramenta interna, só o MCP do snkia, só consulta
{
    const args = claudeArgs({ prompt: 'oi', link, mcpConfigPath: '/x/mcp.json' });
    const val = (flag) => args[args.indexOf(flag) + 1];
    assert.equal(val('--tools'), '', 'sem Read/Bash/Edit/WebFetch');
    assert.ok(args.includes('--strict-mcp-config'));
    assert.equal(val('--mcp-config'), '/x/mcp.json');
    assert.deepEqual(JSON.parse(val('--settings')), { disableAllHooks: true });
    const allowed = val('--allowedTools').split(',');
    assert.ok(allowed.every((t) => t.startsWith('mcp__sankhya__')));
    for (const w of ['mge_crud_save', 'mge_crud_remove', 'mge_executar_botao_acao', 'mge_dd_criar_botao', 'mge_modulo_upload_jar', 'mge_servidor_log'])
        assert.ok(!READ_TOOLS.includes(w), `${w} não pode estar liberada`);
    assert.ok(!args.includes('--resume'));
    assert.match(systemPrompt(link), /SOMENTE CONSULTA/);
    assert.match(systemPrompt(link), /NUNCA use tabelas/);
    assert.equal(claudeArgs({ prompt: 'x', link, mcpConfigPath: 'm', resumeId: 'S1' }).at(-1), 'S1');
}

// 3) configuração: número só com dígitos, token de agente, sem instância repetida
assert.deepEqual(parseLinks(''), []);
assert.equal(parseLinks(JSON.stringify([link]))[0].ownerNumber, OWNER);
assert.throws(() => parseLinks(JSON.stringify([{ ...link, ownerNumber: '(11) 91234-5678' }])), /só dígitos/);
assert.throws(() => parseLinks(JSON.stringify([{ ...link, token: 'abc' }])), /token de agente/);
assert.throws(() => parseLinks(JSON.stringify([link, link])), /repetida/);
assert.throws(() => parseLinks(JSON.stringify([{ ...link, instance: '' }])), /instance/);

// 4) MCP por vínculo: com clientId fixa a empresa; sem ele, multi-cliente
assert.equal(mcpConfigFor(link, 'http://mcp:3107/mcp').mcpServers.sankhya.url, `http://mcp:3107/mcp?profile=${link.clientId}`);
assert.equal(mcpConfigFor({ ...link, clientId: undefined }, 'http://mcp:3107/mcp').mcpServers.sankhya.url, 'http://mcp:3107/mcp');
assert.equal(mcpConfigFor(link, 'u').mcpServers.sankhya.headers.Authorization, 'Bearer smcp_teste');

// 5) fluxo: pergunta -> Claude -> resposta no MESMO chat do dono, com marca; sem loop
{
    const dataDir = mkdtempSync(path.join(tmpdir(), 'wa-test-'));
    const sent = []; const calls = []; let clock = Date.UTC(2026, 11, 1, 12);
    const evolution = {
        sendText: async (instance, number, text) => { sent.push({ instance, number, text }); return { key: { id: `R${sent.length}` } }; },
        presence: async () => ({}),
    };
    const runClaude = async (args) => { calls.push(args); return { result: '*Saldo:* 345', session_id: 'S1', num_turns: 2 }; };
    const a = createAssistant(link, { evolution, runClaude, log: () => {}, dataDir, mcpUrl: 'http://mcp:3107/mcp', maxPerDay: 3, now: () => clock });
    const cfgFile = JSON.parse(readFileSync(path.join(dataDir, link.instance, 'mcp.json'), 'utf8'));
    assert.match(cfgFile.mcpServers.sankhya.url, /profile=/);

    await a.onEvent(msg({ remoteJid: `${OWNER}@s.whatsapp.net` }));
    assert.equal(sent.length, 1);
    assert.deepEqual({ instance: sent[0].instance, number: sent[0].number }, { instance: link.instance, number: OWNER }, 'responde só ao dono');
    assert.equal(sent[0].text, `${REPLY_MARK} *Saldo:* 345`);

    // o eco da própria resposta (mesmo id) não dispara outra pergunta
    await a.onEvent({ event: 'messages.upsert', data: { key: { id: 'R1', fromMe: true, remoteJid: `${OWNER}@s.whatsapp.net` }, message: { conversation: 'qualquer' } } });
    assert.equal(calls.length, 1);

    // mensagem a terceiros: ignorada, nada enviado
    await a.onEvent(msg({ id: 'M9', remoteJid: '5521900000000@s.whatsapp.net' }));
    assert.equal(sent.length, 1);

    // dentro de 30 min continua a conversa; depois, começa outra
    clock += 60_000;
    await a.onEvent(msg({ id: 'M2', remoteJid: `${OWNER}@s.whatsapp.net` }, 'e por empresa?'));
    assert.equal(calls[1].at(-1), 'S1');
    clock += SESSION_TTL_MS + 1;
    await a.onEvent(msg({ id: 'M3', remoteJid: `${OWNER}@s.whatsapp.net` }, 'outra coisa'));
    assert.ok(!calls[2].includes('--resume'));

    // limite diário (3): a quarta pergunta não chama o Claude
    await a.onEvent(msg({ id: 'M4', remoteJid: `${OWNER}@s.whatsapp.net` }, 'mais uma'));
    assert.equal(calls.length, 3);
    assert.match(sent.at(-1).text, /Limite de 3 perguntas/);

    // /novo reinicia a conversa sem chamar o Claude
    await a.onEvent(msg({ id: 'M5', remoteJid: `${OWNER}@s.whatsapp.net` }, '/novo'));
    assert.equal(calls.length, 3);
    assert.equal(a.state.sessionId, null);
}

// 6) falha do Claude: o dono recebe aviso curto, sem detalhe técnico
{
    const dataDir = mkdtempSync(path.join(tmpdir(), 'wa-test-'));
    const sent = [];
    const a = createAssistant(link, { evolution: { sendText: async (i, n, t) => { sent.push(t); return {}; }, presence: async () => ({}) },
        runClaude: async () => { throw new Error('claude saiu com 1: token inválido'); }, log: () => {}, dataDir, mcpUrl: 'u' });
    await a.onEvent(msg({ remoteJid: `${OWNER}@s.whatsapp.net` }));
    assert.equal(sent.length, 1);
    assert.match(sent[0], /Não consegui consultar agora/);
    assert.doesNotMatch(sent[0], /token/);
}

console.log('whatsapp-assistant: ok');
