// Assistente no WhatsApp (whatsapp/): sempre reativo, só o dono no chat consigo mesmo,
// Claude isolado (sem ferramentas internas, só consulta) e sem loop com as próprias respostas.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { classify, digitsOf, REPLY_MARK } from '../whatsapp/src/filter.js';
import { claudeArgs, READ_TOOLS, systemPrompt } from '../whatsapp/src/claude.js';
import { validLinks } from '../whatsapp/src/config.js';
import { createLinkManager } from '../whatsapp/src/links.js';
import { evolutionClient, waPairNumber } from '../whatsapp/src/evolution.js';
import { createAssistant, mcpConfigFor, SESSION_TTL_MS, BURST_MAX, BURST_PAUSE_MS } from '../whatsapp/src/assistant.js';

const OWNER = '5511912345678';
const link = { instance: 'snkia-teste01', ownerNumber: OWNER, ownerName: 'Ana', empresa: 'Social',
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
    assert.doesNotMatch(systemPrompt(link), /mge_relatorio_gerar/, 'gráficos só com a chave da empresa');
    assert.match(systemPrompt(link, undefined, undefined, null, null, false, true), /mge_relatorio_gerar/);
    // recusa de acesso não é lembrada: a liberação pode ter mudado entre uma pergunta e outra
    assert.match(systemPrompt(link), /consulte o Sankhya de novo/);
    // segunda via: só entrega depois do "sim" da pessoa; nada de sugerir boleto pago ou afirmar o que não consultou
    assert.match(systemPrompt(link), /Só chame de novo com o código de confirmação quando a pessoa responder que sim, numa mensagem dela/);
    assert.match(systemPrompt(link), /boleto só de título em aberto/);
    assert.match(systemPrompt(link), /Não afirme o que a consulta não mostrou/);
    assert.match(systemPrompt(link), /alterou o título, NÃO passe linha digitável/);
    assert.match(systemPrompt(link), /nunca repita uma recusa anterior sem chamar a ferramenta/);
    assert.equal(claudeArgs({ prompt: 'x', link, mcpConfigPath: 'm', resumeId: 'S1' }).at(-1), 'S1');
}

// 3) vínculos do portal: inválidos são descartados, não derrubam o serviço
{
    const motivos = [];
    const ok = validLinks([link, { ...link, instance: 'snkia-dois', ownerNumber: '(11) 9123' }, { ...link, instance: 'snkia-tres', token: 'abc' },
        { ...link }, { ...link, instance: 'outra-coisa' }], (m, x) => motivos.push(x.motivo));
    assert.deepEqual(ok.map((l) => l.instance), [link.instance]);
    assert.deepEqual(motivos, ['número inválido', 'token inválido', 'instância repetida', 'instância inválida']);
    assert.deepEqual(validLinks(null), []);
}

const OK = async () => ({ state: 'ok' });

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
    const a = createAssistant(link, { evolution, runClaude, log: () => {}, sender: OK, dataDir, mcpUrl: 'http://mcp:3107/mcp', maxPerDay: 3, now: () => clock });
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
        runClaude: async () => { throw new Error('claude saiu com 1: token inválido'); }, log: () => {}, sender: OK, dataDir, mcpUrl: 'u' });
    await a.onEvent(msg({ remoteJid: `${OWNER}@s.whatsapp.net` }));
    assert.equal(sent.length, 1);
    assert.match(sent[0], /Não consegui consultar agora/);
    assert.doesNotMatch(sent[0], /token/);
}

// 7) gerente de vínculos: liga, mantém, recria quando muda e para quando sai do portal
{
    let portalLinks = [link];
    const opened = []; const closed = [];
    const m = createLinkManager({
        fetchLinks: async () => portalLinks,
        connect: (instance) => { opened.push(instance); return { close: () => closed.push(instance) }; },
        makeAssistant: () => ({ onEvent: () => {} }),
        log: () => {},
    });
    await m.sync(); assert.deepEqual(opened, [link.instance]);
    await m.sync(); assert.equal(opened.length, 1, 'sem mudança, não reconecta');
    portalLinks = [{ ...link, token: 'smcp_novo' }];
    await m.sync(); assert.deepEqual(closed, [link.instance]); assert.equal(opened.length, 2, 'token novo: recria');
    portalLinks = [];
    await m.sync(); assert.equal(m.size, 0); assert.equal(closed.length, 2, 'desvinculado no portal: para');
    const failing = createLinkManager({ fetchLinks: async () => { throw new Error('portal fora'); }, connect: () => ({ close() {} }), makeAssistant: () => ({}), log: () => {} });
    assert.equal(await failing.sync(), false, 'portal fora do ar não derruba');
}

