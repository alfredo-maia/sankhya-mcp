// Gravação enviada e sem resposta: ninguém sabe se o Sankhya concluiu. Repetir pode duplicar o
// lançamento, então o envio não é refeito e quem chamou recebe a orientação de conferir antes.
import { AsyncLocalStorage } from 'node:async_hooks';
import { READ_TOOLS } from './tool-policy.js';

// Dentro de ferramenta de leitura nenhum envio é gravação, qualquer que seja o serviço.
const ferramenta = new AsyncLocalStorage();
export const executarFerramenta = (nome, fn) => ferramenta.run(nome, fn);

// Serviços que só leem, para as consultas feitas por ferramenta que grava. Fora daqui, na dúvida, conta como gravação.
const LEITURAS = new Set([
    'DbExplorerSP.executeQuery', 'ConsultaProdutosSP.consultaProdutos', 'ConfiguracaoMenuSP.montarMenu', 'KardexSP.gerarKardex',
    'CentralVendaRapidaSP.simularValoresNota', 'AcaoProgramadaSP.procedureExists', 'MobileLoginSP.login', 'MobileLoginSP.logout',
]);
const soLe = (servico) => LEITURAS.has(servico) || /\.(get|load|list|find|verifica|abre|exportar)([A-Z]|$)/.test(servico);

export const ehGravacao = (servico, { leitura = false } = {}) => !leitura && !READ_TOOLS.has(ferramenta.getStore()) && !soLe(servico);

// O acento pode chegar trocado e a mensagem, em base64.
const NEGADO = /^(FORBIDDEN|(Erro interno[.:] )?N.{1,3}o autorizado\.?|Sess.{1,3}o (expirada|inv.{1,3}lida)\.?)$/i;
const acessoNegado = (msg) => typeof msg === 'string' && (NEGADO.test(msg.trim()) || NEGADO.test(Buffer.from(msg, 'base64').toString('latin1').trim()));

/** Lê a resposta (JSON ou XML) só se ela for do Sankhya para este serviço; senão devolve null. */
function respostaDoSankhya(data, servico) {
    let r = data;
    if (typeof data === 'string') {
        const atributos = /^\s*(?:<\?xml[^>]*\?>\s*)?<serviceResponse\b([^>]*)>/i.exec(data)?.[1];
        if (atributos === undefined) return null;
        r = { serviceName: /\bserviceName="([^"]*)"/.exec(atributos)?.[1], status: /\bstatus="([^"]*)"/.exec(atributos)?.[1],
            statusMessage: /<statusMessage>\s*(?:<!\[CDATA\[)?([^\]<]*)/i.exec(data)?.[1] };
    }
    if (typeof r?.status !== 'string' || (r.serviceName !== undefined && r.serviceName !== servico)) return null;
    return { identificada: r.serviceName === servico, status: r.status, mensagem: r.statusMessage?.$ ?? r.statusMessage };
}

/** Prova de que a sessão foi recusada antes de o serviço rodar: status 3 do Sankhya com a mensagem conhecida. */
export function sessaoRecusada(data, servico) {
    const r = respostaDoSankhya(data, servico);
    return r?.status === '3' && acessoNegado(r.mensagem);
}

/** O Sankhya negou o acesso à ação antes de executá-la. */
export function acaoRecusada(data, servico) {
    const r = respostaDoSankhya(data, servico);
    return !!r?.identificada && ['0', '3'].includes(r.status) && acessoNegado(r.mensagem);
}

/** A resposta é uma recusa (status 0 ou 3) do próprio Sankhya? */
export const recusaDoSankhya = (data, servico) => ['0', '3'].includes(respostaDoSankhya(data, servico)?.status);

/** Página no lugar da resposta de uma gravação: não diz se ela foi recebida. */
export function conferirPagina(data, servico, opcoes) {
    if (typeof data === 'string' && /<html/i.test(data) && !/^\s*<(\?xml|serviceResponse)/i.test(data) && ehGravacao(servico, opcoes)) throw new GravacaoSemResposta(`${servico} foi enviado ao Sankhya, mas voltou uma página no lugar da resposta.`);
}

// Conexão que nem abriu, certificado recusado ou desvio para outro servidor: nada foi gravado.
const naoSaiu = (e) => /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPROTO)$|CERT|TLS|SSL|REDIRECT/.test(e.code ?? '') || /outro servidor/.test(e.message);
// Erro do servidor ou de um intermediário: não diz se o Sankhya chegou a gravar.
const semResposta = (http) => http === 408 || http >= 500;

const ORIENTACAO = 'A gravação pode ter sido concluída ou ainda estar rodando lá. Não repita: consulte primeiro se o registro foi gravado e só envie de novo se ele não estiver lá.';

export class GravacaoSemResposta extends Error {
    constructor(oque, causa) {
        super(`${oque} ${ORIENTACAO}`);
        this.name = 'GravacaoSemResposta';
        this.cause = causa;
    }
}

/** Prova de que nada foi gravado. Só com ela a gravação pode seguir por outro caminho. */
export class NadaGravado extends Error {}

/** Troca o erro do envio pelo aviso quando era gravação e ela ficou sem resposta; senão devolve o mesmo erro. */
export function erroDeEnvio(e, servico, opcoes) {
    if (!ehGravacao(servico, opcoes)) return e;
    // login e token também passam por aqui; se foram eles que falharam, a gravação não saiu
    if (!String(e?.config?.url ?? '').includes(`serviceName=${servico}`)) return e;
    const http = e.response?.status;
    const semProva = [401, 403].includes(http) && !sessaoRecusada(e.response.data, servico);
    if (http ? !semResposta(http) && !semProva : naoSaiu(e) || !e.request) return e;
    const motivo = http ? `a resposta foi HTTP ${http}` : ['ECONNABORTED', 'ETIMEDOUT'].includes(e.code) ? `não houve resposta em ${Math.round(e.config.timeout / 1000)} s` : 'a conexão caiu antes da resposta';
    return new GravacaoSemResposta(`${servico} foi enviado ao Sankhya, mas ${motivo}.`, e);
}

// Códigos do SDK do MCP: conexão encerrada e prazo esgotado.
const FILHO_SEM_RESPOSTA = new Set([-32000, -32001]);

/** Chama a ferramenta no processo do cliente. Gravação confirmada que ficou sem resposta vira aviso, não "timeout". */
export async function chamarFilho(filho, pedido, opcoes) {
    try {
        return await filho.callTool(pedido, undefined, opcoes);
    } catch (e) {
        if (!FILHO_SEM_RESPOSTA.has(e?.code) || pedido.arguments?.confirm !== true || READ_TOOLS.has(pedido.name)) throw e;
        return { isError: true, content: [{ type: 'text', text: `${pedido.name} foi iniciada, mas não terminou de responder. ${ORIENTACAO}` }] };
    }
}
