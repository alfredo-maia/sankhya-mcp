// Segunda via de nota (DANFE em PDF e XML autorizado) e de boleto (linha digitável, PIX copia e
// cola e, quando dá, o PDF reimpresso). Estudo do fonte 4.14 e da 4.36b145: memória
// segunda-via-nota-boleto.
//
// O arquivo volta como recurso `snkia-arquivo:`; o gateway troca por um link de download
// (core/arquivos.js), que o assistente do WhatsApp envia como documento.
//
// DANFE: ImpressaoNotasSP.imprimeDocumentos tipoImp=9 (visualizar nota) devolve
//   <documento valor="preVisualizacao_N"> e deixa o PDF na sessão HTTP; baixamos na MESMA sessão.
//   Igual na 4.14 e na 4.36. Não usamos gerarpdf="true": grava na TGFPDF e pula a checagem de
//   permissão de impressão.
// Boleto: BoletoSP.buildPreVisualizacao reimprimir="true" (igual nas duas versões). Ele regrava o
//   título (TGFFIN), por isso só reimprime título em aberto que JÁ tem nosso número, de conta de
//   boleto comum (TIPOBOLETO A/B): mesmo nosso número e mesmo código de barras. Conta de API
//   bancária (R) ou PIX cobrança (I) pode registrar de novo no banco: recusado.
//   Com o parâmetro RECALCBOLIMP ligado, a reimpressão RECALCULA linha digitável e código de barras
//   (valor/vencimento atuais) e regrava no TGFFIN: o PDF é recusado. Depois de reimprimir, o título
//   é relido; se nosso número, linha ou código de barras mudou, nada é enviado e a chamada falha
//   (fica na auditoria).
//
// Confirmação: nada sai (arquivo, linha digitável, PIX) antes de a pessoa confirmar um resumo
// (parceiro, nota, valor, vencimento). A 1ª chamada devolve confirmacaoPendente com um código
// assinado (HMAC) sobre esses dados, que vale 15 min; a 2ª chamada, com o código, só entrega se o
// Sankhya ainda tiver os MESMOS dados. Assim o que sai é exatamente o que a pessoa viu e confirmou.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { callXmlInSession, comSessaoFixa, downloadSessionFile, errorResult, jsonResult, wrapServiceRequest } from "../core/http.js";
import { smartQuery } from "../core/relay.js";
import { decodificarMensagem } from "../core/crud-paging.js";
import { ARQUIVO_URI } from "../core/arquivos.js";

const rowsOf = (d) => (Array.isArray(d?.responseBody?.rows) ? d.responseBody.rows : []);
const colsOf = (d) => (Array.isArray(d?.responseBody?.fieldsMetadata) ? d.responseBody.fieldsMetadata.map((f) => String(f.name).toUpperCase()) : []);
const objetos = (d) => { const c = colsOf(d); return rowsOf(d).map((r) => Object.fromEntries(c.map((n, i) => [n, r[i]]))); };

/** Erro do Sankhya numa resposta XML de serviço (status 0) → texto; ok → null. */
export function erroDoServico(xml) {
    const s = String(xml ?? '');
    if (/<serviceResponse\b[^>]*\bstatus="1"/.test(s)) return null;
    const msg = /<statusMessage>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/statusMessage>/.exec(s)?.[1];
    if (msg !== undefined) return decodificarMensagem(msg) || 'erro sem mensagem';
    return /<serviceResponse\b/.test(s) ? 'resposta sem status de sucesso' : 'resposta inesperada do Sankhya (sessão?)';
}

const atributo = (xml, tag) => new RegExp(`<${tag}\\b[^>]*\\bvalor="([^"]+)"`).exec(String(xml ?? ''))?.[1] ?? null;
const avisos = (xml) => [...String(xml ?? '').matchAll(/<aviso\b[^>]*>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/aviso>/g)].map((m) => m[1].trim()).filter(Boolean);
const ehPdf = (buf) => Buffer.isBuffer(buf) && buf.length > 4 && buf.subarray(0, 5).toString('latin1') === '%PDF-';

