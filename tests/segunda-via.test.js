// Segunda via (tools/segunda-via.js) e arquivos temporários do gateway (core/arquivos.js).
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'segunda-via-test-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'SOCIAL',
    SANKHYA_MGE_PASS: 'test-only', SANKHYA_LOG_PATH: path.join(dir, 'audit.log'),
    SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'), SANKHYA_BASE_URL: 'http://127.0.0.1:9' });

const { criarSegundaVia, criarConfirmacao, dataBr, erroDoServico, identificarNota } = await import('../tools/segunda-via.js');
const { criarArquivos, nomeSeguro, baseDoGateway, ARQUIVO_URI, ID_RE } = await import('../core/arquivos.js');
const { maskResult } = await import('../core/lgpd-mask.js');
const { READ_TOOLS } = await import('../core/tool-policy.js');

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log(`ok - ${name}`); };

const PDF = Buffer.from('%PDF-1.4\nfalso\n%%EOF');
const tabela = (cols, rows) => ({ responseBody: { fieldsMetadata: cols.map((name) => ({ name })), rows } });
const ok = (inner) => ({ data: `<serviceResponse serviceName="x" status="1"><responseBody>${inner}</responseBody></serviceResponse>` });
const falha = (msg) => ({ data: `<serviceResponse serviceName="x" status="0"><statusMessage><![CDATA[${Buffer.from(msg, 'latin1').toString('base64')}]]></statusMessage></serviceResponse>` });

/** Sankhya falso: registra SQL e serviços chamados, e em qual sessão. */
function fake({ pdfBoleto = true, cab, nfeXml = null, fins = [], danfe = ok('<documento valor="preVisualizacao_1"/>'), boleto = ok('<boleto valor="boleto_1"/>'), arquivo = PDF,
    recalc = null, depois = null, confirmacao } = {}) {
    const log = { sql: [], servicos: [], downloads: [] };
    const query = async (sql) => {
        log.sql.push(sql);
        if (/FROM TGFCAB/.test(sql)) return tabela(['NUNOTA', 'NUMNOTA', 'CHAVENFE', 'STATUSNFE', 'TIPMOV', 'CODPARC', 'DTNEG', 'VLRNOTA', 'NOMEPARC'], cab ? [[...cab, '01/12/2026', 250, 'CLIENTE TESTE']] : []);
        if (/FROM TSIPAR/.test(sql)) { if (recalc === 'erro') throw new Error('falhou'); return tabela(['LOGICO'], recalc ? [[recalc]] : []); }
        // releitura depois da reimpressão
        if (/^SELECT FIN\.NOSSONUM, FIN\.LINHADIGITAVEL, FIN\.CODIGOBARRA FROM TGFFIN/.test(sql)) return tabela(['NOSSONUM', 'LINHADIGITAVEL', 'CODIGOBARRA'], [depois ?? fins[0].slice(8, 11)]);
        if (/GETLENGTH|DATALENGTH/.test(sql)) return tabela(['TAM'], nfeXml === null ? [] : [[nfeXml.length]]);
        if (/FROM TGFNFE/.test(sql)) {
            // imita DBMS_LOB.SUBSTR(campo, qtd, inicio) / SUBSTRING(campo, inicio, qtd)
            const partes = [...sql.matchAll(/DBMS_LOB\.SUBSTR\(NFE\.XMLENVCLI, (\d+), (\d+)\)|SUBSTRING\(CAST\(NFE\.XMLENVCLI AS VARCHAR\(MAX\)\), (\d+), (\d+)\)/g)]
                .map((m) => (m[1] ? nfeXml.substr(Number(m[2]) - 1, Number(m[1])) : nfeXml.substr(Number(m[3]) - 1, Number(m[4]))));
            if (/XMLENVCLI FROM/.test(sql)) return tabela(['XMLENVCLI'], [['oracle.sql.CLOB@4f325007']]);
            return tabela(partes.map((_, i) => `P${i}`), [partes]);
        }
        if (/FROM TGFFIN/.test(sql)) return tabela(COLS_FIN, fins);
        throw new Error(`SQL inesperado: ${sql}`);
    };
    const sessao = async (fluxo) => fluxo('S1');
    const chamar = async (servico, corpo, session) => { log.servicos.push({ servico, corpo, session }); return servico.startsWith('ImpressaoNotasSP') ? danfe : boleto; };
    const baixar = async (chave, session) => { log.downloads.push({ chave, session }); return arquivo; };
    return { sv: criarSegundaVia({ query, sessao, chamar, baixar, pdfBoleto, ...(confirmacao ? { confirmacao } : {}) }), log };
}

