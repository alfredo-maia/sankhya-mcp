// Leitura do log do servidor (tela "Administração do Servidor",
// resource br.com.sankhya.core.cfg.AdministracaoServidor).
//
// Fluxo da tela: AdministracaoServidorSP.getLog gera um ZIP no temp do servidor e
// devolve o nome; o ZIP sai por /mge/downloadTempFile.mge?fileName=. Todo o fluxo
// passa por getSession()/callJson: login obrigatório e refeito quando a sessão
// expira (resposta de login, status 3, HTTP 401/403).
//
// O ZIP traz também arquivos que NÃO são log (ex.: mge-ds.xml, com a credencial do
// banco). Esta tool só devolve entradas *.log*, nunca o resto, e mascara
// valores de password/senha/token que apareçam nas linhas.
//
// Proteção Avançada de Dados (parâmetro PROTDADOSAVANC, 4.36): ligada, o getLog
// recompacta o pacote num ZIP com senha (zip4j, AES-256 do padrão WinZip, com o ZIP
// original dentro) e recusa senha vazia. Por isso cada chamada envia uma senha
// aleatória, que só existe na memória do MCP, e decifra o pacote aqui.
import axios from "axios";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { BASE_URL, log } from "../core/config.js";
import { getSession } from "../core/session.js";
import { callJson, errorResult, jsonResult } from "../core/http.js";
import { readZipEntries } from "../core/construtor-telas.js";

export const RESOURCE_ID = "br.com.sankhya.core.cfg.AdministracaoServidor";
const MAX_LINHAS = 2000;
const MAX_BYTES_SAIDA = 200 * 1024;
const TS_LINHA = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/;
// Montar o pacote leva de 10 a 22 s em homologação e 133 s em produção da Social
// (12/12/2026); o limite geral de 20 s não basta. Fica abaixo dos 300 s que o
// gateway dá a esta tool (core/tool-timeouts.js).
export const LOG_TIMEOUT_MS = Number(process.env.SANKHYA_LOG_TIMEOUT_MS || 280000);

const ehLog = (nome) => /\.log(\.\d+)?$/i.test(nome) || /(^|\/)server\.log/i.test(nome);

// Procura o nome do arquivo gerado em qualquer ponto da resposta do getLog.
export function extrairNomeArquivo(data) {
    const achados = [];
    const visita = (v, chave = "") => {
        if (v == null) return;
        if (typeof v === "string") {
            if (/file|arquivo|chave|name|zip/i.test(chave) && v.trim() && !/^\d+$/.test(v) && v.length < 300) achados.push(v.trim());
            return;
        }
        // O JSON do Sankhya embrulha valores como {"$": "texto"}; vale a chave do pai.
        if (typeof v === "object" && typeof v.$ === "string") return visita(v.$, chave);
        if (typeof v === "object") for (const [k, x] of Object.entries(v)) visita(x, k);
    };
    visita(data?.responseBody ?? data);
    return achados.find((s) => /\.zip$/i.test(s)) || achados[0] || null;
}

