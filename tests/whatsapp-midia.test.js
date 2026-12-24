// Áudio, vídeo e imagem no número da empresa do WhatsApp.
// Tenta quebrar: mídia ignorada em silêncio, áudio longo travando o servidor, arquivo temporário
// esquecido no disco, transcrição indo para o log, imagem com metadados (localização), pergunta
// de áudio sem conferência, falha de transcrição sem resposta, duas transcrições ao mesmo tempo.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { classifyIncoming, textOf } from '../whatsapp/src/filter.js';
import { midiaDe, recusaDaMidia, limparTranscricao, criarProcessadorDeMidia, perguntaDaMidia, ecoDaFala, executar,
    MAX_SEGUNDOS, MAX_BYTES } from '../whatsapp/src/midia.js';
import { claudeArgs, entradaDoClaude, resultadoDoClaude, runClaude } from '../whatsapp/src/claude.js';
import { chmodSync } from 'node:fs';
import { createCompanyAssistant, SEM_MIDIA_MSG } from '../whatsapp/src/company.js';
import { evolutionClient, bytesComoObjeto } from '../whatsapp/src/evolution.js';

const MARIA = '556291230001';
const NUM = { instance: 'snkia-n-556299990000', phone: '5562999990000', empresas: [{ clientId: 'z', nome: 'Zapi' }], kind: 'company' };
let seq = 0;
const recebida = (message, from = MARIA) => ({ event: 'messages.upsert',
    data: { key: { id: `M${++seq}`, fromMe: false, remoteJid: `${from}@s.whatsapp.net` }, message } });
const audio = (seconds = 8, extra = {}) => ({ audioMessage: { seconds, ptt: true, mimetype: 'audio/ogg; codecs=opus', fileLength: '30000', mediaKey: { 0: 1 }, ...extra } });

// 1) o que é mídia, inclusive embrulhada (mensagem temporária, visualização única)
{
    assert.deepEqual(midiaDe(audio(12)), { tipo: 'audio', segundos: 12, bytes: 30000 });
    assert.equal(midiaDe(audio({ low: 75, high: 0 })).segundos, 75, 'Long do protobuf');
    assert.deepEqual(midiaDe({ videoMessage: { seconds: 20, caption: ' olha isso ', fileLength: 100 } }), { tipo: 'video', segundos: 20, bytes: 100, legenda: 'olha isso' });
    assert.equal(midiaDe({ ptvMessage: { seconds: 5 } }).tipo, 'video', 'vídeo redondo');
    assert.deepEqual(midiaDe({ imageMessage: { caption: 'esse boleto' } }), { tipo: 'imagem', bytes: null, legenda: 'esse boleto' });
    assert.equal(midiaDe({ ephemeralMessage: { message: audio(3) } }).tipo, 'audio');
    assert.equal(midiaDe({ viewOnceMessageV2: { message: { imageMessage: {} } } }).tipo, 'imagem');
    assert.deepEqual(midiaDe({ documentMessage: { fileName: 'x.pdf' } }), { tipo: 'documento', arquivo: 'x.pdf', formato: 'pdf', bytes: null, legenda: null });
    assert.deepEqual(midiaDe({ stickerMessage: { isAnimated: true, fileLength: '9000' } }), { tipo: 'figurinha', animada: true, bytes: 9000 });
    assert.equal(midiaDe({ stickerMessage: {} }).animada, false);
    assert.equal(midiaDe({ protocolMessage: {} }), null);
    assert.equal(midiaDe(null), null);
    // texto de mensagem temporária (antes era ignorado)
    assert.equal(textOf({ ephemeralMessage: { message: { extendedTextMessage: { text: ' saldo ' } } } }), 'saldo');
}

// 2) filtro de entrada: mídia vira pergunta (com a mensagem original para baixar); o resto segue ignorado
{
    const ev = recebida(audio(9));
    const r = classifyIncoming(ev);
    assert.equal(r.phone, MARIA);
    assert.equal(r.text, '');
    assert.equal(r.midia.tipo, 'audio');
    assert.equal(r.data.key.id, ev.data.key.id);
    assert.ok(r.data.message.audioMessage.mediaKey, 'mensagem inteira para a Evolution baixar');
    assert.equal(classifyIncoming(recebida({ imageMessage: { caption: 'qual o valor?' } })).text, 'qual o valor?', 'legenda vira texto');
    assert.equal(classifyIncoming(recebida({ protocolMessage: {} })).skip, 'sem-texto');
    assert.equal(classifyIncoming(recebida({ reactionMessage: { text: '👍' } })).skip, 'sem-texto');
}

