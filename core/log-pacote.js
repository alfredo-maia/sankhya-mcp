// Pacote de log do ERP lido do disco, sem carregar o arquivo na memória:
// ZIP pelo diretório central, entradas descompactadas em fluxo, Proteção Avançada de
// Dados (AES do padrão WinZip) decifrada em fluxo e limite de tamanho em cada etapa.
// Do server.log só ficam os blocos de erro (linha com data + stack trace), agrupados.
import fs from "node:fs";
import fsp from "node:fs/promises";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export const TS_LINHA = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/;

export function mascarar(linha) {
    return linha.replace(/((?:pass(?:word)?|senha|secret|token|authorization)["']?\s*[:=]\s*["']?)[^\s"'&,;<]+/gi, "$1***");
}

export class LimiteExcedido extends Error {
    constructor(limite, etapa) {
        super(`${etapa} passou de ${Math.round(limite / 1048576)} MB, o limite do pacote de log (SANKHYA_LOG_MAX_MB).`);
        this.code = "LIMITE_LOG";
    }
}

/** Conta os bytes que passam e corta acima do limite. */
export function limitador(limite, etapa, aoContar = () => {}) {
    let total = 0;
    return new Transform({
        transform(chunk, _enc, cb) {
            total += chunk.length;
            aoContar(total);
            if (total > limite) return cb(new LimiteExcedido(limite, etapa));
            cb(null, chunk);
        }
    });
}

export async function ehZipArquivo(arquivo) {
    const fh = await fsp.open(arquivo, "r");
    try {
        const b = Buffer.alloc(4);
        const { bytesRead } = await fh.read(b, 0, 4, 0);
        return bytesRead === 4 && b.readUInt32LE(0) === 0x04034b50;
    } finally { await fh.close(); }
}

/** Entradas do ZIP em disco: nome, flags, método, campo extra e posição dos dados. */
export async function entradasDoZip(arquivo) {
    const fh = await fsp.open(arquivo, "r");
    try {
        const { size } = await fh.stat();
        const tam = Math.min(size, 65557);
        const fim = Buffer.alloc(tam);
        await fh.read(fim, 0, tam, size - tam);
        let eocd = -1;
        for (let i = tam - 22; i >= 0; i--) if (fim.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
        if (eocd < 0) throw new Error("Arquivo não é um ZIP válido.");
        const total = fim.readUInt16LE(eocd + 10), tamCd = fim.readUInt32LE(eocd + 12), offCd = fim.readUInt32LE(eocd + 16);
        if (total === 0xffff || offCd === 0xffffffff) throw new Error("ZIP64 não suportado.");
        const cd = Buffer.alloc(tamCd);
        await fh.read(cd, 0, tamCd, offCd);
        const local = Buffer.alloc(30);
        const out = [];
        for (let n = 0, p = 0; n < total; n++) {
            if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error("Diretório central do ZIP inválido.");
            const nlen = cd.readUInt16LE(p + 28), xlen = cd.readUInt16LE(p + 30), clen = cd.readUInt16LE(p + 32);
            const nome = cd.subarray(p + 46, p + 46 + nlen).toString("utf8");
            const posLocal = cd.readUInt32LE(p + 42);
            await fh.read(local, 0, 30, posLocal);
            if (local.readUInt32LE(0) !== 0x04034b50) throw new Error(`Cabeçalho local inválido em ${nome}.`);
            out.push({
                nome,
                flags: cd.readUInt16LE(p + 8),
                metodo: cd.readUInt16LE(p + 10),
                csize: cd.readUInt32LE(p + 20),
                usize: cd.readUInt32LE(p + 24),
                extra: Buffer.from(cd.subarray(p + 46 + nlen, p + 46 + nlen + xlen)),
                inicio: posLocal + 30 + local.readUInt16LE(26) + local.readUInt16LE(28)
            });
            p += 46 + nlen + xlen + clen;
        }
        return out;
    } finally { await fh.close(); }
}

/** Bytes descompactados de uma entrada, em fluxo. */
export function etapasDaEntrada(arquivo, e) {
    const bruto = e.csize > 0 ? fs.createReadStream(arquivo, { start: e.inicio, end: e.inicio + e.csize - 1 }) : Readable.from([]);
    if (e.metodo === 0) return [bruto];
    if (e.metodo === 8) return [bruto, zlib.createInflateRaw()];
    throw new Error(`A entrada '${e.nome}' usa compressão não suportada (${e.metodo}).`);
}

// ─── AES do padrão WinZip (AE-1/AE-2, método 99) ───
// sal + verificador de 2 bytes + dados + código de autenticação de 10 bytes. Chaves por
// PBKDF2-HMAC-SHA1 (1000 iterações); AES-CTR com contador little-endian começando em 1.
function campoAes(extra) {
    for (let i = 0; i + 4 <= extra.length;) {
        const id = extra.readUInt16LE(i), tam = extra.readUInt16LE(i + 2);
        if (id === 0x9901 && tam >= 7) {
            const tamChave = { 1: 16, 2: 24, 3: 32 }[extra[i + 8]];
            if (!tamChave) throw new Error(`Força AES desconhecida (${extra[i + 8]}).`);
            return { tamChave, metodo: extra.readUInt16LE(i + 9) };
        }
        i += 4 + tam;
    }
    throw new Error("Entrada cifrada sem o campo AES do padrão WinZip.");
}

class CtrWinZip {
    constructor(chave) {
        this.ecb = crypto.createCipheriv(`aes-${chave.length * 8}-ecb`, chave, null);
        this.ecb.setAutoPadding(false);
        this.n = 1; this.fluxo = Buffer.alloc(0); this.pos = 0;
    }
    update(dados) {
        const out = Buffer.allocUnsafe(dados.length);
        let i = 0;
        while (i < dados.length) {
            if (this.pos >= this.fluxo.length) {
                const blocos = Math.ceil((dados.length - i) / 16);
                const contadores = Buffer.alloc(blocos * 16);
                for (let b = 0; b < blocos; b++, this.n++) {
                    contadores.writeUInt32LE(this.n >>> 0, b * 16);
                    contadores.writeUInt32LE(Math.floor(this.n / 0x100000000), b * 16 + 4);
                }
                this.fluxo = this.ecb.update(contadores); this.pos = 0;
            }
            const k = Math.min(dados.length - i, this.fluxo.length - this.pos);
            for (let j = 0; j < k; j++) out[i + j] = dados[i + j] ^ this.fluxo[this.pos + j];
            i += k; this.pos += k;
        }
        return out;
    }
}

/** Decifra a entrada AES de `arquivo` para `destino` (descompactando, se for o caso), com limite. */
export async function decifrarEntradaParaArquivo(arquivo, e, senha, destino, limite) {
    const { tamChave, metodo } = campoAes(e.extra);
    const tamSal = tamChave / 2;
    if (e.csize < tamSal + 12) throw new Error("Entrada cifrada curta demais.");
    const fh = await fsp.open(arquivo, "r");
    const cab = Buffer.alloc(tamSal + 2), autenticacao = Buffer.alloc(10);
    try {
        await fh.read(cab, 0, cab.length, e.inicio);
        await fh.read(autenticacao, 0, 10, e.inicio + e.csize - 10);
    } finally { await fh.close(); }
    const material = crypto.pbkdf2Sync(Buffer.from(senha, "utf8"), cab.subarray(0, tamSal), 1000, tamChave * 2 + 2, "sha1");
    if (!material.subarray(tamChave * 2).equals(cab.subarray(tamSal))) throw new Error("A senha do pacote de log não confere.");
    const ctr = new CtrWinZip(material.subarray(0, tamChave));
    const hmac = crypto.createHmac("sha1", material.subarray(tamChave, tamChave * 2));
    const ini = e.inicio + tamSal + 2, fim = e.inicio + e.csize - 10;
    const decifra = new Transform({
        transform(chunk, _enc, cb) { hmac.update(chunk); cb(null, ctr.update(chunk)); },
        flush(cb) {
            const calc = hmac.digest().subarray(0, 10);
            cb(crypto.timingSafeEqual(calc, autenticacao) ? null : new Error("O pacote de log cifrado chegou corrompido (autenticação AES falhou)."));
        }
    });
    const etapas = [fim > ini ? fs.createReadStream(arquivo, { start: ini, end: fim - 1 }) : Readable.from([]), decifra];
    if (metodo === 8) etapas.push(zlib.createInflateRaw());
    else if (metodo !== 0) throw new Error(`Compressão ${metodo} não suportada dentro do pacote cifrado.`);
    etapas.push(limitador(limite, "O pacote decifrado"), fs.createWriteStream(destino, { mode: 0o600 }));
    await pipeline(etapas);
}

// ─── Linhas e blocos de erro ───

// O server.log do WildFly do ERP vem em Latin-1 (produção da Social, 13/12/2026); outros
// servidores podem gravar UTF-8. Cada linha tenta UTF-8 e, se não for válido, vai como Latin-1.
const utf8 = new TextDecoder("utf-8", { fatal: true });
function decodificar(bytes) {
    try { return utf8.decode(bytes); } catch { return bytes.toString("latin1"); }
}

/** Entrega as linhas de um fluxo a `fn`, sem montar o arquivo inteiro. */
export async function lerLinhas(etapas, fn) {
    let resto = Buffer.alloc(0);
    const entrega = (b) => fn(decodificar(b.length && b[b.length - 1] === 0x0d ? b.subarray(0, -1) : b));
    const consumidor = async function (fonte) {
        for await (const chunk of fonte) {
            const buf = resto.length ? Buffer.concat([resto, chunk]) : chunk;
            let ini = 0, i;
            while ((i = buf.indexOf(0x0a, ini)) >= 0) { entrega(buf.subarray(ini, i)); ini = i + 1; }
            resto = Buffer.from(buf.subarray(ini));
            if (resto.length > 1048576) { entrega(resto.subarray(0, 4000)); resto = Buffer.alloc(0); } // linha gigante sem quebra
        }
        if (resto.length) entrega(resto);
    };
    await pipeline([...etapas, consumidor]);
}

const NIVEL = /^\S+ \S+\s+(ERROR|SEVERE|FATAL|WARN(?:ING)?|INFO|DEBUG|TRACE)\b/;
const EXCECAO = /^(?:Caused by: )?([\w$]+(?:\.[\w$]+)+(?:Exception|Error|Throwable)|[\w$]*(?:Exception|Error))\b/;
const MAX_LINHA = 2000;
const SAIDA_PADRAO = /^\S+ \S+\s+\w+\s+\[(stderr|stdout)\]\s+\(([^)]*)\)\s?(.*)$/;
const CONTINUACAO = /^\s*(at\s|Caused by:|Suppressed:|\.\.\.\s*\d+\s+more)/;

/**
 * Agrupa os blocos de erro do log: uma linha com data e as linhas seguintes sem data
 * (stack trace). Conta como erro o bloco de nível ERROR/SEVERE/FATAL ou com frames "at".
 * Blocos iguais (mesma categoria, cadeia de exceções e primeiros frames) viram um grupo.
 */
export function criarColetorDeErros({ maxGrupos = 1000, maxLinhasBloco = 150, maxHorarios = 500 } = {}) {
    const grupos = new Map();
    let atual = null, arquivo = null, linhas = 0, blocosDeErro = 0, gruposDescartados = 0, de = null, ate = null;

    const abertos = new Map(); // blocos do stderr ainda abertos, por thread
    function fecha(b = atual) {
        if (b === atual) atual = null;
        if (b?.saida) abertos.delete(b.saida);
        if (!b || !(/^(ERROR|SEVERE|FATAL)$/.test(b.nivel) || b.frames > 0)) return;
        blocosDeErro++;
        const categoria = /\[([^\]]+)\]/.exec(b.cabecalho)?.[1] ?? "";
        const assinatura = b.excecoes.length || b.primeirosFrames.length
            ? [categoria, ...b.excecoes, ...b.primeirosFrames].join("|")
            : `${categoria}|${b.cabecalho.replace(TS_LINHA, "").replace(/\d+/g, "#").slice(0, 300)}`;
        let g = grupos.get(assinatura);
        if (!g) {
            if (grupos.size >= maxGrupos) { gruposDescartados++; return; }
            g = { arquivo, ocorrencias: 0, primeira: b.ts, ultima: b.ts, horarios: [], horariosOmitidos: 0 };
            grupos.set(assinatura, g);
        }
        g.ocorrencias++;
        g.ultima = b.ts;
        if (g.horarios.length < maxHorarios) g.horarios.push(b.ts); else g.horariosOmitidos++;
        g.causaRaiz = b.causas.at(-1) ?? b.excecoesTexto.at(-1) ?? b.cabecalho;
        g.stack = b.linhas.join("\n") + (b.omitidas ? `\n\t... (${b.omitidas} linhas omitidas)` : "");
    }

    return {
        arquivo(nome) { fecha(); arquivo = nome; },
        linha(bruta) {
            linhas++;
            const l = bruta.length > MAX_LINHA ? bruta.slice(0, MAX_LINHA) + "…" : bruta;
            const m = TS_LINHA.exec(l);
            let alvo = atual, t;
            if (m) {
                const ts = `${m[1]} ${m[2]}`;
                if (!de || ts < de) de = ts;
                if (!ate || ts > ate) ate = ts;
                // printStackTrace() sai por System.err e o WildFly grava cada linha com data:
                // "ERROR [stderr] (task-7) \tat ...". Frame, "Caused by" e "... N more" continuam o
                // bloco aberto pela mesma thread, mesmo com outras threads no meio (Zapi, 13/12/2026).
                const s = SAIDA_PADRAO.exec(l);
                const chave = s ? `${s[1]}|${s[2]}` : null;
                if (s && abertos.has(chave) && CONTINUACAO.test(s[3])) {
                    alvo = abertos.get(chave);
                    t = s[3].trim();
                } else {
                    fecha();
                    if (chave && abertos.has(chave)) fecha(abertos.get(chave));
                    const novo = { ts, nivel: NIVEL.exec(l)?.[1] ?? "", cabecalho: mascarar(l), linhas: [mascarar(l)], omitidas: 0,
                        frames: 0, primeirosFrames: [], excecoes: [], excecoesTexto: [], causas: [], saida: chave };
                    const x = /\b([\w$]+(?:\.[\w$]+)+(?:Exception|Error))\b/.exec(l);
                    if (x) novo.excecoes.push(x[1]);
                    if (chave) {
                        abertos.set(chave, novo);
                        if (abertos.size > 200) fecha(abertos.values().next().value);
                    } else atual = novo;
                    return;
                }
            }
            if (!alvo) return;
            t ??= l.trim();
            const atualOuAlvo = alvo;
            if (/^at\s/.test(t)) {
                atualOuAlvo.frames++;
                if (atualOuAlvo.primeirosFrames.length < 6) atualOuAlvo.primeirosFrames.push(t.replace(/:\d+\)$/, ")"));
            } else {
                const x = EXCECAO.exec(t);
                if (x) {
                    atualOuAlvo.excecoes.push(x[1]);
                    atualOuAlvo.excecoesTexto.push(mascarar(t));
                    if (t.startsWith("Caused by:")) atualOuAlvo.causas.push(mascarar(t));
                }
            }
            // as linhas "Caused by" sempre ficam: a causa raiz costuma estar no fim
            if (atualOuAlvo.linhas.length < maxLinhasBloco || t.startsWith("Caused by:")) atualOuAlvo.linhas.push(mascarar(l));
            else atualOuAlvo.omitidas++;
        },
        fim() {
            fecha();
            for (const b of [...abertos.values()]) fecha(b);
            return { linhasLidas: linhas, periodo: de ? { de, ate } : null, blocosDeErro, gruposDescartados, grupos: [...grupos.values()] };
        }
    };
}