function arquivo(nome, mimeType, dados) {
    return { type: 'resource', resource: { uri: `${ARQUIVO_URI}${nome}`, mimeType, blob: Buffer.from(dados).toString('base64') } };
}

/** Identificador da nota: NUNOTA (até 10 dígitos) ou chave de acesso (44 dígitos). */
export function identificarNota(args) {
    const nu = args?.nuNota;
    const ch = String(args?.chave ?? '').replace(/\D/g, '');
    if (nu !== undefined && nu !== null && nu !== '') {
        const n = Number(nu);
        if (!Number.isInteger(n) || n <= 0 || n > 9_999_999_999) return { erro: 'nuNota inválido: informe o número único da nota (NUNOTA).' };
        return { coluna: 'NUNOTA', valor: String(n) };
    }
    if (ch) {
        if (ch.length !== 44) return { erro: 'Chave de acesso inválida: são 44 dígitos.' };
        return { coluna: 'CHAVENFE', valor: `'${ch}'` };
    }
    return { erro: 'Informe nuNota (número único) ou chave (chave de acesso de 44 dígitos).' };
}

/** Status da NF-e que permitem segunda via: A = autorizada, E = encerrada (mesmo critério da 4.36). */
const AUTORIZADA = new Set(['A', 'E']);

const CONFIRMACAO_MS = 15 * 60 * 1000;

/** Código de confirmação: "<vencimento base36>.<hmac hex>" (hex: passa pelas travas do canal). */
export function criarConfirmacao({ segredo = process.env.SEGUNDA_VIA_SEGREDO || randomBytes(32).toString('hex'), agora = Date.now, validadeMs = CONFIRMACAO_MS } = {}) {
    const assinar = (exp, dados) => createHmac('sha256', segredo).update(`${exp}|${JSON.stringify(dados)}`).digest('hex').slice(0, 40);
    return {
        emitir(dados) { const exp = agora() + validadeMs; return `${exp.toString(36)}.${assinar(exp, dados)}`; },
        /** 'ok' | 'vencida' | 'diferente' */
        conferir(codigo, dados) {
            const m = /^([0-9a-z]{1,12})\.([0-9a-f]{40})$/.exec(String(codigo ?? ''));
            if (!m) return 'diferente';
            const exp = parseInt(m[1], 36);
            const esperado = Buffer.from(assinar(exp, dados));
            if (!timingSafeEqual(esperado, Buffer.from(m[2]))) return 'diferente';
            return agora() > exp ? 'vencida' : 'ok';
        },
    };
}

const COMO_CONFIRMAR = 'Mostre este resumo à pessoa e pergunte se é isso mesmo. Só depois que ELA responder que sim, chame de novo '
    + 'com os MESMOS argumentos e confirmacao igual ao código abaixo. Nunca confirme por conta própria; se ela disser que não, não chame de novo.';
const ALERTA_BOLETO = 'Antes de pagar, confira no boleto o beneficiário, o valor e o vencimento. Se algo estiver diferente, não pague e fale com o financeiro.';

/** Data do Sankhya em dd/mm/aaaa: o DbExplorer devolve "2026-09-04 00:00:00.0"; já em dd/mm/aaaa fica igual. */
export function dataBr(v) {
    if (v === null || v === undefined || v === '') return null;
    const s = String(v).trim();
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
    const br = /^\d{2}\/\d{2}\/\d{4}/.exec(s);
    return br ? br[0] : s;
}

const PEDACO = 1000;
const PEDACOS_POR_CONSULTA = 16;
const XML_MAX = 2_000_000;

