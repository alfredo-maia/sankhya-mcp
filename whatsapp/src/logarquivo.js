// Log do assistente: a mesma linha vai para o stdout (docker logs) e para um arquivo JSONL diário
// num volume persistente, para que dê para provar depois o que o assistente fez — o stdout some
// quando o container é recriado no deploy.
//  - arquivo: <dir>/whatsapp-AAAA-MM-DD.jsonl (dia em UTC, o mesmo do campo `at`), uma linha
//    { at, msg, extra? } por evento;
//  - retenção: arquivos com mais de WA_LOG_RETENTION_DAYS (padrão 30) dias são apagados ao virar o dia
//    e ao subir o serviço;
//  - limite por dia: WA_LOG_MAX_MB (padrão 50). Ao passar, grava uma linha de aviso e para de gravar
//    naquele dia (o stdout continua);
//  - escrita assíncrona, em fila com teto: log() nunca espera o disco nem lança; falha de disco vira
//    um aviso único no console;
//  - nunca texto de mensagem: os logs do serviço já não levam conteúdo, e por defesa os campos com
//    cara de conteúdo (text, pergunta, resposta, ...) são retirados antes de sair.
import { promises as fsp } from 'node:fs';
import path from 'node:path';

const MB = 1024 * 1024;
const DIA_MS = 24 * 60 * 60 * 1000;
const NOME_RE = /^whatsapp-(\d{4}-\d{2}-\d{2})\.jsonl$/;
const AVISO_LIMITE = 'log: limite diario atingido, parando de gravar hoje';
const AVISO_DESCARTE = 'log: linhas descartadas (fila cheia)';
/** Campos que nunca saem no log (conteúdo de conversa), mesmo que alguém os passe por engano. */
const CONTEUDO = new Set(['text', 'texto', 'pergunta', 'resposta', 'mensagem', 'conversation', 'caption',
    'transcricao', 'fala', 'conteudo', 'body', 'prompt']);

const positivo = (v, padrao) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : padrao; };

/** Configuração do log em arquivo a partir do ambiente. */
export function configDoLog(env = process.env) {
    return {
        dir: env.WA_LOG_DIR || '/app/var/logs',
        retencaoDias: positivo(env.WA_LOG_RETENTION_DAYS, 30),
        maxBytesDia: positivo(env.WA_LOG_MAX_MB, 50) * MB,
    };
}

function semConteudo(extra) {
    if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return extra;
    const out = {};
    for (const [k, v] of Object.entries(extra)) if (!CONTEUDO.has(k)) out[k] = v;
    return out;
}

/**
 * Cria a função log(msg, extra). `log.drain()` espera a fila de escrita esvaziar (testes e desligamento).
 * opts: { dir, retencaoDias, maxBytesDia, now, console, maxPendentes }
 */
export function criarLog({ dir, retencaoDias = 30, maxBytesDia = 50 * MB, now = () => new Date(), console: saida = globalThis.console, maxPendentes = 2000 } = {}) {
    let fila = Promise.resolve();
    let pendentes = 0;
    let descartadas = 0;
    let dia = null;       // dia do arquivo aberto
    let bytes = 0;        // tamanho do arquivo do dia
    let parado = false;   // passou do limite neste dia
    let avisouFalha = false;
    const arquivo = (d) => path.join(dir, `whatsapp-${d}.jsonl`);

    async function limpar(d) {
        const corte = new Date(Date.parse(`${d}T00:00:00Z`) - retencaoDias * DIA_MS).toISOString().slice(0, 10);
        for (const nome of await fsp.readdir(dir)) {
            const m = NOME_RE.exec(nome);
            if (m && m[1] < corte) await fsp.unlink(path.join(dir, nome)).catch(() => undefined);
        }
    }

    async function abrirDia(d) {
        await fsp.mkdir(dir, { recursive: true });
        let tamanho = 0;
        let jaParado = false;
        try {
            tamanho = (await fsp.stat(arquivo(d))).size;
            // reinício no mesmo dia depois do limite: o aviso é a última linha, continua parado
            if (tamanho > 0) {
                const fh = await fsp.open(arquivo(d), 'r');
                try {
                    const n = Math.min(tamanho, 512);
                    const buf = Buffer.alloc(n);
                    await fh.read(buf, 0, n, tamanho - n);
                    jaParado = buf.toString('utf8').includes(AVISO_LIMITE);
                } finally { await fh.close(); }
            }
        } catch (e) {
            if (e?.code !== 'ENOENT') throw e;
        }
        await limpar(d).catch(() => undefined);
        dia = d; bytes = tamanho; parado = jaParado;
    }

    async function gravar(linha) {
        const d = linha.at.slice(0, 10);
        if (d !== dia) await abrirDia(d);
        if (parado) return;
        const txt = JSON.stringify(linha) + '\n';
        const n = Buffer.byteLength(txt);
        if (bytes + n > maxBytesDia) {
            parado = true;
            const aviso = { at: linha.at, msg: AVISO_LIMITE, extra: { limiteBytes: maxBytesDia } };
            saida.log(`${aviso.at} ${aviso.msg} ${JSON.stringify(aviso.extra)}`);
            const t = JSON.stringify(aviso) + '\n';
            await fsp.appendFile(arquivo(d), t, { mode: 0o640 });
            bytes += Buffer.byteLength(t);
            return;
        }
        await fsp.appendFile(arquivo(d), txt, { mode: 0o640 });
        bytes += n;
    }

    function enfileirar(linha) {
        pendentes++;
        fila = fila.then(() => gravar(linha)).catch((e) => {
            if (!avisouFalha) {
                avisouFalha = true;
                saida.error(`${new Date().toISOString()} log em arquivo indisponivel ${JSON.stringify({ dir, erro: String(e?.message ?? e).slice(0, 160) })}`);
            }
        }).finally(() => { pendentes--; });
    }

    function anotarDescarte() {
        if (!descartadas) return;
        const extra = { linhas: descartadas };
        descartadas = 0;
        enfileirar({ at: now().toISOString(), msg: AVISO_DESCARTE, extra });
    }

    function log(msg, extra) {
        try {
            const at = now().toISOString();
            const x = extra === undefined ? undefined : semConteudo(extra);
            saida.log(`${at} ${msg}${x ? ' ' + JSON.stringify(x) : ''}`);
            if (pendentes >= maxPendentes) { descartadas++; return; }
            anotarDescarte();
            enfileirar(x === undefined ? { at, msg } : { at, msg, extra: x });
        } catch {
            // log nunca derruba o serviço (ex.: extra com referência circular)
        }
    }

    log.drain = async () => {
        anotarDescarte();
        let atual;
        do { atual = fila; await atual; } while (atual !== fila);
    };
    return log;
}
