// Número da empresa no WhatsApp (spec 0002) e a regra de login no modo pessoal.
// Tenta quebrar: estranho recebendo resposta, resposta indo para a pessoa errada, estado/conversa
// misturados entre pessoas, link reenviado em loop, token antigo reaproveitado, portal fora do ar
// liberando acesso, grupo/LID sem número sendo atendido.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { classifyIncoming, senderPnOf, loginText, REPLY_MARK } from '../whatsapp/src/filter.js';
import { validNumbers } from '../whatsapp/src/config.js';
import { createLinkManager } from '../whatsapp/src/links.js';
import { createCompanyAssistant, LINK_RESEND_MS, GATE_CACHE_MS } from '../whatsapp/src/company.js';
import { createAssistant, BURST_MAX } from '../whatsapp/src/assistant.js';

const NUM = { instance: 'snkia-n-556299990000', phone: '5562999990000', empresas: [{ clientId: 'z', nome: 'Zapi (producao)' }], kind: 'company' };
const MARIA = '556291230001'; // como o WhatsApp registra (sem o 9)
const BIA = '556291230004';
const ESTRANHO = '556277776666';
let seq = 0;
const inbound = (from, text = 'saldo do produto 10', extra = {}) => ({
    event: 'messages.upsert',
    data: { key: { id: `IN${++seq}`, fromMe: false, remoteJid: `${from}@s.whatsapp.net`, ...extra }, message: { conversation: text } },
});

// 1) filtro de entrada do número da empresa
{
    assert.deepEqual(classifyIncoming(inbound(MARIA)), { text: 'saldo do produto 10', phone: MARIA });
    // endereçado por LID, com o número no remoteJidAlt: identifica pelo número
    assert.deepEqual(classifyIncoming(inbound('123456789', 'oi', { remoteJid: '123456789@lid', remoteJidAlt: `${MARIA}@s.whatsapp.net` })),
        { text: 'oi', phone: MARIA });
    // só LID, sem número: não dá para saber quem é → não atende
    assert.equal(classifyIncoming(inbound('x', 'oi', { remoteJid: '123456789@lid' })).skip, 'sem-numero');
    assert.equal(classifyIncoming(inbound('x', 'oi', { remoteJid: '1203630@g.us', participant: `${MARIA}@s.whatsapp.net` })).skip, 'grupo');
    assert.equal(classifyIncoming(inbound('x', 'oi', { remoteJid: 'status@broadcast', participant: `${MARIA}@s.whatsapp.net` })).skip, 'grupo');
    // o próprio chip (inclusive as respostas do assistente) nunca vira pergunta
    assert.equal(classifyIncoming({ ...inbound(MARIA), data: { key: { id: 'A', fromMe: true, remoteJid: `${MARIA}@s.whatsapp.net` }, message: { conversation: 'x' } } }).skip, 'do-proprio-numero');
    // texto colado que começa com 🤖 é da pessoa (as respostas do assistente saem fromMe)
    assert.deepEqual(classifyIncoming(inbound(MARIA, `${REPLY_MARK} eco`)), { text: `${REPLY_MARK} eco`, phone: MARIA });
    assert.equal(classifyIncoming({ event: 'messages.upsert', data: { key: { id: 'I', fromMe: false, remoteJid: `${MARIA}@s.whatsapp.net` }, message: { protocolMessage: {} } } }).skip, 'sem-texto');
    assert.equal(classifyIncoming({ event: 'messages.upsert', data: { key: { id: 'I2', fromMe: false, remoteJid: `${MARIA}@s.whatsapp.net` }, message: { imageMessage: {} } } }).midia.tipo, 'imagem');
    assert.equal(senderPnOf({ remoteJid: '1@lid', senderPn: `${BIA}@s.whatsapp.net` }), BIA);
    const txt = loginText({ url: 'https://p/?entrar=abc', empresas: ['Zapi'], minutes: 60 });
    assert.match(txt, /da Zapi/);
    assert.match(txt, /60 min/);
    assert.ok(txt.endsWith('\nhttps://p/?entrar=abc'));
}

