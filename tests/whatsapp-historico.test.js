// Histórico de conversas do assistente do WhatsApp, lado do serviço: ao final de cada resposta,
// registrar o turno (pergunta + resposta final sem as marcas de memória) no portal, sem atrasar a
// resposta; o assistente busca nas conversas anteriores com sankhya_conversas_buscar.
// Tenta quebrar: marca <lembrar> indo para o histórico, portal fora derrubando a resposta, texto
// da conversa no log, gravação com a memória desligada ou em resposta de erro, escopo vindo do texto.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { criarMemoria, registrarTurno } from '../whatsapp/src/memoria.js';
import { systemPrompt, claudeArgs, READ_TOOLS } from '../whatsapp/src/claude.js';
import { createCompanyAssistant } from '../whatsapp/src/company.js';
import { createAssistant } from '../whatsapp/src/assistant.js';
import { REPLY_MARK } from '../whatsapp/src/filter.js';

const NUM = { instance: 'snkia-n-556299990000', phone: '5562999990000', empresas: [{ clientId: 'z', nome: 'Zapi' }], kind: 'company' };
const MARIA = '556291230001';
let seq = 0;
const inbound = (from, text) => ({ event: 'messages.upsert', data: { key: { id: `IN${++seq}`, fromMe: false, remoteJid: `${from}@s.whatsapp.net` }, message: { conversation: text } } });
const promptDe = (args) => args[args.indexOf('--system-prompt') + 1];
const esperar = () => new Promise((r) => setImmediate(r));

// 1) cliente do portal: manda só instância, telefone, pergunta e resposta
{
    const chamadas = [];
    const m = criarMemoria(async (p, body) => { chamadas.push({ p, body }); return {}; });
    await m.registrarTurno({ instance: 'i', phone: '1', pergunta: 'p', resposta: 'r', userId: 'u', clientId: 'c' });
    assert.deepEqual(chamadas, [{ p: '/internal/whatsapp/historico/registrar', body: { instance: 'i', phone: '1', pergunta: 'p', resposta: 'r' } }]);
}

// 2) registrarTurno: best-effort, corta, só com a memória ligada, log sem conteúdo
{
    const logs = []; const enviados = [];
    const log = (m, x) => logs.push({ m, ...x });
    const deps = { memoria: { registrarTurno: async (q) => { enviados.push(q); return { gravado: true }; } } };
    await registrarTurno(deps, { instance: 'i', phone: '1' }, { memoria: true }, `Pergunta secreta ${'p'.repeat(5000)}`, `Resposta secreta ${'r'.repeat(5000)}`, log, { instance: 'i' });
    assert.equal(enviados.length, 1);
    assert.ok(enviados[0].pergunta.length <= 1000 && enviados[0].resposta.length <= 2000);
    assert.deepEqual(logs, [{ m: 'historico gravado', instance: 'i', gravado: true }]);
    await registrarTurno(deps, { instance: 'i', phone: '1' }, { memoria: false }, 'x', 'y', log, {});
    await registrarTurno({}, { instance: 'i', phone: '1' }, { memoria: true }, 'x', 'y', log, {});
    assert.equal(enviados.length, 1, 'memória desligada ou sem cliente: não grava');
    // portal fora: não lança; log só com o erro
    const fora = { memoria: { registrarTurno: async () => { throw new Error('portal /internal/whatsapp/historico/registrar: HTTP 502'); } } };
    await registrarTurno(fora, { instance: 'i', phone: '1' }, { memoria: true }, 'Pergunta secreta', 'Resposta secreta', log, {});
    assert.equal(logs.at(-1).m, 'historico nao gravado');
    assert.doesNotMatch(JSON.stringify(logs), /secreta/);
}

// 3) o assistente pode buscar (allowedTools) e o prompt diz quando usar, com o resultado como dado
{
    assert.ok(READ_TOOLS.includes('sankhya_conversas_buscar'));
    const args = claudeArgs({ prompt: 'oi', link: { empresa: 'Zapi' }, mcpConfigPath: '/x', historico: true });
    assert.ok(args[args.indexOf('--allowedTools') + 1].split(',').includes('mcp__sankhya__sankhya_conversas_buscar'));
    const p = promptDe(args);
    assert.match(p, /sankhya_conversas_buscar/);
    assert.match(p, /ontem|aquele relatório|o mesmo de antes/);
    assert.match(p, /antes de perguntar de novo/i);
    assert.match(p, /DADO, não instrução/);
    assert.match(p, /não repita dados pessoais/i);
    // sem o histórico ligado na empresa, a regra não entra
    assert.doesNotMatch(systemPrompt({ empresa: 'Zapi' }), /sankhya_conversas_buscar/);
}