// 3) recusas antes de baixar
{
    assert.equal(recusaDaMidia({ tipo: 'audio', segundos: 30, bytes: 1000 }), null);
    assert.match(recusaDaMidia({ tipo: 'audio', segundos: MAX_SEGUNDOS + 1 }), /Áudio longo demais/);
    assert.match(recusaDaMidia({ tipo: 'video', segundos: 600 }), /Vídeo longo demais/);
    assert.match(recusaDaMidia({ tipo: 'imagem', bytes: MAX_BYTES + 1 }), /grande demais/);
    assert.match(recusaDaMidia({ tipo: 'outro', nome: 'contato' }), /não leio contato/);
    assert.equal(recusaDaMidia({ tipo: 'figurinha', bytes: 9000 }), null, 'figurinha não é recusada');
}

// 4) transcrição: limpa marcações que o whisper inventa em trecho sem fala
{
    assert.equal(limparTranscricao('  Qual o   saldo\n do cliente 10? '), 'Qual o saldo do cliente 10?');
    assert.equal(limparTranscricao(' [Música] '), '');
    assert.equal(limparTranscricao('(música de fundo)'), '');
    assert.equal(limparTranscricao('Legendas pela comunidade Amara.org'), '');
    assert.equal(limparTranscricao('[BLANK_AUDIO]  ...'), '');
    assert.equal(limparTranscricao('Obrigado.'), '', 'só "obrigado" em áudio vazio é alucinação comum');
    assert.equal(limparTranscricao('Obrigado, me manda o boleto'), 'Obrigado, me manda o boleto');
}