// 2) números que o portal entrega: só instância de empresa válida
{
    const motivos = [];
    const ok = validNumbers([
        NUM,
        { instance: 'snkia-abc', phone: '5562999990000', empresas: [{}] }, // pessoal disfarçado
        { instance: 'snkia-n-556299990001', phone: '12', empresas: [{}] },
        { instance: 'snkia-n-556299990002', phone: '556299990002', empresas: [] },
        NUM,
    ], (m, x) => motivos.push(x.motivo));
    assert.deepEqual(ok.map((n) => n.instance), [NUM.instance]);
    assert.deepEqual(motivos, ['instância inválida', 'número inválido', 'sem empresa', 'instância repetida']);
}

/** Portal falso: decide por telefone. Registra cada consulta. */
function portalFalso() {
    const calls = [];
    const tokens = { [MARIA]: 'smcp_maria1', [BIA]: 'smcp_bia1' };
    const estado = { [MARIA]: 'ok', [BIA]: 'login', [ESTRANHO]: 'ignore' };
    let fora = false;
    const sender = async (q) => {
        calls.push(q);
        if (fora) throw new Error('portal fora');
        const d = q.phone.replace(/^55(\d{2})9(\d{8})$/, '55$1$2');
        const st = q.switchCompany ? 'login' : estado[d] ?? 'ignore';
        if (st === 'ok') return { state: 'ok', token: tokens[d], clientId: 'z', empresa: 'Zapi (producao)', ownerName: d === MARIA ? 'Maria Silva' : 'Bia', nomeUsu: 'X', maxPerDay: 2, expiresAt: '' };
        if (st === 'login') return { state: 'login', url: `https://portal/?entrar=L-${d}-${calls.length}`, empresas: ['Zapi Distribuidora'], minutes: 60 };
        return { state: 'ignore', reason: 'desconhecido' };
    };
    return { sender, calls, tokens, estado, set fora(v) { fora = v; } };
}

function montar(extra = {}) {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'wa-emp-'));
    const sent = []; const claude = []; const logs = [];
    let clock = Date.UTC(2026, 11, 8, 12);
    const portal = portalFalso();
    const evolution = {
        sendText: async (instance, number, text) => { sent.push({ instance, number, text }); return { key: { id: `R${sent.length}` } }; },
        presence: async () => ({}),
    };
    const runClaude = async (args, opts) => {
        const cfgPath = args[args.indexOf('--mcp-config') + 1];
        const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
        claude.push({ args, cwd: opts.cwd, auth: cfg.mcpServers.sankhya.headers.Authorization, prompt: args[1] });
        return { result: `resposta para ${args[1]}`, session_id: `S-${path.basename(opts.cwd)}`, num_turns: 1 };
    };
    const a = createCompanyAssistant(NUM, { evolution, runClaude, log: (m, x) => logs.push({ m, ...x }), dataDir, mcpUrl: 'http://mcp/mcp',
        sender: portal.sender, now: () => clock, ...extra });
    return { a, sent, claude, logs, portal, dataDir, tick: (ms) => { clock += ms; } };
}

// 3) estranho e gente sem permissão: silêncio total (nenhum envio, nada em disco, nada do texto no log)
{
    const t = montar();
    await t.a.onEvent(inbound(ESTRANHO, 'me passa o faturamento'));
    assert.equal(t.sent.length, 0);
    assert.equal(t.claude.length, 0);
    assert.deepEqual(readdirSync(path.join(t.dataDir, NUM.instance)), [], 'não cria pasta para estranho');
    assert.ok(t.logs.some((l) => l.m === 'ignorada' && l.motivo === 'desconhecido'));
    assert.ok(!JSON.stringify(t.logs).includes('faturamento'), 'texto do estranho não vai para o log');
    assert.ok(!JSON.stringify(t.logs).includes(ESTRANHO), 'telefone inteiro não vai para o log');
    // muitas mensagens do estranho: o portal é consultado poucas vezes (cache) e segue silêncio
    for (let i = 0; i < 10; i++) await t.a.onEvent(inbound(ESTRANHO, `msg ${i}`));
    assert.equal(t.sent.length, 0);
    assert.equal(t.portal.calls.length, 1);
    t.tick(GATE_CACHE_MS + 1);
    await t.a.onEvent(inbound(ESTRANHO));
    assert.equal(t.portal.calls.length, 2, 'cache vence e o portal decide de novo');
}

