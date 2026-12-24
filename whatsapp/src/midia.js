// Áudio, vídeo e imagem recebidos no WhatsApp.
// - áudio e vídeo: a fala é transcrita NO SERVIDOR (whisper.cpp); a voz não vai para terceiros;
// - vídeo: além da fala, um quadro do meio do vídeo vai como imagem ao assistente;
// - imagem: reconvertida para JPEG (sem metadados, como localização) e enviada ao assistente;
// - figurinha (WebP, estática ou animada): o primeiro quadro vai como imagem.
// A mídia é baixada pela Evolution a partir da própria mensagem (sem guardar mensagens no banco),
// fica numa pasta temporária só durante o processamento e é apagada em seguida.
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { formatoDoArquivo, lerDocumento, perguntaDoDocumento } from './documento.js';

/** Duração máxima de áudio e vídeo (segundos). */
export const MAX_SEGUNDOS = 120;
/** Tamanho máximo do arquivo recebido (bytes). */
export const MAX_BYTES = 16 * 1024 * 1024;
/** Lado maior da imagem enviada ao assistente. */
export const LADO_MAX = 1568;

// mensagens "embrulhadas": temporárias, de visualização única, editadas, documento com legenda
const EMBRULHOS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension',
    'documentWithCaptionMessage', 'editedMessage'];

/** Conteúdo real de uma mensagem do Baileys, sem os embrulhos. */
export function desembrulhar(message) {
    let m = message;
    for (let i = 0; i < 5 && m; i++) {
        const k = EMBRULHOS.find((x) => m?.[x]?.message);
        if (!k) break;
        m = m[k].message;
    }
    return m ?? null;
}

/** Número de um campo do protobuf (número, texto ou Long {low, high}). */
function num(v) {
    if (v == null) return null;
    if (typeof v === 'object' && 'low' in v) return (v.high >>> 0) * 2 ** 32 + (v.low >>> 0);
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
}
const texto = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * Tipo de mídia de uma mensagem, ou null se não for mídia.
 * tipo: 'audio' | 'video' | 'imagem' | 'figurinha' | 'documento' (formato null = não lemos) | 'outro' (contato, localização).
 */
export function midiaDe(message) {
    const m = desembrulhar(message);
    if (!m) return null;
    if (m.audioMessage) return { tipo: 'audio', segundos: num(m.audioMessage.seconds), bytes: num(m.audioMessage.fileLength) };
    const v = m.videoMessage ?? m.ptvMessage;
    if (v) return { tipo: 'video', segundos: num(v.seconds), bytes: num(v.fileLength), legenda: texto(v.caption) };
    if (m.imageMessage) return { tipo: 'imagem', bytes: num(m.imageMessage.fileLength), legenda: texto(m.imageMessage.caption) };
    if (m.stickerMessage) return { tipo: 'figurinha', animada: m.stickerMessage.isAnimated === true, bytes: num(m.stickerMessage.fileLength) };
    const d = m.documentMessage;
    if (d) {
        const base = { bytes: num(d.fileLength), legenda: texto(d.caption) === texto(d.fileName) ? null : texto(d.caption) };
        // foto mandada "como documento" é foto
        if (/^image\/(jpeg|png|webp)$/i.test(d.mimetype ?? '')) return { tipo: 'imagem', ...base };
        const arquivo = texto(d.fileName) ?? texto(d.title);
        return { tipo: 'documento', arquivo, formato: formatoDoArquivo(arquivo, d.mimetype), ...base };
    }
    const outro = m.contactMessage || m.contactsArrayMessage ? 'contato'
        : m.locationMessage || m.liveLocationMessage ? 'localização' : null;
    return outro ? { tipo: 'outro', nome: outro } : null;
}