// 8) Evolution: cria a instância só se não existir, liga o WebSocket e pede o código para o número
{
    const calls = [];
    const fake = async (url, init) => {
        calls.push(`${init.method} ${url.replace('http://evo', '')}`);
        if (url.includes('fetchInstances')) return new Response(JSON.stringify({ status: 404 }), { status: 404 });
        if (url.includes('/instance/connect/')) return new Response(JSON.stringify({ pairingCode: 'WZYEH1YY', base64: 'data:image/png;base64,x' }));
        return new Response('{}');
    };
    const evo = evolutionClient({ baseUrl: 'http://evo', apiKey: 'k', fetchImpl: fake });
    await evo.ensure('snkia-teste01');
    const r = await evo.pairingCode('snkia-teste01', OWNER);
    assert.deepEqual(calls, ['GET /instance/fetchInstances?instanceName=snkia-teste01', 'POST /instance/create', 'POST /websocket/set/snkia-teste01',
        'DELETE /instance/logout/snkia-teste01', `GET /instance/connect/snkia-teste01?number=${OWNER}`], 'desconecta antes: código novo a cada pedido');
    assert.equal(r.pairingCode, 'WZYEH1YY');
}

// 9) DDD fora de 11–28: conta registrada sem o 9 adicional
{
    assert.equal(waPairNumber('5562991230496'), '556291230496', 'DDD 62: código pedido sem o 9');
    assert.equal(waPairNumber('5511912345678'), '5511912345678', 'DDD 11: mantém o 9');
    assert.equal(waPairNumber('556291230496'), '556291230496');
    const goias = { ...link, ownerNumber: '5562991230496' };
    // chat "Você" chega com o JID sem o 9: ainda é o dono
    assert.deepEqual(classify(msg({ remoteJid: '556291230496@s.whatsapp.net' }), goias), { text: 'saldo do produto 10' });
    assert.equal(classify(msg({ remoteJid: '556291230000@s.whatsapp.net' }), goias).skip, 'outro-chat');
    // depois de conectar, responde no número exatamente como o WhatsApp registrou
    const dataDir = mkdtempSync(path.join(tmpdir(), 'wa-test-'));
    const sent = [];
    const a = createAssistant(goias, { evolution: { sendText: async (i, n, t) => { sent.push(n); return {}; }, presence: async () => ({}) },
        runClaude: async () => ({ result: 'ok', session_id: 'S' }), log: () => {}, sender: OK, dataDir, mcpUrl: 'u',
        ownerJid: async () => '556291230496@s.whatsapp.net' });
    await new Promise((r) => setTimeout(r, 0));
    await a.onEvent(msg({ remoteJid: '556291230496@s.whatsapp.net' }));
    assert.deepEqual(sent, ['556291230496']);
}

// 10) trava contra loop: rajada de mensagens pausa o assistente (outro robô no mesmo chat)
{
    const dataDir = mkdtempSync(path.join(tmpdir(), 'wa-test-'));
    const sent = []; let calls = 0; let clock = Date.UTC(2026, 11, 1, 12);
    const a = createAssistant(link, { evolution: { sendText: async (i, n, t) => { sent.push(t); return {}; }, presence: async () => ({}) },
        runClaude: async () => { calls++; return { result: 'ok', session_id: 'S' }; }, log: () => {}, sender: OK, dataDir, mcpUrl: 'u', maxPerDay: 100, now: () => clock });
    for (let i = 0; i < BURST_MAX + 3; i++) { clock += 2000; await a.onEvent(msg({ id: `B${i}`, remoteJid: `${OWNER}@s.whatsapp.net` }, `pergunta ${i}`)); }
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(calls, BURST_MAX, 'só as 5 primeiras chamam o Claude');
    assert.equal(sent.filter((t) => /Pausei por 10 minutos/.test(t)).length, 1, 'um único aviso');
    clock += BURST_PAUSE_MS + 1;
    await a.onEvent(msg({ id: 'B99', remoteJid: `${OWNER}@s.whatsapp.net` }, 'voltou?'));
    assert.equal(calls, BURST_MAX + 1, 'depois da pausa volta a responder');
}

console.log('whatsapp-assistant: ok');