export function criarSegundaVia({ query = smartQuery, sessao = comSessaoFixa, chamar = callXmlInSession, baixar = downloadSessionFile, dbType = process.env.SANKHYA_DB_TYPE,
    pdfBoleto = process.env.SANKHYA_BOLETO_PDF === 'true', confirmacao = criarConfirmacao() } = {}) {
    /** Sem código: devolve o resumo para a pessoa confirmar. Código errado ou vencido: erro + novo resumo. */
    function pedirConfirmacao(args, dados, resumo) {
        const estado = args?.confirmacao ? confirmacao.conferir(args.confirmacao, dados) : null;
        if (estado === 'ok') return null;
        const pendente = { confirmacaoPendente: { resumo, confirmacao: confirmacao.emitir(dados), comoConfirmar: COMO_CONFIRMAR } };
        if (estado === null) return { content: [{ type: 'text', text: JSON.stringify(pendente) }] };
        const motivo = estado === 'vencida'
            ? 'A confirmação venceu (vale 15 min).'
            : 'A confirmação não corresponde a este pedido ou os dados mudaram no Sankhya desde o resumo. Nada foi enviado.';
        return errorResult(`${motivo} Mostre o resumo novo à pessoa e confirme de novo. ${JSON.stringify(pendente)}`);
    }

    async function notaPorId(id) {
        const d = await query('SELECT CAB.NUNOTA, CAB.NUMNOTA, CAB.CHAVENFE, CAB.STATUSNFE, CAB.TIPMOV, CAB.CODPARC, CAB.DTNEG, CAB.VLRNOTA, PAR.NOMEPARC '
            + `FROM TGFCAB CAB LEFT JOIN TGFPAR PAR ON (PAR.CODPARC = CAB.CODPARC) WHERE CAB.${id.coluna} = ${id.valor}`);
        return objetos(d)[0] ?? null;
    }

    async function danfe(nuNota) {
        return sessao(async (session) => {
            const corpo = wrapServiceRequest('ImpressaoNotasSP.imprimeDocumentos', `<notas><nota nuNota="${nuNota}" tipoImp="9"/></notas>`);
            const r = await chamar('ImpressaoNotasSP.imprimeDocumentos', corpo, session);
            const erro = erroDoServico(r.data);
            if (erro) return { erro };
            const chave = atributo(r.data, 'documento');
            if (!chave) return { erro: avisos(r.data).join(' | ') || 'o Sankhya não gerou o DANFE (sem documento na resposta).' };
            const pdf = await baixar(chave, session);
            if (!ehPdf(pdf)) return { erro: 'o arquivo devolvido pelo Sankhya não é um PDF.' };
            return { pdf };
        });
    }

    // O DbExplorer devolve CLOB como "oracle.sql.CLOB@…": lê em pedaços de texto. 1000 caracteres
    // por pedaço cabem nos 4000 bytes do VARCHAR2 mesmo com acentos (até 4 bytes por caractere).
    async function xmlDaNota(nuNota) {
        const sqlServer = dbType === 'sqlserver';
        const tam = Number(rowsOf(await query(sqlServer
            ? `SELECT DATALENGTH(NFE.XMLENVCLI) FROM TGFNFE NFE WHERE NFE.NUNOTA = ${nuNota}`
            : `SELECT DBMS_LOB.GETLENGTH(NFE.XMLENVCLI) FROM TGFNFE NFE WHERE NFE.NUNOTA = ${nuNota}`))[0]?.[0] ?? 0);
        if (!Number.isFinite(tam) || tam <= 0) return null;
        if (tam > XML_MAX) throw new Error(`XML de ${tam} caracteres passa do limite`);
        let texto = '';
        for (let ini = 1; ini <= tam; ini += PEDACO * PEDACOS_POR_CONSULTA) {
            const cols = [];
            for (let k = 0; k < PEDACOS_POR_CONSULTA && ini + k * PEDACO <= tam; k++) {
                const de = ini + k * PEDACO;
                cols.push(sqlServer
                    ? `SUBSTRING(CAST(NFE.XMLENVCLI AS VARCHAR(MAX)), ${de}, ${PEDACO}) P${k}`
                    : `DBMS_LOB.SUBSTR(NFE.XMLENVCLI, ${PEDACO}, ${de}) P${k}`);
            }
            const linha = rowsOf(await query(`SELECT ${cols.join(', ')} FROM TGFNFE NFE WHERE NFE.NUNOTA = ${nuNota}`))[0] ?? [];
            texto += linha.map((p) => (p === null || p === undefined ? '' : String(p))).join('');
        }
        return /<(?:\w+:)?(?:nfeProc|NFe)\b/.test(texto) ? texto : null;
    }

    async function nota(args) {
        const id = identificarNota(args);
        if (id.erro) return errorResult(id.erro);
        const querDanfe = args?.danfe !== false;
        const querXml = args?.xml === true;
        if (!querDanfe && !querXml) return errorResult('Peça o DANFE (danfe=true) ou o XML (xml=true).');
        const cab = await notaPorId(id);
        if (!cab) return errorResult('Nota não encontrada.');
        const nuNota = Number(cab.NUNOTA);
        const resumo = { nuNota, numNota: cab.NUMNOTA ?? null, chave: cab.CHAVENFE ?? null, statusNfe: cab.STATUSNFE ?? null };
        if (!AUTORIZADA.has(String(cab.STATUSNFE ?? ''))) {
            return errorResult(`A nota ${cab.NUMNOTA ?? nuNota} não é uma NF-e autorizada (status ${cab.STATUSNFE ?? 'vazio'}). A segunda via só sai de nota autorizada.`);
        }
        const pendente = pedirConfirmacao(args,
            ['nota', nuNota, cab.NUMNOTA ?? null, cab.CHAVENFE ?? null, cab.CODPARC ?? null, cab.STATUSNFE, querDanfe, querXml],
            { nota: cab.NUMNOTA ?? nuNota, parceiro: cab.NOMEPARC ?? null, emissao: dataBr(cab.DTNEG), valor: cab.VLRNOTA ?? null,
                arquivos: [querDanfe && 'DANFE (PDF)', querXml && 'XML'].filter(Boolean) });
        if (pendente) return pendente;
        const content = [];
        const problemas = [];
        if (querDanfe) {
            const r = await danfe(nuNota);
            if (r.erro) problemas.push(`DANFE: ${r.erro}`);
            else content.push(arquivo(`DANFE-${cab.NUMNOTA ?? nuNota}.pdf`, 'application/pdf', r.pdf));
        }
        if (querXml) {
            const x = await xmlDaNota(nuNota);
            if (!x) problemas.push('XML: a nota não tem o XML autorizado guardado no Sankhya.');
            else content.push(arquivo(`NFe-${cab.CHAVENFE ?? nuNota}.xml`, 'application/xml', Buffer.from(x, 'utf8')));
        }
        if (!content.length) return errorResult(`Não foi possível gerar a segunda via da nota ${cab.NUMNOTA ?? nuNota}. ${problemas.join(' ')}`);
        return { content: [{ type: 'text', text: JSON.stringify({ ...resumo, ...(problemas.length ? { avisos: problemas } : {}) }) }, ...content] };
    }

    async function titulos(args) {
        const nuFin = args?.nuFin;
        const nuNota = args?.nuNota;
        let filtro;
        if (nuFin !== undefined && nuFin !== null && nuFin !== '') {
            const n = Number(nuFin);
            if (!Number.isInteger(n) || n <= 0 || n > 9_999_999_999) return { erro: 'nuFin inválido: informe o número único do título (NUFIN).' };
            filtro = `FIN.NUFIN = ${n}`;
        } else if (nuNota !== undefined && nuNota !== null && nuNota !== '') {
            const n = Number(nuNota);
            if (!Number.isInteger(n) || n <= 0 || n > 9_999_999_999) return { erro: 'nuNota inválido.' };
            filtro = `FIN.NUNOTA = ${n}`;
        } else {
            return { erro: 'Informe nuFin (número único do título) ou nuNota (para os boletos de uma nota).' };
        }
        const d = await query(
            'SELECT FIN.NUFIN, FIN.NUNOTA, FIN.NUMNOTA, FIN.DESDOBRAMENTO, FIN.DTVENC, FIN.VLRDESDOB, FIN.DHBAIXA, FIN.RECDESP, ' +
            'FIN.NOSSONUM, FIN.LINHADIGITAVEL, FIN.CODIGOBARRA, FIN.EMVPIX, FIN.CODCTABCOINT, CTA.TIPOBOLETO, FIN.CODPARC, PAR.NOMEPARC ' +
            'FROM TGFFIN FIN LEFT JOIN TSICTA CTA ON (CTA.CODCTABCOINT = FIN.CODCTABCOINT) LEFT JOIN TGFPAR PAR ON (PAR.CODPARC = FIN.CODPARC) ' +
            // em aberto primeiro: é o que a pessoa costuma querer pagar
            `WHERE ${filtro} AND FIN.RECDESP = 1 ORDER BY CASE WHEN FIN.DHBAIXA IS NULL THEN 0 ELSE 1 END, FIN.DTVENC, FIN.NUFIN`,
        );
        const lista = objetos(d).slice(0, 24);
        return { lista };
    }

    /**
     * Parâmetro RECALCBOLIMP ("Recalcular Linha Dig. Receb. e Cód. Barras Receb?", padrão Não).
     * Ligado (para qualquer usuário), a reimpressão gera linha e código de barras NOVOS. Na dúvida
     * (consulta falhou), trata como ligado.
     */
    async function recalculaNaReimpressao() {
        try {
            return objetos(await query("SELECT PAR.LOGICO FROM TSIPAR PAR WHERE PAR.CHAVE = 'RECALCBOLIMP'"))
                .some((p) => String(p.LOGICO ?? '').toUpperCase() === 'S');
        } catch {
            return true;
        }
    }

    /** Por que o PDF de um título não pode ser reimpresso (null = pode). */
    function motivoSemPdf(t, recalcula = false) {
        // A reimpressão (buildPreVisualizacao) regrava campos do TGFFIN: fica desligada até ser
        // provada em homologação (SANKHYA_BOLETO_PDF=true liga).
        if (!pdfBoleto) return 'reimpressão do PDF do boleto ainda não liberada; use a linha digitável ou o PIX copia e cola';
        if (recalcula) return 'o Sankhya desta empresa está configurado para recalcular a linha digitável na reimpressão (parâmetro RECALCBOLIMP); use a linha digitável registrada';
        if (t.DHBAIXA) return 'título já baixado (pago)';
        if (!t.NOSSONUM) return 'boleto ainda não gerado (sem nosso número); gerar o primeiro boleto é feito no Sankhya';
        const tipo = String(t.TIPOBOLETO ?? 'A');
        if (tipo === 'R') return 'conta com boleto por API do banco: a reimpressão pode registrar de novo no banco';
        if (tipo === 'I') return 'título de PIX cobrança: use o PIX copia e cola';
        return null;
    }

    async function pdfDoBoleto(t) {
        return sessao(async (session) => {
            const cta = Number(t.CODCTABCOINT);
            const conta = Number.isInteger(cta) && cta > 0 ? ` codigoConta="${cta}" codCtaBcoInt="${cta}"` : '';
            const corpo = wrapServiceRequest('BoletoSP.buildPreVisualizacao',
                `<configBoleto agrupamentoBoleto="4" ordenacaoParceiro="1" reimprimir="true" tipoReimpressao="T" visualizaPDFBoleto="true" telaImpressaoBoleto="true"${conta}>` +
                `<boleto binicial="" bfinal=""/><titulo>${Number(t.NUFIN)}</titulo></configBoleto>`);
            const r = await chamar('BoletoSP.buildPreVisualizacao', corpo, session);
            const erro = erroDoServico(r.data);
            if (erro) return { erro };
            const chave = atributo(r.data, 'boleto');
            if (!chave) return { erro: 'o Sankhya não gerou o boleto (sem arquivo na resposta).' };
            const pdf = await baixar(chave, session);
            if (!ehPdf(pdf)) return { erro: 'o arquivo devolvido pelo Sankhya não é um PDF.' };
            return { pdf };
        });
    }

    /** Nosso número, linha e código de barras do título agora no Sankhya. */
    async function identidadeAtual(nuFin) {
        const t = objetos(await query(`SELECT FIN.NOSSONUM, FIN.LINHADIGITAVEL, FIN.CODIGOBARRA FROM TGFFIN FIN WHERE FIN.NUFIN = ${Number(nuFin)}`))[0];
        return t ?? null;
    }
    const mesmo = (a, b) => String(a ?? '') === String(b ?? '');

    async function boleto(args) {
        const r = await titulos(args);
        if (r.erro) return errorResult(r.erro);
        if (!r.lista.length) return errorResult('Nenhum título a receber encontrado.');
        const querPdf = args?.pdf === true;
        const abertos = r.lista.filter((t) => !t.DHBAIXA);
        const base = (t) => ({
            nuFin: Number(t.NUFIN), nuNota: t.NUNOTA ?? null, numNota: t.NUMNOTA ?? null, parcela: t.DESDOBRAMENTO ?? null,
            parceiro: t.NOMEPARC ?? null, vencimento: dataBr(t.DTVENC), valor: t.VLRDESDOB ?? null,
            situacao: t.DHBAIXA ? `pago em ${dataBr(t.DHBAIXA)}` : 'em aberto',
        });
        // Título pago não tem o que pagar: nunca sai linha, código de barras ou PIX dele.
        if (!abertos.length) {
            return { content: [{ type: 'text', text: JSON.stringify({ titulos: r.lista.map(base), aviso: 'Todos os títulos encontrados já estão pagos: não há boleto a pagar.' }) }] };
        }
        const pendente = pedirConfirmacao(args,
            ['boleto', querPdf, ...r.lista.map((t) => [Number(t.NUFIN), t.CODPARC ?? null, t.VLRDESDOB ?? null, t.DTVENC ?? null, t.DHBAIXA ?? null, t.NOSSONUM ?? null, t.LINHADIGITAVEL ?? null, t.CODIGOBARRA ?? null, t.EMVPIX ?? null])],
            { titulos: r.lista.map(base), entrega: querPdf ? 'PDF do boleto (quando possível), linha digitável e PIX dos títulos em aberto' : 'linha digitável e PIX dos títulos em aberto' });
        if (pendente) return pendente;

        const recalcula = querPdf && pdfBoleto ? await recalculaNaReimpressao() : false;
        const content = [];
        const saida = [];
        for (const t of r.lista) {
            const item = base(t);
            if (!t.DHBAIXA) {
                Object.assign(item, { nossoNumero: t.NOSSONUM ?? null, linhaDigitavel: t.LINHADIGITAVEL ?? null, codigoBarras: t.CODIGOBARRA ?? null, pixCopiaECola: t.EMVPIX ?? null });
                if (querPdf) {
                    const motivo = motivoSemPdf(t, recalcula);
                    if (motivo) item.pdf = `não reimpresso: ${motivo}`;
                    else {
                        const p = await pdfDoBoleto(t);
                        if (p.erro) item.pdf = `não reimpresso: ${p.erro}`;
                        else {
                            // A reimpressão não pode mudar o boleto registrado no banco.
                            const depois = await identidadeAtual(t.NUFIN);
                            if (!depois || !mesmo(depois.NOSSONUM, t.NOSSONUM) || !mesmo(depois.LINHADIGITAVEL, t.LINHADIGITAVEL) || !mesmo(depois.CODIGOBARRA, t.CODIGOBARRA)) {
                                return errorResult(`ATENÇÃO: a reimpressão do título ${Number(t.NUFIN)} (nota ${t.NUMNOTA ?? '-'}, parcela ${t.DESDOBRAMENTO ?? 1}) alterou no Sankhya o nosso número, `
                                    + 'a linha digitável ou o código de barras. Nada foi enviado. Avise o financeiro para conferir o título com o banco antes de qualquer pagamento.');
                            }
                            item.pdf = 'anexo';
                            content.push(arquivo(`Boleto-${t.NUMNOTA ?? t.NUFIN}-${t.DESDOBRAMENTO ?? 1}.pdf`, 'application/pdf', p.pdf));
                        }
                    }
                }
            }
            saida.push(item);
        }
        return { content: [{ type: 'text', text: JSON.stringify({ titulos: saida, alerta: ALERTA_BOLETO }) }, ...content] };
    }

    return { nota, boleto, motivoSemPdf };
}