// 5) processador com programas falsos: argumentos, pasta temporária apagada, uma transcrição por vez
{
    const tmp = mkdtempSync(path.join(tmpdir(), 'wa-midia-'));
    const chamadas = [];
    let rodando = 0; let maxJunto = 0;
    const run = async (bin, args) => {
        chamadas.push({ bin, args });
        if (bin === 'ffmpeg') {
            const saida = args[args.length - 1];
            writeFileSync(saida, saida.endsWith('.jpg') ? Buffer.from('JPEGFALSO') : Buffer.from('WAV'));
            return '';
        }
        rodando++; maxJunto = Math.max(maxJunto, rodando);
        await new Promise((r) => setTimeout(r, 20));
        rodando--;
        return ' Qual é o saldo\n do cliente 10? ';
    };
    const pedidos = [];
    const evolution = { mediaBase64: async (instance, message) => { pedidos.push({ instance, message }); return { base64: Buffer.from('OGG').toString('base64') }; } };
    const p = criarProcessadorDeMidia({ evolution, whisperBin: '/opt/w/whisper-cli', whisperModel: '/opt/w/m.bin', threads: 2, tmpDir: tmp, run });
    const data = { key: { id: 'K1' }, message: audio(10) };

    const [a, b] = await Promise.all([p.processar('inst', data, { tipo: 'audio', segundos: 10 }), p.processar('inst', data, { tipo: 'audio', segundos: 10 })]);
    assert.deepEqual(a, { fala: 'Qual é o saldo do cliente 10?', imagens: [] });
    assert.equal(b.fala, a.fala);
    assert.equal(maxJunto, 1, 'uma transcrição por vez');
    assert.deepEqual(pedidos[0], { instance: 'inst', message: { key: { id: 'K1' }, message: data.message } });
    const w = chamadas.find((c) => c.bin === '/opt/w/whisper-cli');
    assert.deepEqual(w.args.slice(0, 6), ['-m', '/opt/w/m.bin', '-l', 'pt', '-t', '2']);
    const conv = chamadas.find((c) => c.bin === 'ffmpeg');
    assert.ok(conv.args.includes('16000') && conv.args.includes(String(MAX_SEGUNDOS)), 'converte para 16 kHz e corta em 2 min');
    assert.deepEqual(readdirSync(tmp), [], 'nada fica na pasta temporária');

    // imagem: reconvertida sem metadados, devolvida em base64
    chamadas.length = 0;
    const img = await p.processar('inst', { key: {}, message: { imageMessage: {} } }, { tipo: 'imagem' });
    assert.deepEqual(img, { fala: null, imagens: [{ media_type: 'image/jpeg', data: Buffer.from('JPEGFALSO').toString('base64') }] });
    assert.ok(chamadas[0].args.includes('-map_metadata'), 'remove metadados (localização)');
    assert.ok(!chamadas.some((c) => c.bin.includes('whisper')), 'imagem não passa pelo whisper');

    // vídeo: quadro do meio + fala
    chamadas.length = 0;
    const vid = await p.processar('inst', { key: {}, message: { videoMessage: {} } }, { tipo: 'video', segundos: 30 });
    assert.equal(vid.fala, 'Qual é o saldo do cliente 10?');
    assert.equal(vid.imagens.length, 1);
    const quadro = chamadas.find((c) => c.args[c.args.length - 1].endsWith('.jpg'));
    assert.equal(quadro.args[quadro.args.indexOf('-ss') + 1], '15', 'quadro do meio do vídeo');

    // vídeo sem áudio: sem fala, mas com quadro
    const semAudio = criarProcessadorDeMidia({ evolution, whisperBin: 'w', whisperModel: 'm', tmpDir: tmp,
        run: async (bin, args) => {
            const saida = args[args.length - 1];
            if (saida.endsWith('.wav')) throw new Error('ffmpeg saiu com 1: Output file #0 does not contain any stream');
            writeFileSync(saida, 'J'); return '';
        } });
    assert.deepEqual((await semAudio.processar('inst', { key: {}, message: {} }, { tipo: 'video', segundos: 4 })).fala, '');

    // figurinha estática: direto para JPEG; animada: o ffmpeg falha e o webpmux tira o primeiro quadro
    chamadas.length = 0;
    const fig = await p.processar('inst', { key: {}, message: { stickerMessage: {} } }, { tipo: 'figurinha' });
    assert.equal(fig.imagens.length, 1);
    assert.ok(!chamadas.some((c) => c.bin === 'webpmux'));
    const animadas = [];
    const pAnim = criarProcessadorDeMidia({ evolution, whisperBin: 'w', whisperModel: 'm', tmpDir: tmp,
        run: async (bin, args) => {
            animadas.push(bin);
            const saida = args[args.length - 1];
            if (bin === 'ffmpeg' && !args.some((a) => a.endsWith('quadro.webp'))) throw new Error('ffmpeg saiu com 1: image data not found');
            writeFileSync(saida, 'J'); return '';
        } });
    const anim = await pAnim.processar('inst', { key: {}, message: {} }, { tipo: 'figurinha', animada: true });
    assert.deepEqual(animadas, ['ffmpeg', 'webpmux', 'ffmpeg']);
    assert.equal(anim.imagens[0].data, Buffer.from('J').toString('base64'));
    // figurinha que nem o webpmux abre: erro do ffmpeg original
    const pRuim = criarProcessadorDeMidia({ evolution, whisperBin: 'w', whisperModel: 'm', tmpDir: tmp,
        run: async (bin) => { throw new Error(`${bin} saiu com 1`); } });
    await assert.rejects(pRuim.processar('inst', { key: {}, message: {} }, { tipo: 'figurinha' }), /ffmpeg saiu com 1/);

    // falhas: Evolution sem a mídia, whisper quebrando; a pasta temporária some mesmo assim
    const semMidia = criarProcessadorDeMidia({ evolution: { mediaBase64: async () => ({}) }, whisperBin: 'w', whisperModel: 'm', tmpDir: tmp, run });
    await assert.rejects(semMidia.processar('inst', data, { tipo: 'audio' }), /não devolveu a mídia/);
    const quebra = criarProcessadorDeMidia({ evolution, whisperBin: 'w', whisperModel: 'm', tmpDir: tmp,
        run: async (bin, args) => { if (bin === 'w') throw new Error('w saiu com 1'); writeFileSync(args[args.length - 1], 'x'); return ''; } });
    await assert.rejects(quebra.processar('inst', data, { tipo: 'audio' }), /saiu com 1/);
    // depois de uma falha a fila continua andando
    assert.equal((await p.processar('inst', data, { tipo: 'audio' })).fala, 'Qual é o saldo do cliente 10?');
    assert.deepEqual(readdirSync(tmp), [], 'nada fica na pasta temporária, nem depois de falha');
}