/** Fluxo completo: 1ª chamada (resumo) e 2ª com o código, como depois do "sim" da pessoa. */
async function confirmado(fn, args) {
    const r1 = await fn(args);
    let p = null;
    try { p = JSON.parse(r1.content[0].text).confirmacaoPendente; } catch { /* erro em texto */ }
    if (!p) return r1;
    return fn({ ...args, confirmacao: p.confirmacao });
}


const CAB = [12345, 9876, '52261200000000000000550010000098761000000010', 'A', 'V', 10];
const recurso = (r) => r.content.filter((c) => c.type === 'resource');

await test('identificador da nota: NUNOTA, chave de 44 dígitos ou erro', () => {
    assert.deepEqual(identificarNota({ nuNota: 12 }), { coluna: 'NUNOTA', valor: '12' });
    assert.equal(identificarNota({ chave: '5226 1200 0000 0000 0000 5500 1000 0098 7610 0000 0010' }).coluna, 'CHAVENFE');
    for (const a of [{}, { nuNota: -1 }, { nuNota: 1.5 }, { nuNota: '1 OR 1=1' }, { chave: '123' }, { chave: "1' OR '1'='1" }]) {
        assert.ok(identificarNota(a).erro, JSON.stringify(a));
    }
});

await test('DANFE: visualizar nota (tipoImp 9), download na MESMA sessão e PDF como recurso snkia-arquivo', async () => {
    const { sv, log } = fake({ cab: CAB });
    const r = await confirmado(sv.nota, { nuNota: 12345 });
    assert.ok(!r.isError, JSON.stringify(r));
    assert.equal(log.servicos.length, 1);
    assert.equal(log.servicos[0].servico, 'ImpressaoNotasSP.imprimeDocumentos');
    assert.match(log.servicos[0].corpo, /<nota nuNota="12345" tipoImp="9"\/>/);
    assert.doesNotMatch(log.servicos[0].corpo, /gerarpdf/i, 'gerarpdf grava TGFPDF e pula a permissão de impressão');
    assert.deepEqual(log.downloads, [{ chave: 'preVisualizacao_1', session: 'S1' }]);
    const [arq] = recurso(r);
    assert.equal(arq.resource.uri, `${ARQUIVO_URI}DANFE-9876.pdf`);
    assert.equal(arq.resource.mimeType, 'application/pdf');
    assert.ok(Buffer.from(arq.resource.blob, 'base64').equals(PDF));
});

await test('DANFE: nota não autorizada não gera nada', async () => {
    for (const st of ['P', 'R', 'D', null]) {
        const { sv, log } = fake({ cab: [1, 2, null, st, 'V', 10] });
        const r = await sv.nota({ nuNota: 1 });
        assert.ok(r.isError);
        assert.match(r.content[0].text, /não é uma NF-e autorizada/);
        assert.equal(log.servicos.length, 0, `status ${st}`);
    }
});

