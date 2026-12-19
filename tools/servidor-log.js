// Leitura do log do servidor (tela "Administração do Servidor",
// resource br.com.sankhya.core.cfg.AdministracaoServidor).
//
// Fluxo da tela: AdministracaoServidorSP.getLog gera um ZIP no temp do servidor e
// devolve o nome; o ZIP sai por /mge/downloadTempFile.mge?fileName=. Todo o fluxo
// passa por getSession()/callJson: login obrigatório e refeito quando a sessão
// expira (resposta de login, status 3, HTTP 401/403).
//
// O pacote de produção é grande (Social, 12/12/2026: 295 MB, ~16 min de download, com
// logs de auditoria .ald de 100 a 500 MB). Por isso a leitura roda em segundo plano: o
// pacote vai para um diretório temporário (limite SANKHYA_LOG_MAX_MB), o server.log é
// lido em fluxo, só os blocos de erro (linha + stack trace) ficam, agrupados, e o
// diretório é apagado em seguida. A chamada espera até SANKHYA_LOG_WAIT_MS; se a leitura
// não acabou, responde "em andamento" e a chamada seguinte pega o resultado.
//
// O ZIP traz também arquivos que NÃO são log (ex.: mge-ds.xml, com a credencial do
// banco). Esta tool nunca os lê nem devolve, e mascara valores de password/senha/token.
//
// Proteção Avançada de Dados (parâmetro PROTDADOSAVANC, 4.36): ligada, o getLog
// recompacta o pacote num ZIP com senha (zip4j, AES-256 do padrão WinZip, com o ZIP
// original dentro) e recusa senha vazia. Por isso cada chamada envia uma senha
// aleatória, que só existe na memória do MCP, e decifra o pacote aqui.
import axios from "axios";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { BASE_URL, log } from "../core/config.js";
import { getSession, GATEWAY_SEM_SESSAO } from "../core/session.js";
import { isGatewayTransport } from "../core/gateway.js";
import { callJson, errorResult, jsonResult } from "../core/http.js";
import {
    mascarar, ehZipArquivo, entradasDoZip, etapasDaEntrada, decifrarEntradaParaArquivo,
    lerLinhas, criarColetorDeErros, selecionarStacks, limitador, LimiteExcedido
} from "../core/log-pacote.js";

export { mascarar };
export const RESOURCE_ID = "br.com.sankhya.core.cfg.AdministracaoServidor";
const MAX_STACKS = 50;
const MAX_BYTES_SAIDA = 200 * 1024;
const PREFIXO_TEMP = "snkia-log-";
// Montar o pacote leva de 10 a 22 s em homologação e 133 s em produção da Social
// (12/12/2026). Roda em segundo plano, mas continua com limite próprio.
export const LOG_TIMEOUT_MS = Number(process.env.SANKHYA_LOG_TIMEOUT_MS || 280000);
// Lidos a cada uso (os testes ajustam pelo ambiente).
const cfg = () => ({
    // produção da Social: pacote de 295 MB, ~16 min de download (12/12/2026)
    maxBytes: Number(process.env.SANKHYA_LOG_MAX_MB || 500) * 1048576,
    downloadMs: Number(process.env.SANKHYA_LOG_DOWNLOAD_TIMEOUT_MS || 30 * 60000),
    // quanto cada chamada espera pelo resultado; abaixo dos 300 s do gateway (core/tool-timeouts.js)
    esperaMs: Number(process.env.SANKHYA_LOG_WAIT_MS || 240000),
    // resultado reaproveitado por chamadas seguintes (outros filtros) sem baixar de novo
    cacheMs: Number(process.env.SANKHYA_LOG_CACHE_MS || 30 * 60000)
});

const ehLog = (nome) => /\.log(\.\d+)?$/i.test(nome) || /(^|\/)server\.log/i.test(nome);
const ehServerLog = (nome) => /(^|\/)server\.log(\.[\w-]+)?$/i.test(nome);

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