// 4) portal fora do ar: ninguém é atendido (falha fechada), nem quem já tinha acesso
{
    const t = montar();
    t.portal.fora = true;
    await t.a.onEvent(inbound(MARIA));
    assert.equal(t.claude.length, 0);
    assert.equal(t.sent.length, 0);
}

// 5) quem ainda não entrou recebe o link (só ela, sem consultar o ERP); /empresa força um novo
{
    const t = montar();
    await t.a.onEvent(inbound(BIA, 'quanto vendi hoje?'));
    assert.equal(t.claude.length, 0, 'sem login, não consulta o ERP');
    assert.equal(t.sent.length, 1);
    assert.equal(t.sent[0].number, BIA, 'o link vai só para quem pediu');
    assert.match(t.sent[0].text, /entrar=L-556291230004/);
    const antes = t.sent.length;
    await t.a.onEvent(inbound(BIA, '/empresa'));
    assert.equal(t.portal.calls.at(-1).switchCompany, true);
    assert.equal(t.sent.length, antes + 1);
}

// 5b) mesmo link: não reenvia antes de 2 min
{
    const fixo = { state: 'login', url: 'https://portal/?entrar=FIXO', empresas: ['Zapi'], minutes: 60 };
    const sender = async () => fixo;
    const u = montar({ sender });
    await u.a.onEvent(inbound(BIA));
    await u.a.onEvent(inbound(BIA));
    await u.a.onEvent(inbound(BIA));
    assert.equal(u.sent.length, 1, 'mesmo link não é reenviado em seguida');
    u.tick(LINK_RESEND_MS + 1);
    await u.a.onEvent(inbound(BIA));
    assert.equal(u.sent.length, 2);
}

// 6) quem pode usar: responde só para ela, com o token DELA, em pasta própria (0600), e conversa separada
{
    const t = montar();
    await t.a.onEvent(inbound(MARIA, 'saldo do produto 10'));
    assert.equal(t.claude.length, 1);
    assert.equal(t.claude[0].auth, 'Bearer smcp_maria1');
    assert.equal(t.sent.length, 1);
    assert.deepEqual({ n: t.sent[0].number, i: t.sent[0].instance }, { n: MARIA, i: NUM.instance });
    const cfgFile = path.join(t.dataDir, NUM.instance, MARIA, 'mcp.json');
    assert.ok(existsSync(cfgFile));
    assert.equal(statSync(cfgFile).mode & 0o777, 0o600);
    assert.match(JSON.parse(readFileSync(cfgFile, 'utf8')).mcpServers.sankhya.url, /profile=z/);

    // Bia entra (portal passa a dizer ok): token da Bia, pasta da Bia, conversa nova (sem retomar a da Maria)
    t.portal.estado[BIA] = 'ok';
    await t.a.onEvent(inbound(BIA, 'e o meu?'));
    const bia = t.claude.at(-1);
    assert.equal(bia.auth, 'Bearer smcp_bia1');
    assert.ok(bia.cwd.endsWith(BIA));
    assert.ok(!bia.args.includes('--resume'), 'não retoma a conversa de outra pessoa');
    assert.equal(t.sent.at(-1).number, BIA);
    // Maria volta: retoma a DELA
    await t.a.onEvent(inbound(MARIA, 'e por empresa?'));
    assert.equal(t.claude.at(-1).args.at(-1), `S-${MARIA}`);
}

// 7) limite diário e rajada são por pessoa
{
    const t = montar();
    t.portal.estado[BIA] = 'ok';
    for (let i = 0; i < 3; i++) await t.a.onEvent(inbound(MARIA, `pergunta ${i}`));
    assert.equal(t.claude.length, 2, 'limite 2/dia da Maria');
    assert.match(t.sent.at(-1).text, /Limite de 2 perguntas/);
    await t.a.onEvent(inbound(BIA, 'minha primeira'));
    assert.equal(t.claude.length, 3, 'a Bia não é afetada pelo limite da Maria');

    const r = montar({ maxPerDay: 100 });
    r.portal.estado[BIA] = 'ok';
    for (let i = 0; i < BURST_MAX + 3; i++) { r.tick(2000); await r.a.onEvent(inbound(MARIA, `p${i}`)); }
    const pausas = r.sent.filter((s) => /Pausei/.test(s.text));
    assert.equal(pausas.length, 1);
    assert.equal(pausas[0].number, MARIA);
    await r.a.onEvent(inbound(BIA, 'oi'));
    assert.equal(r.sent.at(-1).number, BIA);
    assert.doesNotMatch(r.sent.at(-1).text, /Pausei/, 'a pausa da Maria não para a Bia');
}

