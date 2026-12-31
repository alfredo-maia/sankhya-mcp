// Tool: mge_mde_registrar_evento (Manifestação do Destinatário, botão "MD-e" da Central de Notas).
// Serviço e corpo: AcoesMDe.controller.js do Sankhya (docs/specs, "De onde vêm as chamadas").
import { ALLOW_WRITE, log } from '../core/config.js';
import { databaseType } from '../core/database.js';
import { callJson, errorResult, jsonResult } from '../core/http.js';
import { ambiente, consultar, contar, inteiro, mensagemDoErp, texto } from '../core/nota-consulta.js';

const SERVICO = 'ImportacaoXMLNotasSP.registrarManifestacao';
const EVENTOS = { CIENCIA: 210210, CONFIRMACAO: 210200, DESCONHECIMENTO: 210220, NAO_REALIZADA: 210240 };
const NOMES = Object.fromEntries(Object.entries(EVENTOS).map(([nome, cod]) => [cod, nome]));
const IRREVERSIVEIS = new Set(['DESCONHECIMENTO', 'NAO_REALIZADA']);
const REGISTRADO = new Set([135, 136]);
const DUPLICADO = 573;
// O Sankhya grava estas rejeições no log como se fossem manifestação feita (nota cancelada ou denegada).
const REJEITADO_NO_LOG = new Set([650, 651]);
// Mensagens do Sankhya quando a SEFAZ não responde ou devolve uma página no lugar da resposta.
const SEFAZ_MUDA = /Falha ao conectar-se ao servidor de autoriza|Tempo m.ximo excedido|Erro na resposta do webservice/i;
const MAX_NOTAS = 50;
// A SEFAZ pode demorar mais que os 20 s das outras gravações; o gateway corta a chamada toda em 300 s.
const ESPERA_MS = Number(process.env.SANKHYA_MDE_TIMEOUT_MS) || 60000;
const LIMITE_LOTE_MS = 180000;

function pedido(args) {
    const evento = String(args.evento ?? '').trim().toUpperCase();
    if (!Object.hasOwn(EVENTOS, evento)) throw new Error(`evento deve ser um destes: ${Object.keys(EVENTOS).join(', ')}.`);
    const temNota = args.nunota !== undefined && args.nunota !== null;
    const temChave = args.chave !== undefined && args.chave !== null && args.chave !== '';
    if (temNota === temChave) throw new Error('Informe nunota ou chave, um dos dois.');
    const justificativa = String(args.justificativa ?? '').trim();
    if (evento === 'NAO_REALIZADA' && (justificativa.length < 15 || justificativa.length > 255)) {
        throw new Error('NAO_REALIZADA exige justificativa de 15 a 255 caracteres.');
    }
    if (evento !== 'NAO_REALIZADA' && justificativa) throw new Error('justificativa só vale para NAO_REALIZADA.');
    if (IRREVERSIVEIS.has(evento) && args.permitir_evento_irreversivel !== true) {
        throw new Error(`${evento} não pode ser desfeito na SEFAZ. Confirme com a pessoa e envie permitir_evento_irreversivel=true.`);
    }
    let chave = null; let notas = null;
    if (temChave) {
        chave = String(args.chave).trim();
        if (!/^\d{44}$/.test(chave)) throw new Error('chave deve ter 44 dígitos.');
    } else {
        const lista = Array.isArray(args.nunota) ? args.nunota : [args.nunota];
        notas = lista.map((n) => inteiro(n, 'nunota'));
        if (!notas.length) throw new Error('A lista de nunota está vazia.');
        if (new Set(notas).size !== notas.length) throw new Error('A lista tem nunota repetida.');
        if (notas.length > MAX_NOTAS) throw new Error(`No máximo ${MAX_NOTAS} notas por vez.`);
    }
    return { evento, codigo: EVENTOS[evento], justificativa, chave, notas };
}

/** Transferência entre filiais: a saída e a entrada têm a mesma chave, e só quem recebeu manifesta. */
const emitiu = (nota, chave) => chave.slice(6, 20) === String(nota.CGC ?? '').replace(/\D/g, '').padStart(14, '0');

const REPETIDA = 'Há mais de uma nota recebida com essa chave de acesso; corrija no Sankhya antes de manifestar';