/** Motivo para recusar a mídia antes de baixar, ou null. */
export function recusaDaMidia(midia) {
    if (midia.tipo === 'outro') return `Ainda não leio ${midia.nome} por aqui. Mande sua pergunta por texto, áudio, vídeo, foto ou arquivo.`;
    if (midia.tipo === 'documento' && !midia.formato) return 'Não leio esse tipo de arquivo. Mande em PDF, Excel (.xlsx), CSV, XML ou TXT.';
    if (midia.bytes != null && midia.bytes > MAX_BYTES) return `Arquivo grande demais (máximo ${MAX_BYTES / 1024 / 1024} MB). Mande um mais curto ou escreva a pergunta.`;
    if ((midia.tipo === 'audio' || midia.tipo === 'video') && midia.segundos != null && midia.segundos > MAX_SEGUNDOS) {
        return `${midia.tipo === 'audio' ? 'Áudio' : 'Vídeo'} longo demais: eu ouço até ${MAX_SEGUNDOS / 60} minutos. Mande um mais curto ou escreva a pergunta.`;
    }
    return null;
}

// o whisper às vezes "ouve" legendas ou marcações em trechos sem fala
const ALUCINACOES = [/\[[^\]]*\]/g, /\([^)]*(música|music|aplausos|risos|silêncio)[^)]*\)/gi,
    /legendas? (pela|por) comunidade amara\.org/gi, /^\s*(obrigad[oa]\.?\s*)+$/i];

/** Texto transcrito limpo; '' quando não houve fala. */
export function limparTranscricao(t) {
    let s = String(t ?? '').replace(/\s+/g, ' ');
    for (const re of ALUCINACOES) s = s.replace(re, ' ');
    s = s.replace(/\s+/g, ' ').trim();
    return /[\p{L}\p{N}]/u.test(s) ? s : '';
}

/** Roda um programa sem shell; devolve stdout. Erro com o fim do stderr. */
export function executar(bin, args, { timeoutMs = 120000 } = {}) {
    return new Promise((resolve, reject) => {
        const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = ''; let err = '';
        const t = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(`${path.basename(bin)}: tempo esgotado (${timeoutMs / 1000} s)`)); }, timeoutMs);
        p.stdout.on('data', (d) => { out += d; });
        p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
        p.once('error', (e) => { clearTimeout(t); reject(e); });
        p.once('close', (code) => {
            clearTimeout(t);
            if (code === 0) resolve(out);
            else reject(new Error(`${path.basename(bin)} saiu com ${code}: ${err.trim().split('\n').slice(-2).join(' ').slice(0, 300)}`));
        });
    });
}

/**
 * opts: { evolution, whisperBin, whisperModel, ffmpegBin, threads, tmpDir, run, timeoutMs }
 * processar(instance, data, midia) -> { fala: string|null, imagens: [{ media_type, data }] }
 *   fala: transcrição (áudio/vídeo; '' = sem fala); imagens: JPEG em base64.
 */