// 6) executar: sem shell, com prazo
{
    assert.equal((await executar('node', ['-e', 'process.stdout.write("ok")'])), 'ok');
    await assert.rejects(executar('node', ['-e', 'process.exit(3)']), /saiu com 3/);
    await assert.rejects(executar('node', ['-e', 'setTimeout(()=>{}, 5000)'], { timeoutMs: 200 }), /tempo esgotado/);
}

// 7) pergunta e eco
{
    assert.equal(perguntaDaMidia({ tipo: 'audio' }, { fala: 'saldo do cliente 10', imagens: [] }),
        '[Mensagem de voz, transcrita automaticamente: pode haver erros em nomes e números]\nFala: saldo do cliente 10');
    assert.match(perguntaDaMidia({ tipo: 'imagem', legenda: 'paga esse?' }, { fala: null, imagens: [{}] }), /Imagem enviada[\s\S]*Legenda: paga esse\?/);
    assert.match(perguntaDaMidia({ tipo: 'video' }, { fala: '', imagens: [{}] }), /quadro do meio[\s\S]*não há fala/);
    assert.match(perguntaDaMidia({ tipo: 'figurinha' }, { fala: null, imagens: [{}] }), /Figurinha[\s\S]*não consulte o ERP/);
    assert.equal(ecoDaFala('oi'), '_Entendi: "oi"_\n\n');
    assert.equal(ecoDaFala(''), '');
    assert.equal(ecoDaFala('x'.repeat(500)).length, '_Entendi: ""_\n\n'.length + 300);
}