async function lerNotas({ chave, notas }) {
    const filtro = chave ? `C.CHAVENFE = '${chave}'` : `C.NUNOTA IN (${notas.join(', ')})`;
    const linhas = await consultar('SELECT C.NUNOTA, C.CODEMP, C.CODTIPOPER, C.TIPMOV, C.NUMNOTA, C.CHAVENFE, C.STATUSNOTA, E.NFE, S.CGC '
        + `FROM TGFCAB C LEFT JOIN TGFEMP E ON E.CODEMP = C.CODEMP LEFT JOIN TSIEMP S ON S.CODEMP = C.CODEMP WHERE ${filtro}`);
    if (chave) {
        if (!linhas.length) throw new Error('Nenhuma nota com essa chave na Central de Notas.');
        const recebidas = linhas.filter((l) => !emitiu(l, chave));
        if (recebidas.length > 1) throw new Error(`${REPETIDA} (NUNOTA ${recebidas.map((l) => l.NUNOTA).join(', ')}).`);
        return [recebidas[0] ?? linhas[0]];
    }
    const porNumero = new Map(linhas.map((l) => [Number(l.NUNOTA), l]));
    const faltam = notas.filter((n) => !porNumero.has(n));
    if (faltam.length) throw new Error(`Nota não encontrada: NUNOTA ${faltam.join(', ')}.`);
    const chaves = [...new Set(linhas.map((l) => String(l.CHAVENFE ?? '').trim()).filter((c) => /^\d{44}$/.test(c)))];
    const donas = chaves.length ? await consultar(`SELECT C.NUNOTA, C.CHAVENFE, S.CGC FROM TGFCAB C LEFT JOIN TSIEMP S ON S.CODEMP = C.CODEMP WHERE C.CHAVENFE IN (${chaves.map((c) => `'${c}'`).join(', ')})`) : [];
    return notas.map((n) => {
        const l = porNumero.get(n);
        return { ...l, repetidaEm: donas.filter((d) => Number(d.NUNOTA) !== n && d.CHAVENFE === l.CHAVENFE && !emitiu(d, d.CHAVENFE)).map((d) => d.NUNOTA) };
    });
}

const campoXml = (xml, nome) => new RegExp(`<(?:\\w+:)?${nome}>([^<]*)<`).exec(xml ?? '')?.[1] ?? null;

/** Eventos MD-e da chave e mensagens da SEFAZ, sem devolver o XML (tem documento e e-mail de quem assinou). */
async function lerEventos(chave) {
    const xml = databaseType(process.env.SANKHYA_DB_TYPE || 'oracle') === 'oracle' ? 'DBMS_LOB.SUBSTR(L.XMLEVENTO, 3000, 1)' : 'SUBSTRING(CAST(L.XMLEVENTO AS VARCHAR(MAX)), 1, 3000)';
    const [log, mensagens, portal] = await Promise.all([
        consultar(`SELECT L.SEQUENCIA, L.CODEMP, L.TPEVENTO, L.STATUS, L.TPAMB, L.DHEVENTO, L.DHALTER, L.NUMPROTOC, L.CODUSU, ${xml} XMLEV `
            + `FROM TGFMDELOG L WHERE L.CHAVEACESSO = '${chave}' AND L.TPEVENTO IN (${Object.values(EVENTOS).join(', ')}) ORDER BY L.DHALTER, L.SEQUENCIA`),
        consultar(`SELECT M.CODEMP, M.DHRESP, M.SEQUENCIA, M.STATUSRESP, M.MOTIVORESP FROM TGFMDEMSGS M WHERE M.CHAVEACESSO = '${chave}' ORDER BY M.DHRESP, M.SEQUENCIA`),
        // mesma condição com que o Sankhya manda a ciência antes da confirmação
        contar(`SELECT COUNT(*) N FROM TGFIXN I WHERE I.CHAVEACESSO = '${chave}' AND COALESCE(I.SITUACAOMDE, '0') <> '4' AND I.XML IS NULL`),
    ]);
    return {
        eventos: log.map(({ XMLEV, TPEVENTO, ...l }) => {
            const cStat = Number(campoXml(XMLEV, 'cStat')) || null;
            return { evento: NOMES[Number(TPEVENTO)], TPEVENTO: Number(TPEVENTO), ...l, cStat, xMotivo: campoXml(XMLEV, 'xMotivo'), protocolo: l.NUMPROTOC ?? campoXml(XMLEV, 'nProt') };
        }),
        mensagens,
        cienciaAntes: portal > 0,
    };
}

const vale = (e) => !REJEITADO_NO_LOG.has(e.cStat);
const jaTem = (eventos, codigo) => eventos.some((e) => e.TPEVENTO === codigo && vale(e));

/** Por que esta nota não pode receber o evento; null = pode. */
function recusa(nota, chave, eventos, p) {
    if (!/^\d{44}$/.test(chave)) return 'A nota não tem chave de acesso de 44 dígitos.';
    if (chave.slice(20, 22) !== '55') return 'A chave não é de NF-e (modelo 55).';
    if (emitiu(nota, chave)) return 'A nota foi emitida pela própria empresa; só o destinatário manifesta.';
    if (nota.repetidaEm?.length) return `${REPETIDA} (também na NUNOTA ${nota.repetidaEm.join(', ')}).`;
    if (jaTem(eventos, p.codigo)) return `O evento ${p.evento} já está registrado para esta chave.`;
    if (!['1', '2'].includes(String(nota.NFE ?? '').trim())) return 'A empresa não tem o ambiente de NF-e configurado (TGFEMP.NFE).';
    return null;
}