async function baixarParaArquivo(nome, session, destino, estado) {
    const { maxBytes, downloadMs } = cfg();
    const url = `${BASE_URL}/mge/downloadTempFile.mge?fileName=${encodeURIComponent(nome)}`;
    // Sem o timeout do axios: ele corta o download inteiro, e o de produção leva ~16 min.
    // Valem o prazo total e o de inatividade (o ERP parou de mandar bytes).
    const parado = new AbortController();
    let relogio;
    const armar = () => { clearTimeout(relogio); relogio = setTimeout(() => parado.abort(new Error(`o ERP parou de enviar o pacote de log por ${Math.round(LOG_TIMEOUT_MS / 1000)} s`)), LOG_TIMEOUT_MS); };
    armar();
    try {
        const r = await axios.get(url, {
            headers: { Cookie: `JSESSIONID=${session}` }, responseType: "stream", maxRedirects: 0,
            signal: AbortSignal.any([AbortSignal.timeout(downloadMs), parado.signal])
        });
        estado.bytesTotal = Number(r.headers["content-length"]) || null;
        if (estado.bytesTotal && estado.bytesTotal > maxBytes) {
            r.data.destroy();
            throw new LimiteExcedido(maxBytes, `O pacote de log (${Math.round(estado.bytesTotal / 1048576)} MB)`);
        }
        await pipeline(r.data, limitador(maxBytes, "O download do pacote de log", (n) => { estado.bytesBaixados = n; armar(); }),
            fs.createWriteStream(destino, { mode: 0o600 }));
    } catch (e) {
        if (parado.signal.aborted) throw new Error(`Download do log interrompido: ${parado.signal.reason.message}.`);
        if (e.name === "TimeoutError" || e.name === "AbortError" || e.code === "ERR_CANCELED") throw new Error(`O download do pacote de log passou de ${Math.round(downloadMs / 60000)} min (SANKHYA_LOG_DOWNLOAD_TIMEOUT_MS).`);
        throw e;
    } finally {
        clearTimeout(relogio);
    }
}

// Restos de leituras interrompidas (processo reiniciado no meio) não ficam ocupando disco.
async function limparTempsAntigos() {
    const base = os.tmpdir();
    for (const nome of await fsp.readdir(base).catch(() => [])) {
        if (!nome.startsWith(PREFIXO_TEMP)) continue;
        const p = path.join(base, nome);
        const st = await fsp.stat(p).catch(() => null);
        if (st && Date.now() - st.mtimeMs > 2 * 3600000) await fsp.rm(p, { recursive: true, force: true }).catch(() => {});
    }
}