await test('DANFE: nota inexistente, erro do Sankhya, aviso e arquivo que não é PDF viram erro claro', async () => {
    assert.match((await confirmado(fake({}).sv.nota, { nuNota: 1 })).content[0].text, /não encontrada/);
    const e1 = await confirmado(fake({ cab: CAB, danfe: falha('Usuário sem permissão para imprimir') }).sv.nota, { nuNota: 12345 });
    assert.ok(e1.isError); assert.match(e1.content[0].text, /sem permissão para imprimir/);
    const e2 = await confirmado(fake({ cab: CAB, danfe: ok('<avisos><aviso>Documento 12345: modelo sem relatório</aviso></avisos>') }).sv.nota, { nuNota: 12345 });
    assert.match(e2.content[0].text, /modelo sem relatório/);
    const e3 = await confirmado(fake({ cab: CAB, arquivo: Buffer.from('<html>login</html>') }).sv.nota, { nuNota: 12345 });
    assert.match(e3.content[0].text, /não é um PDF/);
});

await test('XML: só com xml=true, do TGFNFE.XMLENVCLI, e só se for XML de NF-e', async () => {
    const xml = '<?xml version="1.0"?><nfeProc versao="4.00"><NFe/></nfeProc>';
    const { sv, log } = fake({ cab: CAB, nfeXml: xml });
    const r = await confirmado(sv.nota, { nuNota: 12345, danfe: false, xml: true });
    assert.equal(log.servicos.length, 0);
    const [arq] = recurso(r);
    assert.equal(arq.resource.mimeType, 'application/xml');
    assert.equal(Buffer.from(arq.resource.blob, 'base64').toString('utf8'), xml);
    // XML grande (mais de 16 pedaços de 1000): várias consultas, texto inteiro e na ordem; acentos ok
    const grande = `<nfeProc>${'ação-'.repeat(7000)}</nfeProc>`;
    const g = fake({ cab: CAB, nfeXml: grande });
    const rg = await confirmado(g.sv.nota, { nuNota: 12345, danfe: false, xml: true });
    assert.equal(Buffer.from(recurso(rg)[0].resource.blob, 'base64').toString('utf8'), grande);
    assert.ok(g.log.sql.filter((q) => /DBMS_LOB\.SUBSTR/.test(q)).length >= 3);
    assert.ok(g.log.sql.every((q) => !/SELECT NFE\.XMLENVCLI FROM/.test(q)), 'não lê o CLOB inteiro (vem como oracle.sql.CLOB@)');
    const sem = await confirmado(fake({ cab: CAB, nfeXml: 'lixo' }).sv.nota, { nuNota: 12345, danfe: false, xml: true });
    assert.ok(sem.isError); assert.match(sem.content[0].text, /XML autorizado/);
    // DANFE ok + XML ausente: entrega o DANFE e avisa
    const meio = await confirmado(fake({ cab: CAB }).sv.nota, { nuNota: 12345, xml: true });
    assert.ok(!meio.isError); assert.equal(recurso(meio).length, 1); assert.match(meio.content[0].text, /avisos/);
});

const COLS_FIN = ['NUFIN', 'NUNOTA', 'NUMNOTA', 'DESDOBRAMENTO', 'DTVENC', 'VLRDESDOB', 'DHBAIXA', 'RECDESP', 'NOSSONUM', 'LINHADIGITAVEL', 'CODIGOBARRA', 'EMVPIX', 'CODCTABCOINT', 'TIPOBOLETO', 'CODPARC', 'NOMEPARC'];
const FIN = (o = {}) => {
    const t = { NUFIN: 500, NUNOTA: 12345, NUMNOTA: 9876, DESDOBRAMENTO: 1, DTVENC: '10/01/2027', VLRDESDOB: 100.5, DHBAIXA: null, RECDESP: 1,
        NOSSONUM: '000123', LINHADIGITAVEL: '23790.00000 00000.000000 00000.000000 1 00000000010050', CODIGOBARRA: '2379'.padEnd(44, '0'), EMVPIX: '00020126...6304ABCD',
        CODCTABCOINT: 7, TIPOBOLETO: 'A', CODPARC: 10, NOMEPARC: 'CLIENTE TESTE', ...o };
    return COLS_FIN.map((k) => t[k]);
};