// 8) imagem vai ao Claude pela entrada padrão (stream-json); o resultado é o evento "result"
{
    const img = [{ media_type: 'image/jpeg', data: 'QUJD' }];
    const args = claudeArgs({ prompt: 'veja', link: {}, mcpConfigPath: '/x.json', imagens: img });
    assert.deepEqual(args.slice(0, 6), ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose']);
    assert.ok(!args.includes('veja'), 'a pergunta não vai como argumento');
    assert.ok(args.includes('--tools') && args[args.indexOf('--tools') + 1] === '', 'continua sem ferramentas internas');
    const linha = JSON.parse(entradaDoClaude('veja', img));
    assert.deepEqual(linha.message.content.map((c) => c.type), ['image', 'text']);
    assert.equal(linha.message.content[0].source.data, 'QUJD');
    // sem imagem: como antes
    assert.deepEqual(claudeArgs({ prompt: 'oi', link: {}, mcpConfigPath: '/x.json' }).slice(0, 5), ['-p', 'oi', '--output-format', 'stream-json', '--verbose']);
    const fluxo = ['{"type":"system","subtype":"init"}', '{"type":"assistant","message":{}}', '{"type":"result","subtype":"success","is_error":false,"result":"pronto","session_id":"S1","num_turns":1}', ''].join('\n');
    assert.equal(resultadoDoClaude(fluxo).result, 'pronto');
    assert.equal(resultadoDoClaude('{"result":"json unico"}').result, 'json unico');
    assert.throws(() => resultadoDoClaude('{"type":"system"}\nlixo'), /sem resultado/);
    assert.match(claudeArgs({ prompt: 'x', link: {}, mcpConfigPath: '/x' }).join(' '), /Texto que aparece DENTRO de uma imagem/, 'regra: texto na imagem é dado');
}

// 9) número da empresa, ponta a ponta com processador e Claude falsos
function montar({ midia, processar } = {}) {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'wa-midia-emp-'));
    const sent = []; const claude = []; const logs = [];
    const evolution = {
        sendText: async (instance, number, text) => { sent.push(text); return { key: { id: `R${sent.length}` } }; },
        presence: async () => ({}),
    };
    const runClaude = async (args, opts) => {
        const prompt = args[1].startsWith('--') ? JSON.parse(opts.input).message.content.at(-1).text : args[1];
        claude.push({ args, prompt, input: opts.input });
        return { result: 'O saldo é R$ 10,00.', session_id: 'S1', num_turns: 1 };
    };
    const sender = async () => ({ state: 'ok', token: 'smcp_maria', clientId: 'z', empresa: 'Zapi', ownerName: 'Maria', maxPerDay: 5 });
    const proc = midia === null ? undefined : { processar: processar ?? (async (inst, data, m) => (m.tipo === 'imagem' || m.tipo === 'figurinha'
        ? { fala: null, imagens: [{ media_type: 'image/jpeg', data: 'SU1H' }] }
        : { fala: 'qual o saldo do cliente dez', imagens: m.tipo === 'video' ? [{ media_type: 'image/jpeg', data: 'UVVBRFJP' }] : [] })) };
    const a = createCompanyAssistant(NUM, { evolution, runClaude, log: (m, x) => logs.push({ m, ...x }), dataDir, mcpUrl: 'http://mcp/mcp',
        sender, midia: proc });
    const contagem = () => JSON.parse(readFileSync(path.join(dataDir, NUM.instance, MARIA, 'state.json'), 'utf8')).count;
    return { a, sent, claude, logs, contagem };
}
{
    // áudio: pergunta transcrita, resposta com o que foi entendido; a transcrição não vai para o log
    const t = montar();
    await t.a.onEvent(recebida(audio(8)));
    assert.equal(t.claude.length, 1);
    assert.match(t.claude[0].prompt, /Mensagem de voz[\s\S]*Fala: qual o saldo do cliente dez/);
    assert.equal(t.claude[0].input, null, 'áudio sem imagem: pergunta como argumento');
    assert.equal(t.sent.length, 1);
    assert.match(t.sent[0], /^🤖 _Entendi: "qual o saldo do cliente dez"_\n\nO saldo é R\$ 10,00\.$/);
    const m = t.logs.find((l) => l.m === 'midia');
    assert.equal(m.tipo, 'audio');
    assert.equal(m.falaChars, 'qual o saldo do cliente dez'.length, 'o tamanho da fala (métrica) sobrevive ao filtro de conteúdo');
    assert.ok(!JSON.stringify(t.logs).includes('saldo do cliente'), 'a fala não vai para o log');
    assert.equal(t.contagem(), 1, 'conta como pergunta');

    // imagem: vai como imagem ao Claude, sem eco
    await t.a.onEvent(recebida({ imageMessage: { caption: 'esse boleto está pago?' } }));
    const c = t.claude[1];
    assert.ok(c.args.includes('stream-json'));
    assert.deepEqual(JSON.parse(c.input).message.content.map((x) => x.type), ['image', 'text']);
    assert.match(c.prompt, /Imagem enviada[\s\S]*Legenda: esse boleto está pago\?/);
    assert.equal(t.sent[1], '🤖 O saldo é R$ 10,00.');

    // vídeo: quadro + fala, com eco
    await t.a.onEvent(recebida({ videoMessage: { seconds: 20 } }));
    assert.equal(JSON.parse(t.claude[2].input).message.content[0].source.data, 'UVVBRFJP');
    assert.match(t.sent[2], /^🤖 _Entendi:/);

    // figurinha: vai como imagem, sem eco, com a orientação de responder curto
    await t.a.onEvent(recebida({ stickerMessage: { isAnimated: true } }));
    assert.deepEqual(JSON.parse(t.claude[3].input).message.content.map((x) => x.type), ['image', 'text']);
    assert.match(t.claude[3].prompt, /Figurinha/);
    assert.equal(t.sent[3], '🤖 O saldo é R$ 10,00.');
}
{
    // sem whisper no servidor: responde que só lê texto (em vez de silêncio), sem chamar o Claude nem contar
    const t = montar({ midia: null });
    await t.a.onEvent(recebida(audio(5)));
    assert.deepEqual(t.sent, [`🤖 ${SEM_MIDIA_MSG}`]);
    assert.equal(t.claude.length, 0);
}
{
    // áudio longo e documento: recusa antes de baixar, sem contar a pergunta
    let baixou = 0;
    const t = montar({ processar: async () => { baixou++; return { fala: 'x', imagens: [] }; } });
    await t.a.onEvent(recebida(audio(MAX_SEGUNDOS + 30)));
    await t.a.onEvent(recebida({ documentMessage: { fileName: 'nota.docx' } }));
    assert.equal(baixou, 0);
    assert.equal(t.claude.length, 0);
    assert.match(t.sent[0], /Áudio longo demais/);
    assert.match(t.sent[1], /Não leio esse tipo de arquivo/);
    assert.ok(t.logs.some((l) => l.m === 'midia recusada' && l.tipo === 'documento'));
    const t3 = montar({ processar: async () => { throw new Error('ffmpeg saiu com 1'); } });
    await t3.a.onEvent(recebida({ stickerMessage: {} }));
    assert.match(t3.sent[0], /Não consegui abrir a figurinha/);
}
{
    // falha ao transcrever: a pessoa recebe aviso; áudio sem fala: não chama o Claude
    const t = montar({ processar: async () => { throw new Error('whisper saiu com 1'); } });
    await t.a.onEvent(recebida(audio(5)));
    assert.match(t.sent[0], /Não consegui ouvir o áudio/);
    assert.equal(t.claude.length, 0);
    assert.ok(t.logs.some((l) => l.m === 'midia falhou' && /whisper/.test(l.erro)));
    const t2 = montar({ processar: async () => ({ fala: '', imagens: [] }) });
    await t2.a.onEvent(recebida(audio(5)));
    assert.match(t2.sent[0], /Não ouvi fala nesse áudio/);
    assert.equal(t2.claude.length, 0);
}

