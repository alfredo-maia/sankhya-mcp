// Segunda via (tools/segunda-via.js) e arquivos temporários do gateway (core/arquivos.js).
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'segunda-via-test-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'SOCIAL',
    SANKHYA_MGE_PASS: 'test-only', SANKHYA_LOG_PATH: path.join(dir, 'audit.log'),
    SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'), SANKHYA_BASE_URL: 'http://127.0.0.1:9' });

const { criarSegundaVia, erroDoServico, identificarNota } = await import('../tools/segunda-via.js');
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
function fake({ pdfBoleto = true, cab, nfeXml = null, fins = [], danfe = ok('<documento valor="preVisualizacao_1"/>'), boleto = ok('<boleto valor="boleto_1"/>'), arquivo = PDF } = {}) {
    const log = { sql: [], servicos: [], downloads: [] };
    const query = async (sql) => {
        log.sql.push(sql);
        if (/FROM TGFCAB/.test(sql)) return tabela(['NUNOTA', 'NUMNOTA', 'CHAVENFE', 'STATUSNFE', 'TIPMOV', 'CODPARC'], cab ? [cab] : []);
        if (/GETLENGTH|DATALENGTH/.test(sql)) return tabela(['TAM'], nfeXml === null ? [] : [[nfeXml.length]]);
        if (/FROM TGFNFE/.test(sql)) {
            // imita DBMS_LOB.SUBSTR(campo, qtd, inicio) / SUBSTRING(campo, inicio, qtd)
            const partes = [...sql.matchAll(/DBMS_LOB\.SUBSTR\(NFE\.XMLENVCLI, (\d+), (\d+)\)|SUBSTRING\(CAST\(NFE\.XMLENVCLI AS VARCHAR\(MAX\)\), (\d+), (\d+)\)/g)]
                .map((m) => (m[1] ? nfeXml.substr(Number(m[2]) - 1, Number(m[1])) : nfeXml.substr(Number(m[3]) - 1, Number(m[4]))));
            if (/XMLENVCLI FROM/.test(sql)) return tabela(['XMLENVCLI'], [['oracle.sql.CLOB@4f325007']]);
            return tabela(partes.map((_, i) => `P${i}`), [partes]);
        }
        if (/FROM TGFFIN/.test(sql)) return tabela(['NUFIN', 'NUNOTA', 'NUMNOTA', 'DESDOBRAMENTO', 'DTVENC', 'VLRDESDOB', 'DHBAIXA', 'RECDESP', 'NOSSONUM', 'LINHADIGITAVEL', 'CODIGOBARRA', 'EMVPIX', 'CODCTABCOINT', 'TIPOBOLETO'], fins);
        throw new Error(`SQL inesperado: ${sql}`);
    };
    const sessao = async (fluxo) => fluxo('S1');
    const chamar = async (servico, corpo, session) => { log.servicos.push({ servico, corpo, session }); return servico.startsWith('ImpressaoNotasSP') ? danfe : boleto; };
    const baixar = async (chave, session) => { log.downloads.push({ chave, session }); return arquivo; };
    return { sv: criarSegundaVia({ query, sessao, chamar, baixar, pdfBoleto }), log };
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
    const r = await sv.nota({ nuNota: 12345 });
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
    assert.match((await fake({}).sv.nota({ nuNota: 1 })).content[0].text, /não encontrada/);
    const e1 = await fake({ cab: CAB, danfe: falha('Usuário sem permissão para imprimir') }).sv.nota({ nuNota: 12345 });
    assert.ok(e1.isError); assert.match(e1.content[0].text, /sem permissão para imprimir/);
    const e2 = await fake({ cab: CAB, danfe: ok('<avisos><aviso>Documento 12345: modelo sem relatório</aviso></avisos>') }).sv.nota({ nuNota: 12345 });
    assert.match(e2.content[0].text, /modelo sem relatório/);
    const e3 = await fake({ cab: CAB, arquivo: Buffer.from('<html>login</html>') }).sv.nota({ nuNota: 12345 });
    assert.match(e3.content[0].text, /não é um PDF/);
});

