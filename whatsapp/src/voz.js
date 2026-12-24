// Resposta em áudio, só para quem pede: "/voz ligar" (sempre) ou "me responde em áudio" (a IA marca com
// <falar/>). A voz é gerada no servidor (Piper): nada vai para serviço de voz. O texto sempre vai junto.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { executar } from './midia.js';

/** Perto de 50 segundos de fala. */
export const MAX_FALA = 700;
const MARCA = /<falar\s*\/?>|<\/falar>/gi;

/** Tira a marca do texto. */
export function extrairVoz(texto) {
    const t = String(texto ?? ''); const limpo = t.replace(MARCA, '');
    return { limpo: limpo === t ? t : limpo.replace(/\n{3,}/g, '\n\n').trim(), pediu: limpo !== t };
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
/** Valores, datas e milhares como se diz: a voz lê mal "R$ 1.234,50" e "30/11/2026". */
export function porExtenso(t) {
    return t.replace(/(-\s?)?R\$\s?(-)?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?(?![\d,]*\d)(\s+(?:mil|milh(?:ão|ões)|bilh(?:ão|ões))\b)?/gi, (_, m1, m2, int, cent, escala) => {
        const n = int.replace(/\./g, ''); const menos = m1 || m2 ? 'menos ' : '';
        if (escala) return `${menos}${n}${cent ? ` vírgula ${cent}` : ''}${escala}${/^\s*mil$/i.test(escala) ? '' : ' de'} reais`;
        const c = Number((cent ?? '0').padEnd(2, '0')); const r = Number(n); const cs = c ? `${c} centavo${c === 1 ? '' : 's'}` : '';
        if (!r && c) return `${menos}${cs}`;
        return `${menos}${n}${r >= 1e6 && r % 1e6 === 0 ? ' de' : ''} ${r === 1 ? 'real' : 'reais'}${cs ? ` e ${cs}` : ''}`;
    })
        .replace(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/g, (x, d, m, a) => (+m >= 1 && +m <= 12 && +d >= 1 && +d <= 31 ? `${+d === 1 ? 'primeiro' : +d} de ${MESES[+m - 1]}${a ? ` de ${a}` : ''}` : x))
        .replace(/\b(0[1-9]|1[0-2])\/(20\d{2})\b/g, (_, m, a) => `${MESES[+m - 1]} de ${a}`)
        .replace(/(?<![\d.,])\d{1,3}(?:\.\d{3})+(?![\d.]*\d)/g, (x) => x.replace(/\./g, ''))
        .replace(/(^|\s)-(?=\d)/g, '$1menos ').replace(/\bNF-e\b/gi, 'nota eletrônica');
}

/** Texto como se fala: sem negrito, emoji, link nem marcador; cortado no fim de uma frase ou linha. */
export function textoFalado(texto, max = MAX_FALA) {
    const linhas = String(texto ?? '').replace(/https?:\/\/\S+|\S*\/arquivos\/\S+/g, '').replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
        .split('\n').map((l) => l.replace(/[*_~`]/g, '').replace(/^\s*(?:[•\-–>#]+|\d{1,2}[.)])\s+/, '').replace(/\s+[—–]\s+/g, ', ').replace(/\s+/g, ' ').trim())
        .filter((l) => /[\p{L}\d]/u.test(l)).map((l) => porExtenso(/[.!?:;,]$/.test(l) ? l : `${l}.`));
    const tudo = linhas.join('\n'); if (tudo.length <= max) return tudo;
    const corte = tudo.slice(0, max); const fim = Math.max(corte.lastIndexOf('\n'), ...[...corte.matchAll(/[.!?](?=\s)/g)].map((m) => m.index + 1));
    return `${(fim > max / 3 ? corte.slice(0, fim) : corte.replace(/\s+\S*$/, '…')).trim()}\nO restante está no texto.`;
}

/** /voz, /voz ligar, /voz desligar. null = não é o comando. */
export function comandoVoz(state, texto, disponivel) {
    const m = /^\/(?:voz|audio|áudio)(?:\s+(.*))?$/i.exec(String(texto ?? '').trim()); if (!m) return null;
    if (!disponivel) return 'A resposta em áudio não está disponível agora.';
    const a = (m[1] ?? '').trim().toLowerCase();
    if (/^(ligar|liga|on|sim)$/.test(a)) { state.voz = true; return 'Pronto: a partir de agora mando também em áudio. Para parar, mande */voz desligar*.'; }
    if (/^(desligar|desliga|off|não|nao)$/.test(a)) { state.voz = false; return 'Pronto: respondo só em texto.'; }
    return `A resposta em áudio está ${state.voz ? 'ligada' : 'desligada'}. Mande */voz ${state.voz ? 'desligar' : 'ligar'}* para mudar.`;
}

export const vozPrompt = (ligada) => (ligada ? `
- Áudio: quando a pessoa pedir a resposta em áudio ou por voz, termine com <falar/> (a marca não aparece para ela): o texto vai normalmente e o áudio é gerado a partir dele, então escreva a resposta completa em texto. Sem o pedido dela, não use. Para receber sempre em áudio, ela manda /voz ligar. Nunca diga que não consegue mandar áudio.` : '');

/** Gera e envia. Falha não atrapalha: o texto já foi. */
export function criarVoz({ evolution, python = 'python3', modelo, ffmpeg = 'ffmpeg', log = () => {}, run = executar }) {
    let fila = Promise.resolve();
    async function gerar(texto) {
        const dir = await mkdtemp(path.join(os.tmpdir(), 'snkia-voz-'));
        try {
            const a = (n) => path.join(dir, n); await writeFile(a('fala.txt'), texto, { mode: 0o600 });
            await run(python, ['-m', 'piper', '-m', modelo, '-i', a('fala.txt'), '-f', a('fala.wav')], { timeoutMs: 45000 });
            await run(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', a('fala.wav'), '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k', a('fala.ogg')], { timeoutMs: 30000 });
            return await readFile(a('fala.ogg'));
        } finally { await rm(dir, { recursive: true, force: true }); }
    }
    async function falar(instance, to, texto) {
        const fala = textoFalado(texto); if (!fala) return false;
        const t0 = Date.now();
        try {
            const vez = fila.then(() => gerar(fala)); fila = vez.catch(() => {}); // um de cada vez: usa CPU
            const ogg = await vez; await evolution.sendAudio(instance, to, ogg.toString('base64'));
            log('audio enviado', { instance, ms: Date.now() - t0, chars: fala.length, bytes: ogg.length }); return true;
        } catch (e) { log('audio falhou', { instance, erro: String(e?.message ?? e).slice(0, 160) }); return false; }
    }
    return { falar, gerar };
}
