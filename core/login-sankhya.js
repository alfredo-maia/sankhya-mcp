// Único lugar que manda usuário e senha ao Sankhya (MobileLoginSP.login).
//
// O Sankhya bloqueia o usuário por dias depois de poucas senhas recusadas (padrão: 3; Central de
// Ajuda 360044109694), e o MCP tentava entrar a cada chamada. Aqui, uma recusa pausa novos logins
// da MESMA credencial por 30 min, depois 60 e 120. A pausa fica em arquivo porque a mesma conta é
// usada por mais de um processo (leitura, escrita, pessoas diferentes). Credencial corrigida no
// portal tem outra chave: vale na hora. Rede, HTTP 5xx, página HTML e licença não são recusa da senha.
import axios from 'axios';
import { mesmoServidor } from './mesmo-servidor.js';
import fs from 'node:fs';
import path from 'node:path';
import { COOKIES_PATH, HTTP_TIMEOUT_MS, log } from './config.js';
import { credentialTag } from './upstream-fingerprint.js';

const ESPERAS_MIN = [30, 60, 120];
const PASSAGEIRA = /licen.{1,2}a|simult.{1,2}ne/i;
const naMemoria = new Map(); // só quando o arquivo não pôde ser gravado
const filas = new Map(); // um login por vez em cada conta: o segundo já encontra a pausa do primeiro

const arquivoDe = (c) => path.join(process.env.SANKHYA_LOGIN_PARADA_DIR || path.dirname(COOKIES_PATH),
    `login-${credentialTag(c.baseUrl, c.usuario, c.senha)}.json`);

function lerParada(arq) {
    const memoria = naMemoria.get(arq) ?? null;
    try {
        const p = JSON.parse(fs.readFileSync(arq, 'utf8'));
        if (Number.isFinite(p?.ate) && Number.isInteger(p?.vezes) && !(memoria?.ate > p.ate)) return p;
    } catch { /* sem arquivo ou ilegível */ }
    return memoria;
}

function gravarParada(arq, parada) {
    try {
        fs.mkdirSync(path.dirname(arq), { recursive: true, mode: 0o700 });
        // troca inteira: disco cheio no meio da gravação não apaga a pausa que já estava lá
        const novo = `${arq}.${process.pid}`;
        fs.writeFileSync(novo, JSON.stringify(parada), { mode: 0o600 });
        fs.renameSync(novo, arq);
        naMemoria.delete(arq);
    } catch (e) {
        naMemoria.set(arq, parada);
        log({ level: 'error', msg: 'pausa de login ficou só na memória', error: e.message });
    }
}

function limparParada(arq) {
    naMemoria.delete(arq);
    try { fs.rmSync(arq, { force: true }); } catch { /* vence sozinha */ }
}

const hora = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });

const erroPausado = (usuario, { ate, motivo }) => new Error(`Falha no login Sankhya (usuário ${usuario}): ${motivo} `
    + `Novas tentativas pausadas até ${hora(ate)} (horário de Brasília), para não bloquear o usuário no Sankhya. Não repita a chamada: `
    + 'peça ao responsável para conferir a senha no portal snkia ou o bloqueio do usuário no Sankhya (tela Usuários).');

/** Mensagem do ERP em uma linha curta, sem a senha. */
function motivoDe(data, senha) {
    const m = data?.statusMessage?.$ ?? data?.statusMessage;
    let t = typeof m === 'string' ? m : '';
    if (senha) t = t.split(senha).join('***');
    t = t.replace(/\s+/g, ' ').trim();
    return t ? `o Sankhya respondeu "${t.slice(0, 250)}".` : 'o Sankhya não aceitou o login e não disse o motivo.';
}

/**
 * Faz o login e devolve a resposta do ERP com a sessão. Recusado ou em pausa: exceção "Falha no login Sankhya".
 * @param {{baseUrl:string, usuario:string, senha:string, host?:string, manterConectado?:boolean}} c
 *   `host`: nó do cluster que recebe a chamada; a conta (e a pausa) é a mesma de baseUrl.
 */
export function entrarNoSankhya(c) {
    const arq = arquivoDe(c);
    const vez = (filas.get(arq) ?? Promise.resolve()).then(() => entrar(c, arq));
    const fim = vez.catch(() => {}).then(() => { if (filas.get(arq) === fim) filas.delete(arq); });
    filas.set(arq, fim);
    return vez;
}

async function entrar(c, arq) {
    const parada = lerParada(arq);
    if (parada && parada.ate > Date.now()) throw erroPausado(c.usuario, parada);

    let data;
    try {
        const url = `${c.host ?? c.baseUrl}/mge/service.sbr?outputType=json&serviceName=MobileLoginSP.login`;
        ({ data } = await axios.post(url, {
            serviceName: 'MobileLoginSP.login',
            requestBody: { NOMUSU: { $: c.usuario }, INTERNO: { $: c.senha }, ...(c.manterConectado === false ? {} : { KEEPCONNECTED: { $: 'S' } }) },
        }, { headers: { 'Content-Type': 'application/json;charset=UTF-8', Accept: 'application/json' }, timeout: HTTP_TIMEOUT_MS, ...mesmoServidor(url) }));
    } catch (e) {
        const http = e.response?.status;
        if (!http) throw e; // rede ou tempo esgotado: não há resposta do ERP
        // Sem o corpo da resposta, que pode repetir a senha. A frase não diz "Falha no login": ela trava a sessão do agente (login-block.js).
        if (http !== 401 && http !== 403) throw new Error(`O Sankhya não completou o login: respondeu HTTP ${http}. Não conta como acesso recusado; tente de novo em alguns minutos.`);
        data = { status: '0', statusMessage: `HTTP ${http}` };
    }
    if (String(data?.status) === '1' && data?.responseBody?.jsessionid?.$) {
        limparParada(arq);
        return data;
    }
    const motivo = motivoDe(data, c.senha);
    log({ level: 'error', msg: 'login Sankhya falhou', motivo });
    const recusa = data && typeof data === 'object' && 'status' in data && !PASSAGEIRA.test(motivo);
    if (!recusa) throw new Error(`Falha no login Sankhya (usuário ${c.usuario}): ${motivo}`);
    const vezes = (parada?.vezes ?? 0) + 1;
    const nova = { vezes, motivo, ate: Date.now() + ESPERAS_MIN[Math.min(vezes, ESPERAS_MIN.length) - 1] * 60_000 };
    gravarParada(arq, nova);
    throw erroPausado(c.usuario, nova);
}