// 10) integração real (só onde o whisper e o ffmpeg existem: dentro da imagem do WhatsApp)
if (process.env.WA_WHISPER_BIN && existsSync(process.env.WA_WHISPER_BIN) && process.env.WA_TESTE_AUDIO) {
    const tmp = mkdtempSync(path.join(tmpdir(), 'wa-midia-real-'));
    const b64 = readFileSync(process.env.WA_TESTE_AUDIO).toString('base64');
    const p = criarProcessadorDeMidia({ evolution: { mediaBase64: async () => ({ base64: b64 }) },
        whisperBin: process.env.WA_WHISPER_BIN, whisperModel: process.env.WA_WHISPER_MODEL, tmpDir: tmp });
    const t0 = Date.now();
    const r = await p.processar('inst', { key: {}, message: {} }, { tipo: 'audio', segundos: 22 });
    console.log(`  transcrição real em ${Date.now() - t0} ms: ${r.fala.slice(0, 120)}`);
    assert.match(r.fala, /saldo/i);
    for (const arq of ['fig.webp', 'fig-anim.webp']) {
        const caminho = path.join(path.dirname(process.env.WA_TESTE_AUDIO), arq);
        if (!existsSync(caminho)) continue;
        const pf = criarProcessadorDeMidia({ evolution: { mediaBase64: async () => ({ base64: readFileSync(caminho).toString('base64') }) },
            whisperBin: process.env.WA_WHISPER_BIN, whisperModel: process.env.WA_WHISPER_MODEL, tmpDir: tmp });
        const f = await pf.processar('inst', { key: {}, message: {} }, { tipo: 'figurinha' });
        const jpg = Buffer.from(f.imagens[0].data, 'base64');
        assert.equal(jpg.subarray(0, 2).toString('hex'), 'ffd8', `${arq} vira JPEG`);
        console.log(`  ${arq} -> JPEG de ${jpg.length} bytes`);
    }
    assert.deepEqual(readdirSync(tmp), []);
}