const sv = criarSegundaVia();

export default [
    {
        definition: {
            name: "mge_nota_segunda_via",
            description: "Segunda via de uma NF-e autorizada: DANFE em PDF (padrão) e, se pedido, o XML autorizado. Informe nuNota (número único) ou a chave de acesso. O arquivo volta como um link de download; repasse o link exatamente como veio (no WhatsApp ele é enviado como documento). Para achar o NUNOTA pelo número da nota, consulte CabecalhoNota (NUMNOTA, CODPARC) antes. A 1ª chamada devolve confirmacaoPendente com um resumo (parceiro, nota, valor): mostre à pessoa e só chame de novo com confirmacao depois que ela confirmar.",
            inputSchema: {
                type: "object",
                properties: {
                    nuNota: { type: "integer", description: "Número único da nota (NUNOTA)" },
                    chave: { type: "string", description: "Chave de acesso da NF-e (44 dígitos)" },
                    danfe: { type: "boolean", description: "DANFE em PDF (padrão true)" },
                    xml: { type: "boolean", description: "Também o XML autorizado (padrão false)" },
                    confirmacao: { type: "string", description: "Código de confirmacaoPendente, enviado só depois que a pessoa confirmar o resumo" },
                },
            },
        },
        handler: async (args) => {
            try { return await sv.nota(args); } catch (e) { return errorResult(`Falha na segunda via da nota: ${e.message}`); }
        },
    },
    {
        definition: {
            name: "mge_boleto_segunda_via",
            description: "Segunda via de boleto de um título a receber (nuFin) ou dos títulos de uma nota (nuNota): linha digitável, código de barras, nosso número e PIX copia e cola. Com pdf=true reimprime o PDF do boleto (quando liberado no ambiente), só de título em aberto que já tem nosso número (mesmo número e mesmo código de barras); boleto por API do banco ou PIX cobrança não é reimpresso. Título pago não traz linha nem PIX. A 1ª chamada devolve confirmacaoPendente com um resumo (parceiro, nota, parcela, valor, vencimento, situação): mostre à pessoa e só chame de novo com confirmacao depois que ela confirmar. O PDF volta como link de download; repasse o link exatamente como veio.",
            inputSchema: {
                type: "object",
                properties: {
                    nuFin: { type: "integer", description: "Número único do título (NUFIN)" },
                    nuNota: { type: "integer", description: "Número único da nota: traz os títulos a receber dela" },
                    pdf: { type: "boolean", description: "Reimprimir o PDF do boleto (padrão false)" },
                    confirmacao: { type: "string", description: "Código de confirmacaoPendente, enviado só depois que a pessoa confirmar o resumo" },
                },
            },
        },
        handler: async (args) => {
            try { return await sv.boleto(args); } catch (e) { return errorResult(`Falha na segunda via do boleto: ${e.message}`); }
        },
    },
];