async function situacao(nota, p) {
    const chave = String(nota.CHAVENFE ?? '').trim();
    const lido = /^\d{44}$/.test(chave) ? await lerEventos(chave) : { eventos: [], mensagens: [], cienciaAntes: false };
    const motivo = recusa(nota, chave, lido.eventos, p);
    return {
        lido, motivo,
        resumo: {
            NUNOTA: nota.NUNOTA, CODEMP: nota.CODEMP, CODTIPOPER: nota.CODTIPOPER, NUMNOTA: nota.NUMNOTA, chave, STATUSNOTA: nota.STATUSNOTA,
            ambiente: ambiente(nota), eventosExistentes: lido.eventos, eventoJaRegistrado: jaTem(lido.eventos, p.codigo),
            podeEnviar: !motivo, ...(motivo ? { motivo } : {}),
            ...(p.evento === 'CONFIRMACAO' && lido.cienciaAntes ? { aviso: 'O Sankhya ainda não tem o XML desta nota: ele tenta registrar a CIENCIA na SEFAZ antes da CONFIRMACAO.' } : {}),
        },
    };
}

const corpo = (nota, chave, p) => ({ params: {
    chaveNFe: chave, acao: String(p.codigo), multiRegistros: 'false', codEmp: String(nota.CODEMP), nuNota: String(nota.NUNOTA),
    ...(p.justificativa ? { justificativa: p.justificativa } : {}),
} });

/** Linhas que não existiam antes. Compara contagens: o Sankhya repete SEQUENCIA e horário. */
function novas(antes, depois) {
    const vistas = new Map();
    for (const l of antes) { const k = JSON.stringify(l); vistas.set(k, (vistas.get(k) ?? 0) + 1); }
    return depois.filter((l) => { const k = JSON.stringify(l); const n = vistas.get(k) ?? 0; if (n) vistas.set(k, n - 1); return !n; });
}

async function enviar(nota, s, p) {
    const { chave } = s.resumo;
    let resposta = null; let falha = null;
    try { resposta = await callJson(SERVICO, corpo(nota, chave, p), { module: 'mge', timeoutMs: ESPERA_MS }); } catch (e) { falha = e.message; }
    const mensagemErp = falha ?? ([mensagemDoErp(resposta?.data), texto(resposta?.data?.responseBody?.mensagem)].filter(Boolean).join(' | ') || resposta?.error || '');
    const r = { NUNOTA: nota.NUNOTA, chave, evento: p.evento, ambiente: s.resumo.ambiente, statusErp: resposta?.data?.status ?? null, mensagemErp: mensagemErp || '(o ERP respondeu sem mensagem)' };
    let depois;
    try { depois = await lerEventos(chave); } catch (e) {
        return { ...r, registrado: false, situacao: 'NAO_CONFERIDO', detalhe: `O evento foi enviado, mas o banco não pôde ser relido (${e.message}). Consulte TGFMDELOG antes de repetir.` };
    }
    const linhas = novas(s.lido.eventos, depois.eventos);
    const mensagensSefaz = novas(s.lido.mensagens, depois.mensagens);
    const linha = linhas.findLast((l) => l.TPEVENTO === p.codigo) ?? null;
    const outros = linhas.filter((l) => l !== linha);
    const rejeicao = mensagensSefaz.at(-1);
    // falha de conexão com a SEFAZ é gravada sem número de retorno
    const cStat = linha?.cStat ?? (Number(rejeicao?.STATUSRESP) || null);
    const base = { ...r, cStat, xMotivo: linha?.xMotivo ?? rejeicao?.MOTIVORESP ?? null, protocolo: linha?.protocolo ?? null, linhaTGFMDELOG: linha, ...(outros.length ? { outrosEventosGravados: outros } : {}), ...(mensagensSefaz.length ? { mensagensSefaz } : {}) };
    if (linha && REGISTRADO.has(linha.cStat)) return { ...base, registrado: true, situacao: 'REGISTRADO' };
    if (cStat === DUPLICADO) return { ...base, registrado: false, situacao: 'DUPLICADO_NA_SEFAZ', detalhe: 'A SEFAZ já tinha este evento; nada novo foi registrado.' };
    if (cStat) return { ...base, registrado: false, situacao: 'REJEITADO' };
    // sem resposta da SEFAZ ninguém sabe se ela registrou; repetir não duplica (volta 573)
    if (SEFAZ_MUDA.test(`${mensagemErp} ${rejeicao?.MOTIVORESP ?? ''}`)) return { ...base, registrado: false, situacao: 'SEFAZ_NAO_RESPONDEU', detalhe: 'A SEFAZ não respondeu ao Sankhya, e o banco não mostra evento novo. Ela pode ter registrado mesmo assim: espere e tente de novo; se já existir, volta como duplicado, sem efeito.' };
    if (rejeicao) return { ...base, registrado: false, situacao: 'REJEITADO' };
    if (falha) return { ...base, registrado: false, situacao: 'SEM_RESPOSTA', detalhe: 'O banco ainda não mostra evento novo, mas o envio pode estar em andamento. Confira de novo antes de repetir.' };
    return { ...base, registrado: false, situacao: 'NAO_REGISTRADO', detalhe: 'O banco não mudou: nenhum evento novo em TGFMDELOG nem resposta da SEFAZ em TGFMDEMSGS.' };
}