/** Gera o pacote no ERP, baixa para o disco, extrai os erros do server.log e apaga tudo. */
async function lerPacote(estado) {
    // o download do pacote exige JSESSIONID: no modo API Gateway recusa antes de o
    // ERP montar o pacote (que pode levar minutos)
    if (isGatewayTransport()) throw new Error(GATEWAY_SEM_SESSAO);
    await limparTempsAntigos();
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), PREFIXO_TEMP));
    try {
        for (let tentativa = 0; tentativa < 2; tentativa++) {
            estado.fase = "montando o pacote no ERP";
            const senha = crypto.randomBytes(18).toString("base64url");
            let res;
            try {
                res = await callJson("AdministracaoServidorSP.getLog", {
                    clientinfo: { flashplayer: { version: "Não identificado" }, browser: { version: "157.0.0.0", name: "Chrome" } },
                    passwordZip: senha, fromHTML5: true
                }, { resourceID: RESOURCE_ID, timeoutMs: LOG_TIMEOUT_MS });
            } catch (e) {
                if (e.code === "ECONNABORTED" || /timeout/i.test(e.message)) {
                    throw new Error(`O ERP não terminou de montar o pacote de log em ${Math.round(LOG_TIMEOUT_MS / 1000)} s (o getLog junta server.log, dump de threads e estatísticas). O servidor pode estar sobrecarregado; tente de novo em alguns minutos. O limite é ajustável por SANKHYA_LOG_TIMEOUT_MS.`);
                }
                throw e;
            }
            if (!res?.ok) throw new Error(explicarRecusa(res?.error || JSON.stringify(res?.data)?.slice(0, 400)));
            const nome = extrairNomeArquivo(res.data);
            if (!nome) throw new Error(`O getLog respondeu sem nome de arquivo reconhecível. Resposta: ${JSON.stringify(res.data).slice(0, 1500)}`);

            estado.fase = "baixando o pacote";
            const pacote = path.join(dir, "pacote.zip");
            await baixarParaArquivo(nome, await getSession(tentativa > 0), pacote, estado);
            if (!(await ehZipArquivo(pacote))) {
                log({ level: "warn", msg: "downloadTempFile não devolveu ZIP; refazendo login", nome, bytes: estado.bytesBaixados });
                if (tentativa === 1) throw new Error("O download do log não devolveu um ZIP mesmo após novo login.");
                await getSession(true);
                continue;
            }
            const bytesPacote = (await fsp.stat(pacote)).size;
            let zip = pacote;
            const cifradas = (await entradasDoZip(pacote)).filter((e) => e.metodo === 99 || (e.flags & 1));
            if (cifradas.length) {
                estado.fase = "decifrando o pacote";
                zip = path.join(dir, "interno.zip");
                try { await decifrarEntradaParaArquivo(pacote, cifradas[0], senha, zip, cfg().maxBytes); }
                catch (e) { throw new Error(`O pacote de log veio protegido por senha (Proteção Avançada de Dados) e não pôde ser aberto: ${e.message}`); }
                await fsp.rm(pacote, { force: true });
                if (!(await ehZipArquivo(zip))) throw new Error("O conteúdo decifrado não é o ZIP do log.");
            }

            estado.fase = "lendo os erros do server.log";
            const entradas = await entradasDoZip(zip);
            const logs = entradas.filter((e) => ehLog(e.nome));
            const lidos = logs.filter((e) => ehServerLog(e.nome));
            const coletor = criarColetorDeErros();
            for (const e of lidos) {
                coletor.arquivo(e.nome);
                await lerLinhas(etapasDaEntrada(zip, e), coletor.linha);
            }
            return {
                arquivoZip: nome, protegidoPorSenha: cifradas.length > 0, bytesPacote,
                logs: logs.map((e) => ({ nome: e.nome, bytes: e.usize })),
                naoExibidos: entradas.filter((e) => !ehLog(e.nome) && !e.nome.endsWith("/")).map((e) => e.nome),
                lidos: lidos.map((e) => e.nome),
                ...coletor.fim()
            };
        }
        throw new Error("Falha inesperada ao baixar o log.");
    } finally {
        await fsp.rm(dir, { recursive: true, force: true });
    }
}

// Uma leitura por processo (cada cliente tem o seu): chamadas seguintes acompanham a mesma.
let leitura = null;

function iniciarLeitura() {
    const estado = { inicio: Date.now(), fase: "iniciando", bytesBaixados: 0, bytesTotal: null };
    estado.promessa = lerPacote(estado).then(
        (r) => { estado.resultado = r; log({ msg: "log do servidor lido", bytes: r.bytesPacote, erros: r.blocosDeErro, grupos: r.grupos.length, ms: Date.now() - estado.inicio }); },
        (e) => { estado.erro = e.message || String(e); log({ level: "warn", msg: "leitura do log falhou", erro: estado.erro }); }
    ).finally(() => { estado.fim = Date.now(); });
    return estado;
}

async function esperar(promessa, ms) {
    let t;
    await Promise.race([promessa, new Promise((r) => { t = setTimeout(r, ms); t.unref?.(); })]);
    clearTimeout(t);
}

const mb = (n) => (n == null ? null : Math.round(n / 104857.6) / 10);
const seg = (ms) => Math.round(ms / 1000);

function emAndamento(l) {
    const pct = l.bytesTotal ? Math.round((100 * l.bytesBaixados) / l.bytesTotal) : null;
    return {
        status: "em andamento",
        fase: l.fase,
        decorridoSeg: seg(Date.now() - l.inicio),
        baixadoMB: mb(l.bytesBaixados), totalMB: mb(l.bytesTotal), percentual: pct,
        orientacao: "O pacote continua sendo lido em segundo plano. Chame mge_servidor_log de novo (mesmos filtros) em alguns minutos para receber as stack traces; em produção o pacote pode levar mais de 15 min."
    };
}