await test('boleto sem pdf: só leitura (linha digitável, código de barras, PIX), nenhum serviço chamado', async () => {
    const { sv, log } = fake({ fins: [FIN()] });
    const r = await confirmado(sv.boleto, { nuFin: 500 });
    assert.equal(log.servicos.length, 0);
    const { titulos } = JSON.parse(r.content[0].text);
    assert.equal(titulos[0].linhaDigitavel, FIN()[9]);
    assert.equal(titulos[0].pixCopiaECola, '00020126...6304ABCD');
    assert.match(log.sql[0], /FIN\.NUFIN = 500 AND FIN\.RECDESP = 1/);
});

await test('boleto pdf: reimprime com o MESMO nosso número (reimprimir=true) na mesma sessão do download', async () => {
    const { sv, log } = fake({ fins: [FIN()] });
    const r = await confirmado(sv.boleto, { nuFin: 500, pdf: true });
    assert.equal(log.servicos.length, 1);
    const c = log.servicos[0].corpo;
    assert.equal(log.servicos[0].servico, 'BoletoSP.buildPreVisualizacao');
    assert.match(c, /reimprimir="true"/);
    assert.match(c, /<titulo>500<\/titulo>/);
    assert.match(c, /codCtaBcoInt="7"/);
    assert.doesNotMatch(c, /gerarNumeroBoleto="true"|enviarEmail/);
    assert.deepEqual(log.downloads, [{ chave: 'boleto_1', session: 'S1' }]);
    assert.equal(recurso(r)[0].resource.uri, `${ARQUIVO_URI}Boleto-9876-1.pdf`);
});

await test('boleto pdf: recusa título pago, sem nosso número, de API bancária ou PIX cobrança (sem chamar o serviço)', async () => {
    const casos = [
        [{ NOSSONUM: null }, /sem nosso número/],
        [{ TIPOBOLETO: 'R' }, /API do banco/],
        [{ TIPOBOLETO: 'I' }, /PIX cobrança/],
    ];
    for (const [o, re] of casos) {
        const { sv, log } = fake({ fins: [FIN(o)] });
        const r = await confirmado(sv.boleto, { nuFin: 500, pdf: true });
        assert.equal(log.servicos.length, 0, JSON.stringify(o));
        assert.match(JSON.parse(r.content[0].text).titulos[0].pdf, re);
        assert.equal(recurso(r).length, 0);
    }
});

await test('boleto pdf desligado (padrão em produção): não chama o serviço, devolve só os dados', async () => {
    const { sv, log } = fake({ pdfBoleto: false, fins: [FIN()] });
    const r = await confirmado(sv.boleto, { nuFin: 500, pdf: true });
    assert.equal(log.servicos.length, 0);
    assert.equal(recurso(r).length, 0);
    const { titulos } = JSON.parse(r.content[0].text);
    assert.match(titulos[0].pdf, /ainda não liberada/);
    assert.equal(titulos[0].linhaDigitavel, FIN()[9]);
});

await test('confirmação: a 1ª chamada só devolve o resumo; nada sai (serviço, download, linha, PIX) antes do código', async () => {
    const b = fake({ fins: [FIN()] });
    const r1 = await b.sv.boleto({ nuFin: 500, pdf: true });
    assert.ok(!r1.isError);
    const p = JSON.parse(r1.content[0].text).confirmacaoPendente;
    assert.equal(p.resumo.titulos[0].parceiro, 'CLIENTE TESTE');
    assert.equal(p.resumo.titulos[0].valor, 100.5);
    assert.equal(p.resumo.titulos[0].situacao, 'em aberto');
    assert.match(p.comoConfirmar, /Só depois que ELA responder que sim/);
    assert.doesNotMatch(r1.content[0].text, /23790|00020126|000123/, 'linha, PIX e nosso número só depois de confirmar');
    assert.equal(b.log.servicos.length + b.log.downloads.length, 0);
    assert.equal(recurso(r1).length, 0);
    const n = fake({ cab: CAB });
    const n1 = await n.sv.nota({ nuNota: 12345 });
    const pn = JSON.parse(n1.content[0].text).confirmacaoPendente;
    assert.deepEqual([pn.resumo.nota, pn.resumo.parceiro, pn.resumo.valor, pn.resumo.arquivos], [9876, 'CLIENTE TESTE', 250, ['DANFE (PDF)']]);
    assert.equal(n.log.servicos.length, 0);
});