export default [
  {
    definition: {
    name: 'mge_mde_registrar_evento',
    description: 'Registra evento de Manifestação do Destinatário (MD-e) em nota de entrada, igual ao botão "MD-e" da Central de Notas. ENVIA EVENTO À SEFAZ: sem confirm=true só lê e mostra a nota, os eventos já registrados e o ambiente. Lote: uma nota por vez, para na primeira que não for registrada. Só vale como registrado com cStat 135 ou 136.',
    inputSchema: {
        type: 'object',
        properties: {
            nunota: { anyOf: [{ type: 'integer' }, { type: 'array', items: { type: 'integer' }, minItems: 1, maxItems: MAX_NOTAS }], description: 'NUNOTA ou lista de NUNOTA. Informe nunota ou chave, um dos dois.' },
            chave: { type: 'string', description: 'Chave de acesso, 44 dígitos.' },
            evento: { type: 'string', enum: Object.keys(EVENTOS), description: 'CIENCIA (210210), CONFIRMACAO (210200), DESCONHECIMENTO (210220) ou NAO_REALIZADA (210240).' },
            justificativa: { type: 'string', description: 'Obrigatória só para NAO_REALIZADA, de 15 a 255 caracteres.' },
            permitir_evento_irreversivel: { type: 'boolean', description: 'Obrigatório e true para DESCONHECIMENTO e NAO_REALIZADA.' },
            confirm: { type: 'boolean', description: 'true para enviar à SEFAZ. Sem ele, só a prévia.' },
        },
        required: ['evento'],
    },
    },
    handler: async (args) => {
        let p; let notas;
        try { p = pedido(args); notas = await lerNotas(p); } catch (e) { return errorResult(`${e.message} Nada foi enviado.`); }
        const inicio = Date.now();
        if (args.confirm !== true) {
            const lista = [];
            for (const nota of notas) lista.push((await situacao(nota, p)).resumo);
            return jsonResult({ dryRun: true, message: 'Nada foi enviado à SEFAZ. Confira o ambiente e as notas; para enviar, chame de novo com confirm=true.', evento: p.evento, codigoEvento: p.codigo, servico: SERVICO, notas: lista });
        }
        if (!ALLOW_WRITE) return errorResult('Escritas estão desabilitadas neste servidor (SANKHYA_ALLOW_WRITE=false). Nada foi enviado.');
        const feitas = []; let parou = null; let i = 0;
        for (; i < notas.length && !parou; i++) {
            const nota = notas[i];
            if (i && Date.now() - inicio > LIMITE_LOTE_MS) { parou = 'Tempo do lote esgotado antes desta nota.'; break; }
            let s;
            // lida de novo logo antes do envio: o evento pode ter entrado enquanto o lote rodava
            try { s = await situacao(nota, p); } catch (e) { parou = `NUNOTA ${nota.NUNOTA}: ${e.message} Nada foi enviado para ela.`; break; }
            if (s.motivo) { parou = `NUNOTA ${nota.NUNOTA} recusada antes do envio: ${s.motivo}`; break; }
            log({ level: 'warn', msg: 'EXECUTANDO mge_mde_registrar_evento', nunota: nota.NUNOTA, evento: p.evento });
            const r = await enviar(nota, s, p);
            feitas.push(r);
            if (!r.registrado) parou = `NUNOTA ${nota.NUNOTA}: ${r.situacao}. ${r.xMotivo ?? r.mensagemErp}`;
        }
        const ficaram = notas.slice(i).map((n) => n.NUNOTA);
        const res = jsonResult({ ok: !parou, evento: p.evento, ambiente: ambiente(notas[0]), registradas: feitas.filter((r) => r.registrado).map((r) => r.NUNOTA), ...(parou ? { parou } : {}), naoEnviadas: ficaram, resultados: feitas });
        return parou ? { ...res, isError: true } : res;
    },
  },
];