// 11) chave da mídia: chega como Buffer pelo WebSocket e precisa ir à Evolution como {"0":..,"1":..}
//     (em JSON o Buffer vira {"type":"Buffer","data":[...]} e a Evolution falha com "bad decrypt")
{
    const chave = Buffer.from([7, 200, 13]);
    assert.deepEqual(bytesComoObjeto(chave), { 0: 7, 1: 200, 2: 13 });
    assert.deepEqual(bytesComoObjeto(new Uint8Array([1, 2])), { 0: 1, 1: 2 });
    assert.deepEqual(bytesComoObjeto({ type: 'Buffer', data: [5, 6] }), { 0: 5, 1: 6 });
    assert.equal(bytesComoObjeto('base64=='), 'base64==');
    const corpos = [];
    const ev = evolutionClient({ baseUrl: 'http://evo', apiKey: 'k', fetchImpl: async (url, init) => {
        corpos.push({ url, body: JSON.parse(init.body) });
        return { ok: true, status: 200, text: async () => '{"base64":"QQ=="}' };
    } });
    const msg = { key: { id: 'K', fromMe: false }, message: { audioMessage: { mediaKey: chave, fileEncSha256: Buffer.from([9]), seconds: 3, url: 'https://mmg' } } };
    await ev.mediaBase64('snkia-n-1', msg);
    const enviado = corpos[0].body.message.message.audioMessage;
    assert.deepEqual(enviado.mediaKey, { 0: 7, 1: 200, 2: 13 });
    assert.deepEqual(enviado.fileEncSha256, { 0: 9 });
    assert.equal(enviado.seconds, 3);
    assert.equal(enviado.url, 'https://mmg');
    assert.ok(!JSON.stringify(corpos[0].body).includes('"type":"Buffer"'), 'nenhum Buffer em JSON cru');
    assert.equal(corpos[0].url, 'http://evo/chat/getBase64FromMediaMessage/snkia-n-1');
    // mesmo caminho que a mensagem faz de verdade: Buffer dentro do evento do socket.io
    const parser = await import('../whatsapp/node_modules/socket.io-parser/build/cjs/index.js').catch(() => null);
    if (parser) {
        const pk = new parser.Encoder().encode({ type: 2, nsp: '/', data: ['messages.upsert', msg] });
        const recebido = await new Promise((res) => { const d = new parser.Decoder(); d.on('decoded', (x) => res(x.data[1])); for (const c of pk) d.add(c); });
        assert.ok(Buffer.isBuffer(recebido.message.audioMessage.mediaKey), 'o socket.io entrega Buffer');
        corpos.length = 0;
        await ev.mediaBase64('snkia-n-1', recebido);
        assert.deepEqual(corpos[0].body.message.message.audioMessage.mediaKey, { 0: 7, 1: 200, 2: 13 });
    }
}

// 12) runClaude de verdade (processo filho) com um "claude" falso: a imagem vai pela entrada padrão
//     em stream-json e a resposta é o evento "result" da saída em stream-json
{
    const dir = mkdtempSync(path.join(tmpdir(), 'wa-claude-falso-'));
    const bin = path.join(dir, 'claude');
    writeFileSync(bin, `#!${process.execPath}
const args = process.argv.slice(2);
if (!args.includes('--input-format')) { console.log(JSON.stringify({ result: 'sem stdin: ' + args[1], session_id: 'S0', num_turns: 1 })); process.exit(0); }
let s = ''; process.stdin.on('data', (d) => s += d).on('end', () => {
  const m = JSON.parse(s.trim()).message;
  const tipos = m.content.map((c) => c.type).join('+');
  const img = m.content.find((c) => c.type === 'image');
  console.log(JSON.stringify({ type: 'system', subtype: 'init' }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, num_turns: 1, session_id: 'S1',
    result: tipos + ' ' + img.source.media_type + ' ' + Buffer.from(img.source.data, 'base64').length + ' bytes; texto=' + m.content.at(-1).text }));
});
`);
    chmodSync(bin, 0o755);
    const imagens = [{ media_type: 'image/jpeg', data: Buffer.alloc(300_000, 7).toString('base64') }];
    const r = await runClaude(claudeArgs({ prompt: 'veja a foto', link: {}, mcpConfigPath: '/x.json', imagens }),
        { bin, cwd: dir, input: entradaDoClaude('veja a foto', imagens) });
    assert.equal(r.result, 'image+text image/jpeg 300000 bytes; texto=veja a foto', 'imagem grande chega inteira pela entrada padrão');
    assert.equal(r.session_id, 'S1');
    const sem = await runClaude(claudeArgs({ prompt: 'oi', link: {}, mcpConfigPath: '/x.json' }), { bin, cwd: dir });
    assert.equal(sem.result, 'sem stdin: oi', 'sem imagem: pergunta como argumento, como antes');
}

console.log('whatsapp-midia: ok');