export function mascarar(linha) {
    return linha.replace(/((?:pass(?:word)?|senha|secret|token|authorization)["']?\s*[:=]\s*["']?)[^\s"'&,;<]+/gi, "$1***");
}

// Filtra o texto do log. janela.inicio/fim: "YYYY-MM-DD HH:mm:ss" (ou só "HH:mm:ss",
// que casa com qualquer data). Linhas sem timestamp (stack trace) acompanham a
// linha de timestamp anterior.
export function filtrarLog(texto, { inicio, fim, contem, maxLinhas = 200 } = {}) {
    const linhas = texto.split(/\r?\n/);
    const re = contem ? new RegExp(contem, "i") : null;
    const normaliza = (s) => (s ? s.trim().replace("T", " ") : null);
    const ini = normaliza(inicio), fi = normaliza(fim);
    const cmp = (data, hora, limite) => {
        if (limite.length <= 8) return hora.localeCompare(limite);
        return `${data} ${hora}`.localeCompare(limite);
    };
    let dentro = !ini && !fi;
    const saida = [];
    for (const l of linhas) {
        const m = TS_LINHA.exec(l);
        if (m) dentro = (!ini || cmp(m[1], m[2], ini) >= 0) && (!fi || cmp(m[1], m[2], fi) <= 0);
        if (dentro && (!re || re.test(l))) saida.push(mascarar(l));
    }
    const total = saida.length;
    // Sem filtro de janela, as últimas linhas são as mais úteis.
    const recorte = ini || fi ? saida.slice(0, maxLinhas) : saida.slice(-maxLinhas);
    return { total, linhas: recorte };
}

async function baixarTemp(nome, session) {
    const url = `${BASE_URL}/mge/downloadTempFile.mge?fileName=${encodeURIComponent(nome)}`;
    const r = await axios.get(url, { headers: { Cookie: `JSESSIONID=${session}` }, responseType: "arraybuffer", timeout: LOG_TIMEOUT_MS, maxRedirects: 0 });
    return Buffer.from(r.data);
}

const ehZip = (b) => b.length > 4 && b.readUInt32LE(0) === 0x04034b50;

// Entradas do ZIP com os metadados que o readZipEntries não expõe (cifra, campo extra).
function entradasBrutas(buf) {
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("Arquivo não é um ZIP válido.");
    const total = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    const out = [];
    for (let n = 0; n < total; n++) {
        if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("Diretório central do ZIP inválido.");
        const flags = buf.readUInt16LE(p + 8), metodo = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
        const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
        const local = buf.readUInt32LE(p + 42);
        const nome = buf.subarray(p + 46, p + 46 + nlen).toString("utf8");
        const extra = buf.subarray(p + 46 + nlen, p + 46 + nlen + xlen);
        const inicio = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        out.push({ nome, flags, metodo, extra, dados: buf.subarray(inicio, inicio + csize) });
        p += 46 + nlen + xlen + clen;
    }
    return out;
}

// AES do padrão WinZip (AE-1/AE-2, método 99): sal + verificador de 2 bytes + dados +
// código de autenticação de 10 bytes. Chaves por PBKDF2-HMAC-SHA1 (1000 iterações);
// cifra AES-CTR com contador little-endian começando em 1.
export function decifrarEntradaAes(entrada, senha) {
    let ae = null;
    for (let i = 0; i + 4 <= entrada.extra.length;) {
        const id = entrada.extra.readUInt16LE(i), tam = entrada.extra.readUInt16LE(i + 2);
        if (id === 0x9901 && tam >= 7) ae = { forca: entrada.extra[i + 8], metodo: entrada.extra.readUInt16LE(i + 9) };
        i += 4 + tam;
    }
    if (!ae) throw new Error("Entrada cifrada sem o campo AES do padrão WinZip.");
    const tamChave = { 1: 16, 2: 24, 3: 32 }[ae.forca];
    if (!tamChave) throw new Error(`Força AES desconhecida (${ae.forca}).`);
    const tamSal = tamChave / 2;
    const d = entrada.dados;
    const sal = d.subarray(0, tamSal), verificador = d.subarray(tamSal, tamSal + 2);
    const cifrado = d.subarray(tamSal + 2, d.length - 10), autenticacao = d.subarray(d.length - 10);
    const material = crypto.pbkdf2Sync(Buffer.from(senha, "utf8"), sal, 1000, tamChave * 2 + 2, "sha1");
    const chave = material.subarray(0, tamChave), chaveHmac = material.subarray(tamChave, tamChave * 2);
    if (!material.subarray(tamChave * 2).equals(verificador)) throw new Error("A senha do pacote de log não confere.");
    const hmac = crypto.createHmac("sha1", chaveHmac).update(cifrado).digest().subarray(0, 10);
    if (!crypto.timingSafeEqual(hmac, autenticacao)) throw new Error("O pacote de log cifrado chegou corrompido (autenticação AES falhou).");
    const ecb = crypto.createCipheriv(`aes-${tamChave * 8}-ecb`, chave, null);
    ecb.setAutoPadding(false);
    const claro = Buffer.alloc(cifrado.length);
    const contador = Buffer.alloc(16);
    for (let off = 0, n = 1; off < cifrado.length; off += 16, n++) {
        contador.fill(0);
        contador.writeUInt32LE(n >>> 0, 0);
        contador.writeUInt32LE(Math.floor(n / 0x100000000), 4);
        const fluxo = ecb.update(contador);
        for (let k = 0; k < 16 && off + k < cifrado.length; k++) claro[off + k] = cifrado[off + k] ^ fluxo[k];
    }
    if (ae.metodo === 0) return claro;
    if (ae.metodo === 8) return zlib.inflateRawSync(claro);
    throw new Error(`Compressão ${ae.metodo} não suportada dentro do pacote cifrado.`);
}

// Pacote com senha: um ZIP cifrado que contém o ZIP original do log.
export function abrirPacoteProtegido(zip, senha) {
    const cifradas = entradasBrutas(zip).filter((e) => e.metodo === 99 || (e.flags & 1));
    if (!cifradas.length) return zip;
    const interno = decifrarEntradaAes(cifradas[0], senha);
    if (!ehZip(interno)) throw new Error("O conteúdo decifrado não é o ZIP do log.");
    return interno;
}

// Mensagem do ERP + orientação. A recusa do getLog acontece dentro do ERP (o MCP só
// chama o serviço da tela); o diagnóstico vem do server.log lido direto no servidor.
export function explicarRecusa(mensagem) {
    const m = String(mensagem || "sem mensagem");
    const base = `O ERP recusou a geração do pacote de log (AdministracaoServidorSP.getLog): ${m}.`;
    if (/NullPointerException/i.test(m)) {
        return `${base} A falha é interna do ERP, a mesma que a tela Administração do Servidor teria ao baixar o log; o MCP não tem como contorná-la. Para achar a causa, copie o server.log direto do servidor (pasta standalone/log do WildFly) e procure o stack trace de AdministracaoServidorSP logo após o horário desta tentativa.`;
    }
    return base;
}

export async function obterZipDoLog() {
    // Cada tentativa gera um ZIP novo; sessão inválida refaz login uma vez.
    for (let tentativa = 0; tentativa < 2; tentativa++) {
        const senha = crypto.randomBytes(18).toString("base64url");
        let res;
        try {
            res = await callJson("AdministracaoServidorSP.getLog", {
                clientinfo: { flashplayer: { version: "Não identificado" }, browser: { version: "157.0.0.0", name: "Chrome" } },
                passwordZip: senha, fromHTML5: true
            }, { resourceID: RESOURCE_ID, timeoutMs: LOG_TIMEOUT_MS });
        } catch (e) {
            if (e.code === "ECONNABORTED" || /timeout/i.test(e.message)) {
                return { erro: `O ERP não terminou de montar o pacote de log em ${Math.round(LOG_TIMEOUT_MS / 1000)} s (o getLog junta server.log, dump de threads e estatísticas). O servidor pode estar sobrecarregado; tente de novo em alguns minutos. O limite é ajustável por SANKHYA_LOG_TIMEOUT_MS.` };
            }
            throw e;
        }
        if (!res?.ok) return { erro: explicarRecusa(res?.error || JSON.stringify(res?.data)?.slice(0, 400)) };
        const nome = extrairNomeArquivo(res.data);
        if (!nome) return { erro: "O getLog respondeu sem nome de arquivo reconhecível.", bruto: JSON.stringify(res.data).slice(0, 1500) };
        const session = await getSession(tentativa > 0);
        const baixado = await baixarTemp(nome, session);
        if (ehZip(baixado)) {
            try { return { zip: abrirPacoteProtegido(baixado, senha), nome, protegido: /_logWithPass\.zip$/i.test(nome) }; }
            catch (e) { return { erro: `O pacote de log veio protegido por senha (Proteção Avançada de Dados) e não pôde ser aberto: ${e.message}` }; }
        }
        const zip = baixado;
        log({ level: "warn", msg: "downloadTempFile não devolveu ZIP; refazendo login", nome, bytes: zip.length });
        if (tentativa === 1) return { erro: "O download do log não devolveu um ZIP mesmo após novo login.", bruto: zip.subarray(0, 300).toString("utf8") };
        await getSession(true);
    }
    return { erro: "Falha inesperada ao baixar o log." };
}

export default [
    {
        definition: {
            name: "mge_servidor_log",
            description: "LEITURA: lê o log do servidor do ERP (server.log do WildFly e demais *.log do pacote) pela tela Administração do Servidor, para diagnosticar recusas que o ERP não explica (ex.: DatasetSP.save de JAR, 'Erro interno'). Sempre faz login/revalida a sessão. Use janelaInicio/janelaFim (\"YYYY-MM-DD HH:mm:ss\" ou \"HH:mm:ss\") com o minuto da tentativa e contem (regex) para filtrar. Sem janela devolve as últimas linhas. Sem argumentos lista os arquivos de log do pacote. Só devolve arquivos .log; mascara senhas/tokens. Funciona com a Proteção Avançada de Dados ligada (pacote com senha). Se o ERP recusar (ex.: NullPointerException), a falha é do próprio ERP: leia o server.log direto no servidor.",
            inputSchema: {
                type: "object",
                properties: {
                    arquivo: { type: "string", description: "Nome da entrada do ZIP a ler (ex.: server.log). Omita para listar os logs; use \"server.log\" quando existir." },
                    janelaInicio: { type: "string", description: "Início da janela: \"YYYY-MM-DD HH:mm:ss\" ou \"HH:mm:ss\"." },
                    janelaFim: { type: "string", description: "Fim da janela, mesmo formato." },
                    contem: { type: "string", description: "Regex (sem diferenciar maiúsculas) que a linha deve casar. Ex.: \"ArquivoModulo|CARuntime|Exception\"." },
                    maxLinhas: { type: "number", description: `Máximo de linhas devolvidas (padrão 200, máx ${MAX_LINHAS}).` }
                }
            }
        },
        handler: async (args = {}) => {
            if (args.contem) { try { new RegExp(args.contem); } catch { return errorResult("O filtro 'contem' não é uma expressão regular válida."); } }
            const maxLinhas = Math.min(Math.max(Number(args.maxLinhas) || 200, 1), MAX_LINHAS);
            const r = await obterZipDoLog();
            if (r.erro) return errorResult(r.bruto ? `${r.erro} Resposta: ${r.bruto}` : r.erro);
            let entradas;
            try { entradas = readZipEntries(r.zip); } catch (e) { return errorResult(`O ZIP do log não pôde ser lido (${e.message}).`); }
            const logs = [...entradas.keys()].filter(ehLog);
            const ignorados = [...entradas.keys()].filter((n) => !ehLog(n) && !n.endsWith("/"));
            if (!args.arquivo) {
                return jsonResult({ arquivoZip: r.nome, protegidoPorSenha: !!r.protegido, bytesZip: r.zip.length, logs: logs.map((n) => ({ nome: n, bytes: entradas.get(n)?.length ?? null })), naoExibidos: ignorados });
            }
            const alvo = logs.find((n) => n === args.arquivo) || logs.find((n) => n.endsWith("/" + args.arquivo));
            if (!alvo) return errorResult(`Arquivo '${args.arquivo}' não é um log do pacote. Logs disponíveis: ${logs.join(", ") || "nenhum"}.`);
            const conteudo = entradas.get(alvo);
            if (!conteudo) return errorResult(`A entrada '${alvo}' usa compressão não suportada.`);
            const f = filtrarLog(conteudo.toString("utf8"), { inicio: args.janelaInicio, fim: args.janelaFim, contem: args.contem, maxLinhas });
            let texto = f.linhas.join("\n");
            let truncado = f.total > f.linhas.length;
            if (Buffer.byteLength(texto) > MAX_BYTES_SAIDA) { texto = texto.slice(-MAX_BYTES_SAIDA); truncado = true; }
            return jsonResult({ arquivo: alvo, linhasCasadas: f.total, linhasDevolvidas: f.linhas.length, truncado, log: texto });
        }
    }
];