await test('confirmação: código de outro pedido, forjado, vencido ou com dados mudados não entrega nada', async () => {
    let t = 1_000_000;
    const confirmacao = criarConfirmacao({ segredo: 'x', agora: () => t });
    const codigoDe = async (sv, args) => JSON.parse((await sv(args)).content[0].text).confirmacaoPendente.confirmacao;
    // código do título 501 usado no 500
    const outro = fake({ fins: [FIN({ NUFIN: 501 })], confirmacao });
    const c501 = await codigoDe(outro.sv.boleto, { nuFin: 501 });
    const a = fake({ fins: [FIN()], confirmacao });
    const r = await a.sv.boleto({ nuFin: 500, confirmacao: c501 });
    assert.ok(r.isError); assert.match(r.content[0].text, /não corresponde/); assert.doesNotMatch(r.content[0].text, /23790/);
    // código do boleto sem PDF não vale para pedir o PDF
    const c500 = await codigoDe(a.sv.boleto, { nuFin: 500 });
    assert.ok((await a.sv.boleto({ nuFin: 500, pdf: true, confirmacao: c500 })).isError);
    assert.equal(a.log.servicos.length, 0);
    // forjado
    for (const x of ['abc', `${(t + 1e6).toString(36)}.${'0'.repeat(40)}`, `${c500}x`]) assert.ok((await a.sv.boleto({ nuFin: 500, confirmacao: x })).isError, x);
    // valor mudou no Sankhya entre o resumo e o "sim"
    const mudou = fake({ fins: [FIN({ VLRDESDOB: 150 })], confirmacao });
    assert.match((await mudou.sv.boleto({ nuFin: 500, confirmacao: c500 })).content[0].text, /dados mudaram/);
    // nota: código de uma nota não serve para outra
    const n1 = fake({ cab: CAB, confirmacao });
    const cn = await codigoDe(n1.sv.nota, { nuNota: 12345 });
    const n2 = fake({ cab: [12346, 9877, null, 'A', 'V', 11], confirmacao });
    assert.ok((await n2.sv.nota({ nuNota: 12346, confirmacao: cn })).isError);
    assert.equal(n2.log.servicos.length, 0);
    // vence em 15 min
    t += 15 * 60 * 1000 + 1;
    const v = await a.sv.boleto({ nuFin: 500, confirmacao: c500 });
    assert.ok(v.isError); assert.match(v.content[0].text, /venceu/);
    // o código vale: entrega
    t = 1_000_000;
    assert.ok(!(await a.sv.boleto({ nuFin: 500, confirmacao: c500 })).isError);
    // outro segredo (outro gateway) não reconhece
    assert.equal(criarConfirmacao({ segredo: 'y', agora: () => t }).conferir(c500, ['qualquer']), 'diferente');
});

await test('boleto: título pago não traz linha, código de barras nem PIX; em aberto vem primeiro; entrega leva o alerta', async () => {
    const { sv, log } = fake({ fins: [FIN({ NUFIN: 501, DESDOBRAMENTO: 2 }), FIN({ DHBAIXA: '05/01/2027 10:00:00' })] });
    const r = await confirmado(sv.boleto, { nuNota: 12345 });
    const j = JSON.parse(r.content[0].text);
    const [aberto, pago] = j.titulos;
    assert.equal(aberto.linhaDigitavel, FIN()[9]);
    assert.equal(pago.situacao, 'pago em 05/01/2027');
    for (const k of ['linhaDigitavel', 'codigoBarras', 'pixCopiaECola', 'nossoNumero']) assert.ok(!(k in pago), k);
    assert.match(j.alerta, /confira no boleto o beneficiário, o valor e o vencimento/);
    assert.match(log.sql[0], /ORDER BY CASE WHEN FIN\.DHBAIXA IS NULL THEN 0 ELSE 1 END/);
    // todos pagos: nada a pagar, sem pedir confirmação
    const tudoPago = await fake({ fins: [FIN({ DHBAIXA: '05/01/2027' })] }).sv.boleto({ nuFin: 500 });
    const tp = JSON.parse(tudoPago.content[0].text);
    assert.match(tp.aviso, /já estão pagos/);
    assert.doesNotMatch(tudoPago.content[0].text, /23790|00020126|confirmacao/);
});