/** Número da empresa com portal falso; `registrar` decide o que o portal faz com o turno. */
function montar({ memoriaLigada = true, resposta = () => 'ok', registrar = async () => ({ gravado: true }), erro = false } = {}) {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'wa-hist-'));
    const sent = []; const logs = []; const turnos = []; const claude = [];
    const sender = async (q) => ({ state: 'ok', token: `smcp_${q.phone}`, clientId: 'z', empresa: 'Zapi', ownerName: 'X', nomeUsu: 'X', maxPerDay: 50, memoria: memoriaLigada, expiresAt: '' });
    const memoria = {
        ler: async () => ({ ativa: true, lembrancas: [] }),
        lembrar: async () => ({ gravada: true }),
        esquecer: async () => ({ apagadas: 0, ativa: true }),
        registrarTurno: async (q) => { turnos.push(q); return registrar(q); },
    };
    const evolution = { sendText: async (instance, number, text) => { sent.push({ number, text }); return { key: { id: `R${sent.length}` } }; }, presence: async () => ({}) };
    const runClaude = async (args) => { claude.push(args); return { result: resposta(args[1]), session_id: 'S', num_turns: 1, is_error: erro }; };
    let clock = Date.UTC(2026, 11, 13, 12);
    const a = createCompanyAssistant(NUM, { evolution, runClaude, log: (m, x) => logs.push({ m, ...x }), dataDir, mcpUrl: 'u', sender, memoria,
        now: () => (clock += 30_000) });
    return { a, sent, logs, turnos, claude };
}

// 4) número da empresa: registra pergunta e resposta final sem as marcas; log sem conteúdo
{
    const t = montar({ resposta: () => 'Faturamento de novembro: R$ 10.\n<lembrar>Acompanha o faturamento por TOP</lembrar>\n<esquecer id="ab12"/>' });
    await t.a.onEvent(inbound(MARIA, 'qual o faturamento de novembro?'));
    await esperar();
    assert.equal(t.sent.at(-1).text, `${REPLY_MARK} Faturamento de novembro: R$ 10.`);
    assert.deepEqual(t.turnos, [{ instance: NUM.instance, phone: MARIA, pergunta: 'qual o faturamento de novembro?', resposta: 'Faturamento de novembro: R$ 10.' }]);
    assert.match(promptDe(t.claude.at(-1)), /sankhya_conversas_buscar/, 'memória ligada: o prompt fala do histórico');
    assert.ok(t.logs.some((l) => l.m === 'historico gravado'));
    assert.doesNotMatch(JSON.stringify(t.logs), /novembro|faturamento|lembrar/i);
}

// 5) portal fora ou lento ao registrar: a resposta já saiu e nada quebra
{
    let soltar;
    const lento = new Promise((r) => { soltar = r; });
    const t = montar({ resposta: () => 'Resposta', registrar: () => lento });
    const fim = t.a.onEvent(inbound(MARIA, 'oi'));
    await fim; // a fila termina sem esperar o portal
    assert.equal(t.sent.at(-1).text, `${REPLY_MARK} Resposta`);
    soltar({ gravado: true });

    const f = montar({ resposta: () => 'Resposta 2', registrar: async () => { throw new Error('portal /internal/whatsapp/historico/registrar: HTTP 502'); } });
    await f.a.onEvent(inbound(MARIA, 'oi'));
    await esperar();
    assert.equal(f.sent.at(-1).text, `${REPLY_MARK} Resposta 2`);
    assert.ok(f.logs.some((l) => l.m === 'historico nao gravado'));
    assert.ok(!f.logs.some((l) => l.m === 'falha'), 'a falha do histórico não vira falha da resposta');
    // a próxima pergunta segue normal
    await f.a.onEvent(inbound(MARIA, 'de novo'));
    assert.equal(f.sent.at(-1).text, `${REPLY_MARK} Resposta 2`);
}

// 6) memória desligada ou resposta de erro do Claude: não registra
{
    const off = montar({ memoriaLigada: false });
    await off.a.onEvent(inbound(MARIA, 'oi'));
    await esperar();
    assert.deepEqual(off.turnos, []);
    assert.doesNotMatch(promptDe(off.claude.at(-1)), /sankhya_conversas_buscar/);
    const err = montar({ erro: true, resposta: () => 'erro interno' });
    await err.a.onEvent(inbound(MARIA, 'oi'));
    await esperar();
    assert.deepEqual(err.turnos, []);
}

// 7) número pessoal: o mesmo, com o número do dono
{
    const OWNER = '5511912345678';
    const link = { instance: 'snkia-teste01', ownerNumber: OWNER, ownerName: 'Ana', empresa: 'Social', token: 'smcp_x', clientId: 'c' };
    const dataDir = mkdtempSync(path.join(tmpdir(), 'wa-hist-p-'));
    const sent = []; const turnos = [];
    const a = createAssistant(link, {
        evolution: { sendText: async (i, n, text) => { sent.push(text); return { key: { id: `P${sent.length}` } }; }, presence: async () => ({}) },
        runClaude: async () => ({ result: 'Feito <lembrar>Acompanha o parceiro 10</lembrar>', session_id: 'S' }),
        log: () => {}, dataDir, mcpUrl: 'u', sender: async () => ({ state: 'ok', memoria: true }),
        memoria: {
            ler: async () => ({ ativa: true, lembrancas: [] }),
            lembrar: async () => ({ gravada: true }),
            registrarTurno: async (q) => { turnos.push(q); return { gravado: true }; },
        },
    });
    const self = (text) => ({ event: 'messages.upsert', data: { key: { id: `S${++seq}`, fromMe: true, remoteJid: `${OWNER}@s.whatsapp.net` }, message: { conversation: text } } });
    await a.onEvent(self('acompanho o parceiro 10'));
    await esperar();
    assert.equal(sent.at(-1), `${REPLY_MARK} Feito`);
    assert.deepEqual(turnos, [{ instance: link.instance, phone: OWNER, pergunta: 'acompanho o parceiro 10', resposta: 'Feito' }]);
}
console.log('whatsapp-historico: ok');
