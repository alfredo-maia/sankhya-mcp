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
import axios from "axios";
import { BASE_URL, HTTP_TIMEOUT_MS, log } from "../core/config.js";
import { getSession } from "../core/session.js";
import { callJson, errorResult, jsonResult } from "../core/http.js";
import { readZipEntries } from "../core/construtor-telas.js";

export const RESOURCE_ID = "br.com.sankhya.core.cfg.AdministracaoServidor";
const MAX_LINHAS = 2000;
const MAX_BYTES_SAIDA = 200 * 1024;
const TS_LINHA = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/;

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
    const r = await axios.get(url, { headers: { Cookie: `JSESSIONID=${session}` }, responseType: "arraybuffer", timeout: HTTP_TIMEOUT_MS, maxRedirects: 0 });
    return Buffer.from(r.data);
}

const ehZip = (b) => b.length > 4 && b.readUInt32LE(0) === 0x04034b50;

export async function obterZipDoLog() {
    // Cada tentativa gera um ZIP novo; sessão inválida refaz login uma vez.
    for (let tentativa = 0; tentativa < 2; tentativa++) {
        const res = await callJson("AdministracaoServidorSP.getLog", {
            clientinfo: { flashplayer: { version: "Não identificado" }, browser: { version: "157.0.0.0", name: "Chrome" } },
            passwordZip: "", fromHTML5: true
        }, { resourceID: RESOURCE_ID });
        if (!res?.ok) return { erro: `AdministracaoServidorSP.getLog recusado: ${res?.error || JSON.stringify(res?.data)?.slice(0, 400)}` };
        const nome = extrairNomeArquivo(res.data);
        if (!nome) return { erro: "O getLog respondeu sem nome de arquivo reconhecível.", bruto: JSON.stringify(res.data).slice(0, 1500) };
        const session = await getSession(tentativa > 0);
        const zip = await baixarTemp(nome, session);
        if (ehZip(zip)) return { zip, nome };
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
            description: "LEITURA: lê o log do servidor do ERP (server.log do WildFly e demais *.log do pacote) pela tela Administração do Servidor, para diagnosticar recusas que o ERP não explica (ex.: DatasetSP.save de JAR, 'Erro interno'). Sempre faz login/revalida a sessão. Use janelaInicio/janelaFim (\"YYYY-MM-DD HH:mm:ss\" ou \"HH:mm:ss\") com o minuto da tentativa e contem (regex) para filtrar. Sem janela devolve as últimas linhas. Sem argumentos lista os arquivos de log do pacote. Só devolve arquivos .log; mascara senhas/tokens.",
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
                return jsonResult({ arquivoZip: r.nome, bytesZip: r.zip.length, logs: logs.map((n) => ({ nome: n, bytes: entradas.get(n)?.length ?? null })), naoExibidos: ignorados });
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