await test('XML: só com xml=true, do TGFNFE.XMLENVCLI, e só se for XML de NF-e', async () => {
    const xml = '<?xml version="1.0"?><nfeProc versao="4.00"><NFe/></nfeProc>';
    const { sv, log } = fake({ cab: CAB, nfeXml: xml });
    const r = await sv.nota({ nuNota: 12345, danfe: false, xml: true });
    assert.equal(log.servicos.length, 0);
    const [arq] = recurso(r);
    assert.equal(arq.resource.mimeType, 'application/xml');
    assert.equal(Buffer.from(arq.resource.blob, 'base64').toString('utf8'), xml);
    // XML grande (mais de 16 pedaços de 1000): várias consultas, texto inteiro e na ordem; acentos ok
    const grande = `<nfeProc>${'ação-'.repeat(7000)}</nfeProc>`;
    const g = fake({ cab: CAB, nfeXml: grande });
    const rg = await g.sv.nota({ nuNota: 12345, danfe: false, xml: true });
    assert.equal(Buffer.from(recurso(rg)[0].resource.blob, 'base64').toString('utf8'), grande);
    assert.ok(g.log.sql.filter((q) => /DBMS_LOB\.SUBSTR/.test(q)).length >= 3);
    assert.ok(g.log.sql.every((q) => !/SELECT NFE\.XMLENVCLI FROM/.test(q)), 'não lê o CLOB inteiro (vem como oracle.sql.CLOB@)');
    const sem = await fake({ cab: CAB, nfeXml: 'lixo' }).sv.nota({ nuNota: 12345, danfe: false, xml: true });
    assert.ok(sem.isError); assert.match(sem.content[0].text, /XML autorizado/);
    // DANFE ok + XML ausente: entrega o DANFE e avisa
    const meio = await fake({ cab: CAB }).sv.nota({ nuNota: 12345, xml: true });
    assert.ok(!meio.isError); assert.equal(recurso(meio).length, 1); assert.match(meio.content[0].text, /avisos/);
});

const FIN = (o = {}) => {
    const t = { NUFIN: 500, NUNOTA: 12345, NUMNOTA: 9876, DESDOBRAMENTO: 1, DTVENC: '10/01/2027', VLRDESDOB: 100.5, DHBAIXA: null, RECDESP: 1,
        NOSSONUM: '000123', LINHADIGITAVEL: '23790.00000 00000.000000 00000.000000 1 00000000010050', CODIGOBARRA: '2379'.padEnd(44, '0'), EMVPIX: '00020126...6304ABCD',
        CODCTABCOINT: 7, TIPOBOLETO: 'A', ...o };
    return ['NUFIN', 'NUNOTA', 'NUMNOTA', 'DESDOBRAMENTO', 'DTVENC', 'VLRDESDOB', 'DHBAIXA', 'RECDESP', 'NOSSONUM', 'LINHADIGITAVEL', 'CODIGOBARRA', 'EMVPIX', 'CODCTABCOINT', 'TIPOBOLETO'].map((k) => t[k]);
};

await test('boleto sem pdf: só leitura (linha digitável, código de barras, PIX), nenhum serviço chamado', async () => {
    const { sv, log } = fake({ fins: [FIN()] });
    const r = await sv.boleto({ nuFin: 500 });
    assert.equal(log.servicos.length, 0);
    const { titulos } = JSON.parse(r.content[0].text);
    assert.equal(titulos[0].linhaDigitavel, FIN()[9]);
    assert.equal(titulos[0].pixCopiaECola, '00020126...6304ABCD');
    assert.match(log.sql[0], /FIN\.NUFIN = 500 AND FIN\.RECDESP = 1/);
});

await test('boleto pdf: reimprime com o MESMO nosso número (reimprimir=true) na mesma sessão do download', async () => {
    const { sv, log } = fake({ fins: [FIN()] });
    const r = await sv.boleto({ nuFin: 500, pdf: true });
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
        [{ DHBAIXA: '05/01/2027' }, /já baixado/],
        [{ NOSSONUM: null }, /sem nosso número/],
        [{ TIPOBOLETO: 'R' }, /API do banco/],
        [{ TIPOBOLETO: 'I' }, /PIX cobrança/],
    ];
    for (const [o, re] of casos) {
        const { sv, log } = fake({ fins: [FIN(o)] });
        const r = await sv.boleto({ nuFin: 500, pdf: true });
        assert.equal(log.servicos.length, 0, JSON.stringify(o));
        assert.match(JSON.parse(r.content[0].text).titulos[0].pdf, re);
        assert.equal(recurso(r).length, 0);
    }
});

await test('boleto pdf desligado (padrão em produção): não chama o serviço, devolve só os dados', async () => {
    const { sv, log } = fake({ pdfBoleto: false, fins: [FIN()] });
    const r = await sv.boleto({ nuFin: 500, pdf: true });
    assert.equal(log.servicos.length, 0);
    assert.equal(recurso(r).length, 0);
    const { titulos } = JSON.parse(r.content[0].text);
    assert.match(titulos[0].pdf, /ainda não liberada/);
    assert.equal(titulos[0].linhaDigitavel, FIN()[9]);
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