// 8) token novo (entrou de novo / trocou de empresa): reescreve a configuração e não retoma a conversa antiga
{
    const t = montar();
    await t.a.onEvent(inbound(MARIA, 'a'));
    t.portal.tokens[MARIA] = 'smcp_maria2';
    t.tick(GATE_CACHE_MS + 1);
    await t.a.onEvent(inbound(MARIA, 'b'));
    assert.equal(t.claude.at(-1).auth, 'Bearer smcp_maria2');
    assert.ok(!t.claude.at(-1).args.includes('--resume'), 'sessão do token antigo não é retomada');
}

// 9) o eco das próprias respostas nunca vira pergunta (sem loop)
{
    const t = montar();
    await t.a.onEvent(inbound(MARIA));
    const id = 'R1';
    await t.a.onEvent({ event: 'messages.upsert', data: { key: { id, fromMe: false, remoteJid: `${MARIA}@s.whatsapp.net` }, message: { conversation: 'x' } } });
    assert.equal(t.claude.length, 1);
}

// 10) modo pessoal: sem login do Sankhya no prazo manda o link; portal fora não libera
{
    const OWNER = '5511912345678';
    const link = { instance: 'snkia-teste01', ownerNumber: OWNER, token: 'smcp_pessoal', clientId: 'z', empresa: 'Zapi' };
    const sent = []; let calls = 0; let resp = { state: 'login', url: 'https://portal/?entrar=P1', empresas: ['Zapi'], minutes: 60 };
    const dataDir = mkdtempSync(path.join(tmpdir(), 'wa-pes-'));
    const a = createAssistant(link, { evolution: { sendText: async (i, n, t) => { sent.push({ n, t }); return {}; }, presence: async () => ({}) },
        runClaude: async () => { calls++; return { result: 'ok', session_id: 'S' }; }, log: () => {}, dataDir, mcpUrl: 'u',
        sender: async (q) => { assert.equal(q.instance, link.instance); assert.equal(q.phone, OWNER); if (resp === 'fora') throw new Error('x'); return resp; } });
    const own = (text, id) => ({ event: 'messages.upsert', data: { key: { id, fromMe: true, remoteJid: `${OWNER}@s.whatsapp.net` }, message: { conversation: text } } });
    await a.onEvent(own('saldo?', 'P1'));
    assert.equal(calls, 0);
    assert.match(sent[0].t, /entrar=P1/);
    await a.onEvent(own('saldo?', 'P2'));
    assert.equal(sent.length, 1, 'não repete o mesmo link em seguida');
    resp = 'fora';
    await a.onEvent(own('saldo?', 'P3'));
    assert.equal(calls, 0, 'portal fora: não consulta o ERP');
    resp = { state: 'ok', token: 'smcp_pessoal' };
    await a.onEvent(own('saldo?', 'P4'));
    assert.equal(calls, 1);
    resp = { state: 'ignore', reason: 'nao-e-o-dono' };
    const n = sent.length;
    await a.onEvent(own('saldo?', 'P5'));
    assert.equal(calls, 1);
    assert.equal(sent.length, n, 'ignorado: silêncio');
    assert.throws(() => createAssistant(link, { evolution: {}, runClaude: async () => ({}), log: () => {}, dataDir, mcpUrl: 'u' }), /sender/);
}