export function criarProcessadorDeMidia(opts) {
    const { evolution, whisperBin, whisperModel, ffmpegBin = 'ffmpeg', webpmuxBin = 'webpmux', threads = 3, tmpDir = os.tmpdir(),
        run = executar, timeoutMs = 150000 } = opts;
    if (!evolution?.mediaBase64) throw new Error('evolution sem mediaBase64');
    // uma transcrição por vez: o whisper usa todas as threads e a máquina é compartilhada
    let fila = Promise.resolve();
    const umPorVez = (fn) => { const r = fila.then(fn, fn); fila = r.catch(() => {}); return r; };

    const ffmpeg = (args) => run(ffmpegBin, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { timeoutMs: 60000 });

    async function transcrever(dir, entrada) {
        const wav = path.join(dir, 'fala.wav');
        try {
            await ffmpeg(['-i', entrada, '-vn', '-ac', '1', '-ar', '16000', '-t', String(MAX_SEGUNDOS), '-f', 'wav', wav]);
        } catch (e) {
            // vídeo sem faixa de áudio
            if (/does not contain any stream|Output file .* does not contain|matches no streams/i.test(e.message)) return '';
            throw e;
        }
        const out = await umPorVez(() => run(whisperBin, ['-m', whisperModel, '-l', 'pt', '-t', String(threads), '-fa', '-nt', '-np', '-f', wav], { timeoutMs }));
        return limparTranscricao(out);
    }

    async function jpeg(dir, entrada, extra = []) {
        const saida = path.join(dir, 'imagem.jpg');
        await ffmpeg([...extra, '-i', entrada, '-frames:v', '1', '-map_metadata', '-1',
            '-vf', `scale='min(${LADO_MAX},iw)':'min(${LADO_MAX},ih)':force_original_aspect_ratio=decrease`, '-q:v', '4', saida]);
        return { media_type: 'image/jpeg', data: (await readFile(saida)).toString('base64') };
    }

    // figurinha: o ffmpeg do Debian não lê WebP animado; o webpmux tira o primeiro quadro
    async function figurinha(dir, entrada) {
        try { return await jpeg(dir, entrada); } catch (e) {
            const quadro = path.join(dir, 'quadro.webp');
            try { await run(webpmuxBin, ['-get', 'frame', '1', entrada, '-o', quadro], { timeoutMs: 30000 }); } catch { throw e; }
            return jpeg(dir, quadro);
        }
    }

    async function processar(instance, data, midia) {
        const r = await evolution.mediaBase64(instance, { key: data.key, message: data.message });
        const b64 = r?.base64;
        if (typeof b64 !== 'string' || !b64) throw new Error('a Evolution não devolveu a mídia');
        const buf = Buffer.from(b64, 'base64');
        if (buf.length > MAX_BYTES) throw new Error('mídia acima do limite');
        const dir = await mkdtemp(path.join(tmpDir, 'snkia-midia-'));
        try {
            const entrada = path.join(dir, 'entrada');
            await writeFile(entrada, buf, { mode: 0o600 });
            if (midia.tipo === 'documento') {
                const { texto: conteudo, imagens } = await lerDocumento({ buf, entrada, dir, formato: midia.formato, run, imagem: async (arq) => ({ media_type: 'image/jpeg', data: (await readFile(arq)).toString('base64') }) });
                return { fala: null, imagens, conteudo };
            }
            if (midia.tipo === 'audio') return { fala: await transcrever(dir, entrada), imagens: [] };
            if (midia.tipo === 'imagem') return { fala: null, imagens: [await jpeg(dir, entrada)] };
            if (midia.tipo === 'figurinha') return { fala: null, imagens: [await figurinha(dir, entrada)] };
            // vídeo: quadro do meio (ou do início, se a duração não veio) + a fala
            const meio = midia.segundos ? Math.max(0, Math.min(midia.segundos, MAX_SEGUNDOS) / 2) : 1;
            let imagens = [];
            try { imagens = [await jpeg(dir, entrada, ['-ss', String(meio)])]; } catch { /* vídeo curto demais: sem quadro */ }
            return { fala: await transcrever(dir, entrada), imagens };
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    }
    return { processar };
}

/** Pergunta que vai ao assistente a partir da mídia (a fala é da própria pessoa). */
export function perguntaDaMidia(midia, { fala, imagens, conteudo }) {
    if (midia.tipo === 'documento') return perguntaDoDocumento(midia, conteudo);
    const partes = [];
    if (midia.tipo === 'audio') partes.push('[Mensagem de voz, transcrita automaticamente: pode haver erros em nomes e números]');
    if (midia.tipo === 'video') partes.push(`[Vídeo${imagens.length ? ': segue um quadro do meio' : ''}; a fala foi transcrita automaticamente e pode ter erros em nomes e números]`);
    if (midia.tipo === 'imagem') partes.push('[Imagem enviada pela pessoa]');
    if (midia.tipo === 'figurinha') partes.push('[Figurinha (sticker) enviada pela pessoa: em geral é uma reação, como agradecimento, ok ou riso. Responda curto e natural; não consulte o ERP só por causa dela.]');
    if (midia.legenda) partes.push(`Legenda: ${midia.legenda}`);
    if (fala) partes.push(`Fala: ${fala}`);
    else if (fala === '') partes.push('(não há fala no áudio)');
    return partes.join('\n');
}

/** Começo da resposta: o que foi entendido do áudio ou vídeo (a pessoa confere). */
export function ecoDaFala(fala, max = 300) {
    if (!fala) return '';
    const t = fala.length > max ? `${fala.slice(0, max - 1)}…` : fala;
    return `_Entendi: "${t}"_\n\n`;
}