const normaliza = (s) => (s ? String(s).trim().replace("T", " ") : null);
function dentro(ts, ini, fim) {
    const cmp = (limite) => (limite.length <= 8 ? ts.slice(11).localeCompare(limite) : ts.localeCompare(limite));
    return (!ini || cmp(ini) >= 0) && (!fim || cmp(fim) <= 0);
}

/** Escolhe as stack traces pedidas: janela (data/hora ou só hora), regex e as mais recentes primeiro. */
export function selecionarStacks(grupos, { contem, inicio, fim, max = 5 } = {}) {
    const re = contem ? new RegExp(contem, "i") : null;
    const ini = normaliza(inicio), fi = normaliza(fim);
    const casados = [];
    for (const g of grupos) {
        if (re && !re.test(g.stack)) continue;
        const horarios = ini || fi ? g.horarios.filter((h) => dentro(h, ini, fi)) : null;
        if (horarios && horarios.length === 0) continue;
        casados.push({
            arquivo: g.arquivo,
            ocorrencias: horarios ? horarios.length : g.ocorrencias,
            primeira: horarios ? horarios[0] : g.primeira,
            ultima: horarios ? horarios.at(-1) : g.ultima,
            causaRaiz: g.causaRaiz,
            stack: g.stack
        });
    }
    casados.sort((a, b) => b.ultima.localeCompare(a.ultima));
    return { total: casados.length, stacks: casados.slice(0, max) };
}