export default [
    {
        definition: {
            name: "mge_servidor_log",
            description: "LEITURA: busca as stack traces de erro do server.log do ERP (WildFly) pela tela Administração do Servidor, para diagnosticar recusas que o ERP não explica (ex.: DatasetSP.save de JAR, NullPointerException, 'Erro interno'). O pacote é gerado no ERP, baixado em segundo plano para o disco (limite de 500 MB), lido em fluxo e apagado; só os blocos de erro (linha + stack trace) ficam, agrupados, por 30 min. Em produção o pacote leva minutos: se a resposta vier 'em andamento', chame de novo depois. Use contem (regex, ex.: \"NullPointerException|AdministracaoServidor\") e janelaInicio/janelaFim (\"YYYY-MM-DD HH:mm:ss\" ou \"HH:mm:ss\") para devolver só a stack trace certa; atualizar=true baixa um pacote novo. Mascara senhas/tokens e nunca devolve arquivos que não são log.",
            inputSchema: {
                type: "object",
                properties: {
                    contem: { type: "string", description: "Regex (sem diferenciar maiúsculas) que a stack trace deve conter. Ex.: \"NullPointerException\", \"ArquivoModulo|CARuntime\"." },
                    janelaInicio: { type: "string", description: "Início da janela: \"YYYY-MM-DD HH:mm:ss\" ou \"HH:mm:ss\"." },
                    janelaFim: { type: "string", description: "Fim da janela, mesmo formato." },
                    maxStacks: { type: "number", description: `Máximo de stack traces distintas devolvidas, as mais recentes primeiro (padrão 5, máx ${MAX_STACKS}).` },
                    atualizar: { type: "boolean", description: "Baixa um pacote novo em vez de reaproveitar a leitura dos últimos 30 min." }
                }
            }
        },
        handler: async (args = {}) => {
            if (args.contem) { try { new RegExp(args.contem); } catch { return errorResult("O filtro 'contem' não é uma expressão regular válida."); } }
            const maxStacks = Math.min(Math.max(Number(args.maxStacks) || 5, 1), MAX_STACKS);
            const { esperaMs, cacheMs } = cfg();
            if (leitura?.fim && (leitura.erro || args.atualizar || Date.now() - leitura.fim > cacheMs)) leitura = null;
            if (!leitura) leitura = iniciarLeitura();
            const atual = leitura;
            await esperar(atual.promessa, esperaMs);
            if (!atual.fim) return jsonResult(emAndamento(atual));
            if (atual.erro) { if (leitura === atual) leitura = null; return errorResult(atual.erro); }
            const r = atual.resultado;
            const sel = selecionarStacks(r.grupos, { contem: args.contem, inicio: args.janelaInicio, fim: args.janelaFim, max: maxStacks });
            const saida = {
                status: "pronto",
                lidoHaSeg: seg(Date.now() - atual.fim),
                arquivoZip: r.arquivoZip, protegidoPorSenha: r.protegidoPorSenha, pacoteMB: mb(r.bytesPacote),
                lidos: r.lidos, periodoDoLog: r.periodo, linhasLidas: r.linhasLidas,
                blocosDeErro: r.blocosDeErro, stacksDistintas: r.grupos.length,
                stacksQueCasam: sel.total, stacksDevolvidas: sel.stacks.length,
                stacks: sel.stacks,
                outrosLogsNoPacote: r.logs.filter((l) => !r.lidos.includes(l.nome)).length,
                arquivosApagados: true
            };
            if (r.gruposDescartados) saida.aviso = `${r.gruposDescartados} blocos de erro de tipos além do limite de 1000 grupos não foram guardados.`;
            while (Buffer.byteLength(JSON.stringify(saida)) > MAX_BYTES_SAIDA && saida.stacks.length > 1) { saida.stacks.pop(); saida.stacksDevolvidas--; saida.truncado = true; }
            return jsonResult(saida);
        }
    }
];
