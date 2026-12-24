// Log persistente do assistente do WhatsApp: além do stdout (que some quando o container é
// recriado no deploy), cada linha de log vai para um arquivo JSONL diário num volume.
// Tenta quebrar: texto da mensagem indo para o arquivo, disco cheio/sem permissão derrubando o
// serviço, arquivo crescendo sem limite num dia de rajada, arquivos velhos acumulando para sempre.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { criarLog, configDoLog } from '../whatsapp/src/logarquivo.js';
import { createCompanyAssistant } from '../whatsapp/src/company.js';
import { createAssistant } from '../whatsapp/src/assistant.js';

const novaPasta = () => mkdtempSync(path.join(tmpdir(), 'wa-log-'));
const linhas = (arq) => readFileSync(arq, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const consoleMudo = () => { const saida = []; return { saida, console: { log: (s) => saida.push(s), error: (s) => saida.push(s) } }; };

// 1) configuração: padrões e variáveis de ambiente
{
    assert.deepEqual(configDoLog({}), { dir: '/app/var/logs', retencaoDias: 30, maxBytesDia: 50 * 1024 * 1024 });
    assert.deepEqual(configDoLog({ WA_LOG_DIR: '/x', WA_LOG_RETENTION_DAYS: '7', WA_LOG_MAX_MB: '5' }),
        { dir: '/x', retencaoDias: 7, maxBytesDia: 5 * 1024 * 1024 });
    assert.equal(configDoLog({ WA_LOG_RETENTION_DAYS: 'lixo' }).retencaoDias, 30);
}

// 2) a mesma linha vai para o console e para o arquivo do dia (JSONL), na ordem
{
    const dir = novaPasta();
    let agora = new Date('2026-12-18T10:00:00.000Z');
    const { saida, console } = consoleMudo();
    const log = criarLog({ dir, now: () => agora, console });
    log('websocket conectado', { instance: 'snkia-n-556299990000' });
    log('midia: desligada');
    await log.drain();
    assert.equal(saida[0], '2026-12-18T10:00:00.000Z websocket conectado {"instance":"snkia-n-556299990000"}');
    assert.equal(saida[1], '2026-12-18T10:00:00.000Z midia: desligada');
    const arq = path.join(dir, 'whatsapp-2026-12-18.jsonl');
    assert.deepEqual(linhas(arq), [
        { at: '2026-12-18T10:00:00.000Z', msg: 'websocket conectado', extra: { instance: 'snkia-n-556299990000' } },
        { at: '2026-12-18T10:00:00.000Z', msg: 'midia: desligada' },
    ]);
    // virou o dia: arquivo novo
    agora = new Date('2026-12-19T00:00:01.000Z');
    log('pergunta', { chars: 10 });
    await log.drain();
    assert.deepEqual(linhas(path.join(dir, 'whatsapp-2026-12-19.jsonl')).map((l) => l.msg), ['pergunta']);
    assert.equal(linhas(arq).length, 2);
}

// 3) reinício no mesmo dia (deploy): acrescenta ao arquivo existente, não sobrescreve
{
    const dir = novaPasta();
    const now = () => new Date('2026-12-18T10:00:00.000Z');
    const a = criarLog({ dir, now, console: consoleMudo().console });
    a('antes do deploy');
    await a.drain();
    const b = criarLog({ dir, now, console: consoleMudo().console });
    b('depois do deploy');
    await b.drain();
    assert.deepEqual(linhas(path.join(dir, 'whatsapp-2026-12-18.jsonl')).map((l) => l.msg), ['antes do deploy', 'depois do deploy']);
}

// 4) limite por dia: ao passar, grava UMA linha de aviso e para naquele dia; no dia seguinte volta
{
    const dir = novaPasta();
    let agora = new Date('2026-12-18T10:00:00.000Z');
    const { saida, console } = consoleMudo();
    const log = criarLog({ dir, now: () => agora, console, maxBytesDia: 1000 });
    for (let i = 0; i < 100; i++) log('resposta', { i, ms: 1234, turnos: 3 });
    await log.drain();
    const arq = path.join(dir, 'whatsapp-2026-12-18.jsonl');
    const ls = linhas(arq);
    const avisos = ls.filter((l) => l.msg === 'log: limite diario atingido, parando de gravar hoje');
    assert.equal(avisos.length, 1);
    assert.equal(ls.at(-1).msg, avisos[0].msg);
    assert.equal(avisos[0].extra.limiteBytes, 1000);
    assert.ok(readFileSync(arq).length <= 1000 + 300, 'o arquivo para perto do limite');
    // o console continua recebendo tudo
    assert.equal(saida.filter((s) => s.includes(' resposta ')).length, 100);
    // depois de reiniciar no mesmo dia, continua parado (o tamanho vem do disco)
    const outro = criarLog({ dir, now: () => agora, console, maxBytesDia: 1000 });
    outro('resposta', { i: 999 });
    await outro.drain();
    assert.equal(linhas(arq).length, ls.length);
    agora = new Date('2026-12-19T08:00:00.000Z');
    log('resposta', { i: 1000 });
    await log.drain();
    assert.deepEqual(linhas(path.join(dir, 'whatsapp-2026-12-19.jsonl')).map((l) => l.extra.i), [1000]);
}

// 5) retenção: apaga arquivos do log com mais de N dias (pelo nome), não toca em outros arquivos
{
    const dir = novaPasta();
    for (const d of ['2026-10-01', '2026-11-17', '2026-11-18', '2026-12-17']) writeFileSync(path.join(dir, `whatsapp-${d}.jsonl`), '{}\n');
    writeFileSync(path.join(dir, 'outra-coisa.txt'), 'x');
    const log = criarLog({ dir, now: () => new Date('2026-12-18T10:00:00.000Z'), console: consoleMudo().console, retencaoDias: 30 });
    log('subiu');
    await log.drain();
    assert.deepEqual(readdirSync(dir).sort(), ['outra-coisa.txt', 'whatsapp-2026-11-18.jsonl', 'whatsapp-2026-12-17.jsonl', 'whatsapp-2026-12-18.jsonl']);
}

// 6) falha de disco nunca derruba o serviço (pasta sem permissão / caminho impossível)
{
    const base = novaPasta();
    writeFileSync(path.join(base, 'arquivo'), 'x');
    const { saida, console } = consoleMudo();
    const log = criarLog({ dir: path.join(base, 'arquivo', 'logs'), now: () => new Date('2026-12-18T10:00:00.000Z'), console });
    assert.doesNotThrow(() => { for (let i = 0; i < 5; i++) log('pergunta', { chars: 3 }); });
    await log.drain();
    // avisa no console uma vez só, sem inundar
    assert.equal(saida.filter((s) => s.includes('log em arquivo indisponivel')).length, 1);
    assert.equal(saida.filter((s) => s.includes(' pergunta ')).length, 5);
    if (process.getuid?.() !== 0) {
        const ro = path.join(base, 'ro');
        mkdirSync(ro);
        chmodSync(ro, 0o500);
        const l2 = criarLog({ dir: ro, now: () => new Date('2026-12-18T10:00:00.000Z'), console: consoleMudo().console });
        assert.doesNotThrow(() => l2('x'));
        await l2.drain();
        assert.equal(existsSync(path.join(ro, 'whatsapp-2026-12-18.jsonl')), false);
    }
}

// 7) escrita assíncrona: log() não espera o disco e a fila tem teto (não come a memória)
{
    const dir = novaPasta();
    const { console } = consoleMudo();
    const log = criarLog({ dir, now: () => new Date('2026-12-18T10:00:00.000Z'), console, maxPendentes: 50 });
    const r = log('x');
    assert.equal(r, undefined);
    for (let i = 0; i < 500; i++) log('rajada', { i });
    await log.drain();
    const ls = linhas(path.join(dir, 'whatsapp-2026-12-18.jsonl'));
    assert.ok(ls.length < 501, 'parte da rajada foi descartada');
    assert.ok(ls.some((l) => l.msg === 'log: linhas descartadas (fila cheia)'), 'o descarte fica registrado');
}

// 8) defesa: campos com cara de conteúdo nunca vão para o arquivo (nem para o console)
{
    const dir = novaPasta();
    const { saida, console } = consoleMudo();
    const log = criarLog({ dir, now: () => new Date('2026-12-18T10:00:00.000Z'), console });
    log('teste', { instance: 'i', text: 'SEGREDO1', texto: 'SEGREDO2', pergunta: 'SEGREDO3', resposta: 'SEGREDO4', mensagem: 'SEGREDO5', caption: 'SEGREDO6', transcricao: 'SEGREDO7', conversation: 'SEGREDO8' });
    await log.drain();
    const bruto = readFileSync(path.join(dir, 'whatsapp-2026-12-18.jsonl'), 'utf8');
    assert.ok(!/SEGREDO/.test(bruto), bruto);
    assert.ok(!saida.some((s) => /SEGREDO/.test(s)));
    assert.deepEqual(JSON.parse(bruto).extra, { instance: 'i' });
}

// 9) ponta a ponta: uma conversa inteira (número da empresa e chat consigo mesmo) não deixa
//    texto da pergunta nem da resposta no arquivo de log
{
    const dir = novaPasta();
    const log = criarLog({ dir, now: () => new Date('2026-12-18T10:00:00.000Z'), console: consoleMudo().console });
    const PERGUNTA = 'qual o saldo do cliente PERGUNTA-SIGILOSA-123';
    const RESPOSTA = 'O saldo é RESPOSTA-SIGILOSA-456';
    const evolution = { sendText: async () => ({ key: { id: 'OUT1' } }), presence: async () => ({}) };
    const runClaude = async () => ({ result: RESPOSTA, num_turns: 1, session_id: 's1', is_error: false });
    const NUM = { instance: 'snkia-n-556299990000', phone: '5562999990000', empresas: [{ clientId: 'z', nome: 'Zapi' }], kind: 'company' };
    const sender = async (q) => ({ state: 'ok', token: `smcp_${q.phone}`, clientId: 'z', empresa: 'Zapi', ownerName: 'X', nomeUsu: 'X', maxPerDay: 50, memoria: false, expiresAt: '' });
    const company = createCompanyAssistant(NUM, { evolution, runClaude, log, dataDir: novaPasta(), mcpUrl: 'http://mcp', sender });
    await company.onEvent({ event: 'messages.upsert', data: { key: { id: 'IN1', fromMe: false, remoteJid: '556291230001@s.whatsapp.net' }, message: { conversation: PERGUNTA } } });
    const OWNER = '5511912345678';
    const link = { instance: 'snkia-teste01', ownerNumber: OWNER, ownerName: 'Ana', empresa: 'Social', clientId: 'z', token: 'smcp_y' };
    const pessoal = createAssistant(link, { evolution, runClaude, log, dataDir: novaPasta(), mcpUrl: 'http://mcp', sender: async () => ({ state: 'ok' }) });
    await pessoal.onEvent({ event: 'messages.upsert', data: { key: { id: 'IN2', fromMe: true, remoteJid: `${OWNER}@s.whatsapp.net` }, message: { conversation: PERGUNTA } } });
    await new Promise((r) => setTimeout(r, 50));
    await log.drain();
    const arq = path.join(dir, 'whatsapp-2026-12-18.jsonl');
    const ls = existsSync(arq) ? linhas(arq) : [];
    assert.equal(ls.filter((l) => l.msg === 'resposta').length, 2, 'as duas conversas foram registradas');
    assert.ok(!readFileSync(arq, 'utf8').includes('SIGILOSA'));
}

// as medidas da conversa precisam sobreviver ao filtro de conteúdo (24/12: "pergunta" sumia e a meta passava sem dado)
{
    const { medidas } = await import('../whatsapp/src/company.js');
    const linhas = []; const saida = { log: (...a) => linhas.push(a.join(' ')), warn() {}, error() {} };
    const { mkdtempSync, readdirSync, readFileSync } = await import('node:fs'); const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'wa-medidas-')); const log = criarLog({ dir, console: saida });
    log('resposta', medidas('Total por TIPMOV. Quer ver por dia?')); await log.drain();
    const { extra } = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]), 'utf8').trim());
    assert.deepEqual(extra, { chars: 35, terminaPerguntando: true, codigo: true });
}
console.log('whatsapp-logarquivo: ok');