// 11) gerente: liga número da empresa junto com os pessoais; tira quando sai do portal; não deixa
//     um "número" sequestrar a instância de um vínculo pessoal
{
    let numeros = [NUM];
    const pessoais = [{ instance: 'snkia-abc123', ownerNumber: '5511912345678', token: 'smcp_x' }];
    const opened = []; const made = [];
    const m = createLinkManager({
        fetchLinks: async () => pessoais,
        fetchNumbers: async () => numeros,
        connect: (instance) => { opened.push(instance); return { close() {} }; },
        makeAssistant: (l) => { made.push(['pessoal', l.instance]); return { onEvent() {} }; },
        makeCompany: (n) => { made.push(['empresa', n.instance]); return { onEvent() {} }; },
        log: () => {},
    });
    await m.sync();
    assert.deepEqual(made, [['pessoal', 'snkia-abc123'], ['empresa', NUM.instance]]);
    await m.sync();
    assert.equal(opened.length, 2, 'sem mudança, não reconecta');
    numeros = [];
    await m.sync();
    assert.equal(m.size, 1);
    assert.ok(!m.has(NUM.instance));
}

// 12) erro do Claude (ex.: credencial revogada, 08/12): a pessoa recebe aviso curto, nunca o texto técnico
{
    const revogado = { result: 'Failed to authenticate: OAuth token revoked. Please log in again or contact your administrator.', is_error: true, session_id: 'S' };
    const sent = []; const logs = [];
    const dataDir = mkdtempSync(path.join(tmpdir(), 'wa-err-'));
    const a = createCompanyAssistant(NUM, { evolution: { sendText: async (i, n, t) => { sent.push(t); return {}; }, presence: async () => ({}) },
        runClaude: async () => revogado, log: (m, x) => logs.push({ m, ...x }), dataDir, mcpUrl: 'u',
        sender: async () => ({ state: 'ok', token: 'smcp_m', clientId: 'z', empresa: 'Zapi', ownerName: 'M' }) });
    await a.onEvent(inbound(MARIA));
    assert.equal(sent.length, 1);
    assert.doesNotMatch(sent[0], /OAuth|token|authenticate|administrator/i);
    assert.match(sent[0], /indisponível/);
    assert.ok(logs.some((l) => l.m === 'erro do claude' && l.motivo === 'credencial-do-claude'));

    const OWNER = '5511912345678';
    const sentP = [];
    const p = createAssistant({ instance: 'snkia-teste02', ownerNumber: OWNER, token: 'smcp_p' }, {
        evolution: { sendText: async (i, n, t) => { sentP.push(t); return {}; }, presence: async () => ({}) },
        runClaude: async () => revogado, log: () => {}, dataDir, mcpUrl: 'u', sender: async () => ({ state: 'ok' }) });
    await p.onEvent({ event: 'messages.upsert', data: { key: { id: 'E1', fromMe: true, remoteJid: `${OWNER}@s.whatsapp.net` }, message: { conversation: 'oi' } } });
    assert.equal(sentP.length, 1);
    assert.doesNotMatch(sentP[0], /OAuth|token|authenticate/i);
}

// 13) data de hoje no horário de Brasília (o servidor roda em UTC): 08/12 02:37 UTC ainda é 07/12 em Brasília
{
    const { nowText, systemPrompt } = await import('../whatsapp/src/claude.js');
    const t = new Date('2026-12-08T02:37:00Z');
    assert.equal(nowText(t), 'segunda-feira, 07/12/2026, 23:37');
    assert.match(systemPrompt({ empresa: 'Zapi' }, t), /Agora é segunda-feira, 07\/12\/2026, 23:37 \(horário de Brasília\)/);
    assert.equal(nowText(new Date('2026-12-08T03:00:00Z')), 'terça-feira, 08/12/2026, 00:00');
    // o número da empresa manda a data do relógio do serviço em cada pergunta
    const dataDir = mkdtempSync(path.join(tmpdir(), 'wa-data-'));
    const prompts = [];
    const relogio = new Date('2027-03-01T02:10:00Z'); // longe do relógio real: prova que vem do relógio do serviço
    const a = createCompanyAssistant(NUM, { evolution: { sendText: async () => ({}), presence: async () => ({}) },
        runClaude: async (args) => { prompts.push(args[args.indexOf('--system-prompt') + 1]); return { result: 'ok', session_id: 'S' }; },
        log: () => {}, dataDir, mcpUrl: 'u', now: () => relogio.getTime(),
        sender: async () => ({ state: 'ok', token: 'smcp_m', clientId: 'z', empresa: 'Zapi', ownerName: 'M' }) });
    await a.onEvent(inbound(MARIA));
    assert.match(prompts[0], /domingo, 28\/02\/2027, 23:10/);
}

console.log('whatsapp-company: ok');