await test('boleto pdf: RECALCBOLIMP ligado (ou ilegível) recusa a reimpressão', async () => {
    for (const recalc of ['S', 'erro']) {
        const { sv, log } = fake({ fins: [FIN()], recalc });
        const r = await confirmado(sv.boleto, { nuFin: 500, pdf: true });
        assert.equal(log.servicos.length, 0, recalc);
        assert.match(JSON.parse(r.content[0].text).titulos[0].pdf, /RECALCBOLIMP/);
        assert.equal(JSON.parse(r.content[0].text).titulos[0].linhaDigitavel, FIN()[9]);
    }
    const { log } = fake({ fins: [FIN()], recalc: 'N' });
    assert.equal(log.servicos.length, 0);
    const n = fake({ fins: [FIN()], recalc: 'N' });
    await confirmado(n.sv.boleto, { nuFin: 500, pdf: true });
    assert.equal(n.log.servicos.length, 1);
});

await test('boleto pdf: se a reimpressão mudou nosso número, linha ou código de barras, nada é enviado e a chamada falha', async () => {
    const f = FIN();
    for (const depois of [[f[8], '99999.99999 ...', f[10]], [f[8], f[9], '9'.repeat(44)], ['000999', f[9], f[10]]]) {
        const { sv, log } = fake({ fins: [FIN()], depois });
        const r = await confirmado(sv.boleto, { nuFin: 500, pdf: true });
        assert.ok(r.isError);
        assert.match(r.content[0].text, /ATENÇÃO: a reimpressão do título 500.*Nada foi enviado/s);
        assert.equal(recurso(r).length, 0);
        assert.doesNotMatch(r.content[0].text, /23790/);
        assert.ok(log.sql.some((q) => /^SELECT FIN\.NOSSONUM, FIN\.LINHADIGITAVEL, FIN\.CODIGOBARRA FROM TGFFIN FIN WHERE FIN\.NUFIN = 500$/.test(q)));
    }
});

await test('datas em dd/mm/aaaa (o DbExplorer devolve ISO)', async () => {
    assert.equal(dataBr('2026-09-04 00:00:00.0'), '04/09/2026');
    assert.equal(dataBr('05/01/2027 10:00:00'), '05/01/2027');
    assert.equal(dataBr(null), null);
    const { sv } = fake({ fins: [FIN({ DTVENC: '2026-09-02 00:00:00.0', DHBAIXA: '2026-09-04 00:00:00.0' })] });
    const t = JSON.parse((await sv.boleto({ nuFin: 500 })).content[0].text).titulos[0];
    assert.equal(t.vencimento, '02/09/2026');
    assert.equal(t.situacao, 'pago em 04/09/2026');
    const n = JSON.parse((await fake({ cab: CAB }).sv.nota({ nuNota: 12345 })).content[0].text).confirmacaoPendente.resumo;
    assert.equal(n.emissao, '01/12/2026');
});

await test('boleto: argumentos inválidos não chegam ao SQL', async () => {
    for (const a of [{}, { nuFin: '1 OR 1=1' }, { nuFin: 0 }, { nuNota: 'x' }]) {
        const { sv, log } = fake({ fins: [FIN()] });
        assert.ok((await sv.boleto(a)).isError, JSON.stringify(a));
        assert.equal(log.sql.length, 0);
    }
});

await test('erro do serviço: base64 Latin-1 decodificado; sucesso = null', () => {
    assert.equal(erroDoServico(ok('').data), null);
    assert.equal(erroDoServico(falha('Conta não configurada').data), 'Conta não configurada');
    assert.match(erroDoServico('<html>login</html>'), /inesperada/);
});

await test('arquivos: recurso vira link de 32 letras, que a máscara do WhatsApp não altera; base64 some', async () => {
    const arq = criarArquivos();
    const r = { content: [{ type: 'text', text: '{"nuNota":1}' }, { type: 'resource', resource: { uri: `${ARQUIVO_URI}DANFE-9876.pdf`, mimeType: 'application/pdf', blob: PDF.toString('base64') } }], structuredContent: { x: PDF.toString('base64') } };
    const out = arq.substituir(r, 'https://gw.exemplo/');
    assert.equal(out.content.length, 2);
    assert.ok(!('structuredContent' in out));
    const link = /https:\/\/gw\.exemplo\/arquivos\/([a-z]+)/.exec(out.content[1].text);
    assert.ok(link && ID_RE.test(link[1]), out.content[1].text);
    assert.ok(!out.content[1].text.includes(PDF.toString('base64')));
    const a = arq.obter(link[1]);
    assert.equal(a.nome, 'DANFE-9876.pdf'); assert.equal(a.tipo, 'application/pdf'); assert.ok(a.dados.equals(PDF));
    // a máscara (canal WhatsApp) mantém o link intacto
    assert.ok(maskResult(out).content[1].text.includes(link[0]));
});

await test('arquivos: vence no prazo, id inválido não acha nada, grande demais vira aviso', async () => {
    let t = 0;
    const arq = criarArquivos({ agora: () => t, ttlMs: 1000, maxBytes: 10 });
    const id = arq.guardar({ nome: 'a.pdf', tipo: 'application/pdf', dados: Buffer.from('12345') });
    assert.ok(arq.obter(id));
    t = 1000;
    assert.equal(arq.obter(id), null);
    for (const x of ['', '../etc/passwd', 'A'.repeat(32), 'a'.repeat(31)]) assert.equal(arq.obter(x), null);
    const out = arq.substituir({ content: [{ type: 'resource', resource: { uri: `${ARQUIVO_URI}g.pdf`, blob: Buffer.alloc(20).toString('base64') } }] }, 'http://x');
    assert.match(out.content[0].text, /não pôde ser entregue/);
    // recurso de outra origem passa sem mudança
    const outro = { content: [{ type: 'resource', resource: { uri: 'file:///x', text: 'y' } }] };
    assert.equal(arq.substituir(outro, 'http://x'), outro);
});

await test('arquivos: sem espaço, descarta os mais antigos', () => {
    const arq = criarArquivos({ maxTotal: 10, maxBytes: 10 });
    const a = arq.guardar({ nome: 'a', dados: Buffer.alloc(6) });
    const b = arq.guardar({ nome: 'b', dados: Buffer.alloc(6) });
    assert.equal(arq.obter(a), null);
    assert.ok(arq.obter(b));
});

await test('nome seguro e endereço público do gateway', () => {
    assert.equal(nomeSeguro('../../etc/passwd'), 'etc_passwd');
    assert.equal(nomeSeguro('DANFE "x".pdf'), 'DANFE_x_.pdf');
    assert.equal(nomeSeguro(''), 'arquivo');
    assert.equal(baseDoGateway({ MCP_PUBLIC_URL: 'https://sankhya-mcp.exemplo/mcp' }), 'https://sankhya-mcp.exemplo');
    assert.equal(baseDoGateway({ PORT: '3107' }), 'http://127.0.0.1:3107');
});

await test('as duas ferramentas são de leitura (canal WhatsApp e tokens só-leitura)', () => {
    assert.ok(READ_TOOLS.has('mge_nota_segunda_via'));
    assert.ok(READ_TOOLS.has('mge_boleto_segunda_via'));
});

console.log(`\n${passed} testes ok`);
