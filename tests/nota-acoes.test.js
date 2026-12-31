// MD-e e exclusão de nota: processo real do MCP (index.js) contra um Sankhya falso com banco em memória.
// Uso: node tests/nota-acoes.test.js [previa|registra|recusa|falha|lote|exclui|naoexclui]
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startFakePortal } from './fake-portal.js';
import { upstreamFingerprint } from '../core/upstream-fingerprint.js';

const MDE = 'ImportacaoXMLNotasSP.registrarManifestacao'; const EXCLUIR = 'CACSP.excluirNotas'; const SQL = 'DbExplorerSP.executeQuery';
const EMITENTE = '11111111000191'; const PROPRIA = '22222222000191';
const chave = (n, cnpj = EMITENTE, modelo = '55') => `522612${cnpj}${modelo}001${String(n).padStart(9, '0')}1${String(n).padStart(8, '0')}0`;
const xmlDe = (cStat, xMotivo, nProt) => `<infEvento><tpAmb>2</tpAmb><cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo><CNPJDest>99888777000166</CNPJDest><emailDest>pessoa@exemplo.test</emailDest>${nProt ? `<nProt>${nProt}</nProt>` : ''}</infEvento>`;

let b; // banco
const nota = (NUNOTA, o = {}) => ({ NUNOTA, CODEMP: 1, CODTIPOPER: 1402, TIPMOV: 'C', NUMNOTA: NUNOTA + 5, CHAVENFE: chave(NUNOTA), STATUSNOTA: 'L', STATUSNFE: null, VLRNOTA: 10.5, NFE: '2', CGC: PROPRIA, ...o });
const banco = (o = {}) => ({ cab: [nota(1), nota(2), nota(3)], exc: [], log: [], msgs: [], portal: [], vars: [], fin: [], liv: {}, itens: {}, pedidos: [], sefaz: {}, excluir: 'ok', sqlQuebra: null, ...o });
const evento = (n, TPEVENTO, cStat = 135) => ({ CHAVE: chave(n), SEQUENCIA: 1, CODEMP: 1, TPEVENTO, STATUS: 'M', TPAMB: '2', DHEVENTO: '2026-12-31', DHALTER: '2026-12-31', NUMPROTOC: cStat === 135 ? '891' : null, CODUSU: 0, XMLEV: xmlDe(cStat, 'Texto da SEFAZ', cStat === 135 ? '891' : null) });

function responderSql(sql) {
    assert.match(sql, /^SELECT /); assert.doesNotMatch(sql, /\b(UPDATE|DELETE|INSERT)\b/);
    const num = (re) => Number(re.exec(sql)?.[1]);
    const ch = /CHAVEACESSO = '(\d{44})'/.exec(sql)?.[1];
    if (/FROM TGFMDELOG/.test(sql)) return b.log.filter((l) => l.CHAVE === ch).map(({ CHAVE, ...l }) => l);
    if (/FROM TGFMDEMSGS/.test(sql)) return b.msgs.filter((l) => l.CHAVE === ch).map(({ CHAVE, ...l }) => l);
    if (/FROM TGFIXN/.test(sql)) return [{ N: b.portal.includes(ch) ? 1 : 0 }];
    if (/FROM TGFCAB_EXC/.test(sql)) return b.exc.filter((l) => l.NUNOTA === num(/NUNOTA = (\d+)/));
    if (/COUNT\(\*\) N FROM TGFCAB /.test(sql)) return [{ N: b.cab.filter((l) => l.NUNOTA === num(/NUNOTA = (\d+)/)).length }];
    if (/COUNT\(\*\) N FROM TGFLIV/.test(sql)) return [{ N: b.liv[num(/NUNOTA = (\d+)/)] ?? 0 }];
    if (/DISTINCT NUNOTA FROM TGFVAR/.test(sql)) return b.vars.filter(([o]) => o === num(/NUNOTAORIG = (\d+)/)).map(([, d]) => ({ NUNOTA: d }));
    if (/DISTINCT NUNOTAORIG FROM TGFVAR/.test(sql)) return b.vars.filter(([, d]) => d === num(/NUNOTA = (\d+)/)).map(([o]) => ({ NUNOTAORIG: o }));
    if (/FROM TGFFIN/.test(sql)) return b.fin.filter((l) => l.NUNOTA === num(/NUNOTA = (\d+)/)).map(({ NUNOTA, ...l }) => l);
    if (/FROM TGFITE/.test(sql)) return b.itens[num(/NUNOTA = (\d+)/)] ?? [];
    if (/FROM TGFCAB C/.test(sql)) {
        if (/CHAVENFE IN \(/.test(sql)) return b.cab.filter((l) => l.CHAVENFE && sql.includes(`'${l.CHAVENFE}'`)).map(({ NUNOTA, CHAVENFE, CGC }) => ({ NUNOTA, CHAVENFE, CGC }));
        const porChave = /CHAVENFE = '(\d{44})'/.exec(sql)?.[1];
        const quais = porChave ? null : (/NUNOTA IN \(([\d, ]+)\)/.exec(sql)?.[1] ?? String(num(/C\.NUNOTA = (\d+)/))).split(',').map(Number);
        return b.cab.filter((l) => (porChave ? l.CHAVENFE === porChave : quais.includes(l.NUNOTA)));
    }
    throw new Error(`SQL não previsto: ${sql}`);
}

function registrar(p) {
    const { chaveNFe, acao, codEmp } = p.params; const n = Number(p.params.nuNota);
    const r = b.sefaz[n] ?? { cStat: 135 };
    b.log.push(...(r.antes ?? []));
    if (r.mudo) return { status: '1', responseBody: {} };
    if (r.erro) return { status: '0', statusMessage: r.base64 ? Buffer.from(r.erro).toString('base64') : r.erro };
    if ([135, 136, 573, 650].includes(r.cStat)) b.log.push({ ...evento(n, Number(acao), r.cStat), SEQUENCIA: b.log.length + 1, CHAVE: chaveNFe, CODEMP: Number(codEmp) });
    if (![135, 136, 573].includes(r.cStat)) {
        b.msgs.push({ CHAVE: chaveNFe, CODEMP: 1, DHRESP: `t${b.msgs.length}`, SEQUENCIA: 1, STATUSRESP: r.cStat, MOTIVORESP: r.motivo ?? 'Rejeicao: motivo da SEFAZ' });
        return { status: '1', responseBody: { mensagem: { $: r.motivo ?? 'Rejeicao: motivo da SEFAZ' } } };
    }
    return { status: '1', responseBody: {} };
}
function excluir(p) {
    const n = Number(p.notas.nota.NUNOTA);
    if (b.excluir === 'mudo') return { status: '0' };
    if (b.excluir === 'erro') return { status: '0', statusMessage: 'CORE_E01234 Nota em ordem de carga' };
    if (b.excluir === 'pergunta') return { status: '1', clientEvents: { clientEvent: [{ $: 'confirma?' }] }, responseBody: {} };
    const fora = b.cab.find((l) => l.NUNOTA === n); b.cab = b.cab.filter((l) => l !== fora);
    // como o gatilho TRG_DLT_TGFCAB: só nota confirmada ou cupom
    if (b.excluir !== 'semregistro' && (fora.STATUSNOTA === 'L' || fora.SERIENOTA === 'CF')) b.exc.unshift({ NUNOTA: n, STATUSNOTA: fora.STATUSNOTA, DHEXCLUSAO: '2026-12-31 10:00' });
    return { status: '1', responseBody: {} };
}

const logins = []; const consultas = [];
const erp = createServer(async (req, res) => {
    let corpo = ''; for await (const c of req) corpo += c;
    const url = new URL(req.url, 'http://x'); const servico = url.searchParams.get('serviceName'); const p = corpo ? JSON.parse(corpo).requestBody : null;
    const dizer = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ serviceName: servico, ...o })); };
    if (servico === 'MobileLoginSP.login') { logins.push([req.socket.localPort, p?.NOMUSU?.$]); return dizer({ status: '1', responseBody: { jsessionid: { $: 'SESSAOSECRETA' } } }); }
    if (servico === SQL) {
        consultas.push(req.socket.localPort);
        if (b.semContagem?.(p.sql)) return dizer({ status: '1', responseBody: { fieldsMetadata: [{ name: 'N' }], rows: [] } });
        if (b.sqlQuebra?.(p.sql)) return dizer({ status: '0', statusMessage: 'banco fora' });
        const linhas = responderSql(p.sql); const colunas = [...new Set(linhas.flatMap((l) => Object.keys(l)))];
        return dizer({ status: '1', responseBody: { fieldsMetadata: colunas.map((name) => ({ name })), rows: linhas.map((l) => colunas.map((c) => l[c] ?? null)) } });
    }
    b.pedidos.push({ servico, modulo: url.pathname.split('/')[1], corpo: p });
    const n = Number(p.params?.nuNota ?? p.notas?.nota?.NUNOTA);
    const r = servico === MDE ? registrar(p) : servico === EXCLUIR ? excluir(p) : assert.fail(servico);
    if (b.cai === n) return req.socket.destroy();
    dizer(r);
});
erp.listen(0, '127.0.0.1'); await new Promise((r) => erp.once('listening', r));
const raiz = mkdtempSync(path.join(tmpdir(), 'nota-acoes-'));
let client; let logs = 0; const ERP = (s = erp) => `http://127.0.0.1:${s.address().port}`;
async function abrir(extra = {}) {
    client = new Client({ name: 'nota', version: '1' });
    const id = ++logs;
    await client.connect(new StdioClientTransport({ command: 'node', args: ['index.js'], stderr: 'pipe', env: {
        ...process.env, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'AGENT_ENV', SANKHYA_PROFILE: 'teste', SANKHYA_ALLOW_WRITE: 'true',
        SANKHYA_BASE_URL: `http://127.0.0.1:${erp.address().port}`, SANKHYA_MGE_USER: 'SERVICO', SANKHYA_MGE_PASS: 'senha-ficticia', SANKHYA_DB_TYPE: 'oracle', SANKHYA_RELAY_ACTION_ID: '',
        SANKHYA_COOKIES_PATH: path.join(raiz, `${id}.json`), SANKHYA_LOG_PATH: path.join(raiz, `${id}.log`), SANKHYA_LOGIN_PARADA_DIR: path.join(raiz, `p${id}`),
        SANKHYA_CLIENT_NAME: 'Empresa Teste', SANKHYA_CLIENT_ENVIRONMENT: 'homologacao', ...extra } }));
}
async function chamar(name, args) {
    const r = await client.callTool({ name, arguments: args });
    const t = r.content.map((c) => c.text ?? '').join('\n');
    assert.doesNotMatch(t, /SESSAOSECRETA|senha-ficticia|99888777000166|pessoa@exemplo/, 'nada de sessão, senha ou dado de quem assinou');
    let j = null; try { j = JSON.parse(r.content[0].text); } catch { /* erro em texto */ }
    return { erro: r.isError === true, t, j };
}
const mde = (args) => chamar('mge_mde_registrar_evento', { evento: 'CONFIRMACAO', ...args });
const apagar = (args) => chamar('mge_nota_excluir', args);

const grupos = {
    // AC-01
    async previa() {
        b = banco({ log: [evento(1, 210210)], portal: [chave(2)] });
        const r = await mde({ nunota: [1, 2] });
        assert.equal(r.j.dryRun, true); assert.equal(b.pedidos.length, 0);
        const [um, dois] = r.j.notas;
        assert.deepEqual([um.NUNOTA, um.CODEMP, um.CODTIPOPER, um.NUMNOTA, um.chave, um.STATUSNOTA], [1, 1, 1402, 6, chave(1), 'L']);
        assert.deepEqual(um.eventosExistentes.map((e) => [e.evento, e.cStat, e.protocolo]), [['CIENCIA', 135, '891']]);
        assert.deepEqual([um.eventoJaRegistrado, um.podeEnviar, um.aviso], [false, true, undefined]);
        assert.match(dois.aviso, /CIENCIA/);
        assert.deepEqual(um.ambiente, { cliente: 'Empresa Teste', ambiente: 'homologação', url: ERP(), nfeDaEmpresa: '2 = homologação SEFAZ' });
        assert.equal((await mde({ nunota: 1, evento: 'CIENCIA' })).j.notas[0].eventoJaRegistrado, true);
        b.cab[0].NFE = '1'; assert.match((await mde({ chave: chave(1) })).j.notas[0].ambiente.nfeDaEmpresa, /PRODUÇÃO SEFAZ/);
        b = banco({ vars: [[1, 7], [8, 1]], fin: [{ NUNOTA: 1, NUFIN: 50, DHBAIXA: '2026-12-01' }], liv: { 1: 2 }, itens: { 1: [{ SEQUENCIA: 1, ATUALESTOQUE: 1 }, { SEQUENCIA: 2, ATUALESTOQUE: 0 }, { SEQUENCIA: 3, ATUALESTOQUE: -1 }] } });
        const x = await apagar({ nunota: 1 });
        assert.equal(x.j.dryRun, true); assert.equal(b.pedidos.length, 0); assert.equal(b.cab.length, 3);
        assert.deepEqual(x.j.nota.vinculosTGFVAR, { comoOrigemDe: [7], comoDestinoDe: [8] });
        assert.deepEqual([x.j.nota.titulosTGFFIN[0].NUFIN, x.j.nota.linhasTGFLIV, x.j.nota.totalItens, x.j.nota.podeExcluir], [50, 2, 3, false]);
        assert.deepEqual(x.j.nota.itensQueMexemNoEstoque.map((i) => i.SEQUENCIA), [1, 3]); assert.match(x.j.nota.avisoFinanceiro, /1 título/);
        // trocar nome ou tipo do cliente no portal renova o processo que mostra o ambiente
        const f = (e) => upstreamFingerprint({ SANKHYA_CLIENT_NAME: 'A', SANKHYA_CLIENT_ENVIRONMENT: 'homologacao', ...e });
        assert.notEqual(f(), f({ SANKHYA_CLIENT_NAME: 'B' })); assert.notEqual(f(), f({ SANKHYA_CLIENT_ENVIRONMENT: 'producao' }));
    },
    // AC-01, pelo gateway: o cadastro trocado no portal não deixa a sessão aberta agir com o destino antigo
    async cadastro() {
        const T = 'smcp_nota-acoes-test-only'; const social = { name: 'Empresa Teste', environment: 'homologacao', baseUrl: `${ERP()}/mge`, databaseType: 'oracle' };
        const outra = { ...social, name: 'Outra' };
        const portal = await startFakePortal({ clients: { social, outra }, tokens: { [T]: { social: 'write', outra: 'write' } } });
        const livre = createServer().listen(0, '127.0.0.1'); await once(livre, 'listening'); const porta = livre.address().port; await new Promise((r) => livre.close(r));
        const gw = spawn(process.execPath, ['http-server.js'], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, ...portal.env, HOME: raiz, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_HTTP_HOST: '127.0.0.1', SANKHYA_HTTP_PORT: String(porta) } });
        let err = ''; gw.stderr.on('data', (c) => { err += c; });
        const abertos = []; const erp2 = createServer((q, s) => erp.emit('request', q, s)).listen(0, '127.0.0.1'); await once(erp2, 'listening');
        const conectar = async (perfil) => {
            const c = new Client({ name: 'cadastro', version: '1' }); abertos.push(c); const url = new URL(`http://127.0.0.1:${porta}/mcp`); if (perfil) url.searchParams.set('profile', perfil);
            await c.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${T}` } } })); return c;
        };
        const usar = async (c, name, args) => { const r = await c.callTool({ name, arguments: args }); const t = r.content.map((x) => x.text).join('\n'); let j = null; try { j = JSON.parse(r.content[0].text); } catch { /* recusa */ } return { erro: r.isError === true, t, j }; };
        const acoes = [['mge_mde_registrar_evento', { nunota: 1, evento: 'CIENCIA' }, (j) => j.notas[0].ambiente], ['mge_nota_excluir', { nunota: 1 }, (j) => j.ambiente]];
        try {
            for (let i = 0; !err.includes('gateway rodando'); i++) { assert.ok(i < 200, err); await new Promise((r) => setTimeout(r, 50)); }
            b = banco(); logins.length = 0;
            const multi = await conectar(); let fixo;
            const ver = async (cliente, ambiente, onde2 = erp) => {
                consultas.length = 0;
                fixo = await conectar('social'); assert.ok(!(await usar(multi, 'sankhya_selecionar_cliente', { cliente: 'social' })).erro);
                for (const [nome, args, onde] of acoes) for (const [c, extra] of [[fixo, {}], [multi, { cliente: 'social' }]]) {
                    const r = await usar(c, nome, { ...args, ...extra }); assert.ok(!r.erro, r.t);
                    assert.deepEqual(onde(r.j), { cliente, ambiente, url: ERP(onde2), nfeDaEmpresa: '2 = homologação SEFAZ' });
                }
                assert.deepEqual([...new Set(consultas)], [onde2.address().port], 'as leituras foram só ao endereço do cadastro');
            };
            const recusadas = async () => {
                for (const [nome, args] of acoes) for (const [c, extra] of [[fixo, {}], [multi, { cliente: 'social' }]]) for (const confirm of [false, true]) {
                    const r = await usar(c, nome, { ...args, ...extra, confirm }); assert.ok(r.erro); assert.match(r.t, /RECUSADO: o cadastro deste cliente mudou/);
                }
                assert.equal(b.pedidos.length, 0, 'nada foi enviado');
            };
            await ver('Empresa Teste', 'homologação');
            social.name = 'Nome Novo'; await recusadas(); await ver('Nome Novo', 'homologação');
            social.environment = 'producao'; await recusadas(); await ver('Nome Novo', 'PRODUÇÃO');
            social.baseUrl = `${ERP(erp2)}/mge`; await recusadas(); await ver('Nome Novo', 'PRODUÇÃO', erp2);
            assert.deepEqual([...new Set(logins.map(String))], [`${erp.address().port},mcp`, `${erp2.address().port},mcp`]); logins.length = 0;
            social.secrets = { erpUser: 'outro', erpPassword: 'senha-ficticia' }; await recusadas(); await ver('Nome Novo', 'PRODUÇÃO', erp2);
            assert.deepEqual([...new Set(logins.map(String))], [`${erp2.address().port},outro`], 'depois de selecionar, entra com o usuário novo');
            const c = fixo;
            // portal fora do ar: não dá para conferir, então não envia
            await portal.close(); const fora = await usar(c, 'mge_nota_excluir', { nunota: 1, confirm: true }).catch((e) => ({ erro: true, t: e.message })); assert.ok(fora.erro, fora.t); assert.equal(b.pedidos.length, 0);
        } finally {
            await Promise.all(abertos.map((x) => x.close().catch(() => {}))); if (gw.exitCode === null) { const fim = once(gw, 'exit'); gw.kill('SIGTERM'); await fim; } await portal.close().catch(() => {}); erp2.closeAllConnections(); erp2.close();
        }
    },
    // AC-02
    async registra() {
        for (const [ev, cod] of [['CIENCIA', 210210], ['CONFIRMACAO', 210200], ['DESCONHECIMENTO', 210220], ['NAO_REALIZADA', 210240]]) {
            b = banco({ sefaz: { 1: { cStat: ev === 'CIENCIA' ? 136 : 135 } } });
            const just = ev === 'NAO_REALIZADA' ? { justificativa: 'Mercadoria devolvida na portaria' } : {};
            const r = await mde({ nunota: 1, evento: ev, confirm: true, permitir_evento_irreversivel: true, ...just });
            assert.ok(!r.erro, r.t);
            assert.deepEqual(b.pedidos, [{ servico: MDE, modulo: 'mge', corpo: { params: { chaveNFe: chave(1), acao: String(cod), multiRegistros: 'false', codEmp: '1', nuNota: '1', ...just } } }]);
            const [x] = r.j.resultados;
            assert.deepEqual([x.situacao, x.cStat, x.xMotivo, x.linhaTGFMDELOG.TPEVENTO], ['REGISTRADO', ev === 'CIENCIA' ? 136 : 135, 'Texto da SEFAZ', cod]);
            if (ev !== 'CIENCIA') assert.equal(x.protocolo, '891');
        }
        b = banco({ sefaz: { 1: { cStat: 135, antes: [evento(1, 210210)] } } });
        const r = await mde({ chave: chave(1), confirm: true });
        assert.deepEqual([r.j.resultados[0].linhaTGFMDELOG.TPEVENTO, r.j.resultados[0].outrosEventosGravados.map((e) => e.evento)], [210200, ['CIENCIA']]);
    },
    // AC-03
    async recusa() {
        const casos = [
            [{ nunota: 1 }, /já está registrado/, { log: [evento(1, 210200)] }], [{ nunota: 1 }, /já está registrado/, { log: [evento(1, 210200, 573)] }],
            [{ nunota: 9 }, /não encontrada: NUNOTA 9/], [{ nunota: [1, 1] }, /repetida/], [{ nunota: [] }, /vazia|Invalid|obrig/i], [{ nunota: 1.5 }, /inteiro/], [{ nunota: '1 OR 1=1' }, /inteiro/],
            [{ chave: '123' }, /44 dígitos/], [{ chave: chave(1), nunota: 1 }, /um dos dois/], [{}, /um dos dois/], [{ chave: chave(99) }, /Nenhuma nota/], [{ nunota: 1, evento: 'OUTRO' }, /evento deve ser/],
            ...[{ chave: chave(1) }, { nunota: 1 }, { nunota: 2 }, { nunota: [1, 2] }].map((a) => [a, /mais de uma nota recebida/, { cab: [nota(1), nota(2, { CHAVENFE: chave(1) })] }]),
            [{ nunota: 1, evento: 'DESCONHECIMENTO' }, /não pode ser desfeito/], [{ nunota: 1, evento: 'NAO_REALIZADA', justificativa: 'Mercadoria devolvida' }, /não pode ser desfeito/],
            [{ nunota: 1, evento: 'NAO_REALIZADA', permitir_evento_irreversivel: true }, /15 a 255/], [{ nunota: 1, evento: 'NAO_REALIZADA', permitir_evento_irreversivel: true, justificativa: 'curta' }, /15 a 255/],
            [{ nunota: 1, justificativa: 'Mercadoria devolvida' }, /só vale para/],
            [{ nunota: 1 }, /própria empresa/, { cab: [nota(1, { CHAVENFE: chave(1, PROPRIA) })] }], [{ nunota: 1 }, /modelo 55/, { cab: [nota(1, { CHAVENFE: chave(1, EMITENTE, '57') })] }],
            [{ nunota: 1 }, /não tem chave/, { cab: [nota(1, { CHAVENFE: null })] }], [{ nunota: 1 }, /TGFEMP.NFE/, { cab: [nota(1, { NFE: null })] }],
        ];
        for (const [args, re, o] of casos) { b = banco(o); const r = await mde({ ...args, confirm: true }); assert.ok(r.erro, JSON.stringify(args)); assert.match(r.t, re); assert.equal(b.pedidos.length, 0, JSON.stringify(args)); }
        // rejeição por nota cancelada fica no log como "M", mas não é evento registrado
        b = banco({ log: [evento(1, 210200, 650)] }); assert.equal((await mde({ nunota: 1 })).j.notas[0].podeEnviar, true);
        // transferência entre filiais: a saída (própria) e a entrada têm a mesma chave; só a entrada manifesta
        const saida = nota(1, { TIPMOV: 'V', CHAVENFE: chave(1, PROPRIA) }); const entrada = nota(2, { CODEMP: 8, CGC: '22333444000155', CHAVENFE: chave(1, PROPRIA) });
        for (const args of [{ nunota: 2 }, { chave: chave(1, PROPRIA) }]) {
            b = banco({ cab: [saida, entrada] }); const r = await mde({ ...args, confirm: true }); assert.ok(!r.erro, r.t);
            assert.deepEqual(b.pedidos.map((p) => [p.corpo.params.nuNota, p.corpo.params.codEmp]), [['2', '8']]);
        }
        for (const [args, cab, re] of [[{ nunota: 1 }, [saida, entrada], /própria empresa/], [{ chave: chave(1, PROPRIA) }, [saida], /própria empresa/], [{ nunota: 2 }, [saida, entrada, { ...entrada, NUNOTA: 3 }], /também na NUNOTA 3\)/], [{ chave: chave(1, PROPRIA) }, [saida, entrada, { ...entrada, NUNOTA: 3 }], /NUNOTA 2, 3/]]) {
            b = banco({ cab }); const r = await mde({ ...args, confirm: true }); assert.ok(r.erro); assert.match(r.t, re); assert.equal(b.pedidos.length, 0);
        }
        // segunda vez na mesma nota
        b = banco(); assert.ok(!(await mde({ nunota: 1, confirm: true })).erro); assert.match((await mde({ nunota: 1, confirm: true })).t, /já está registrado/); assert.equal(b.pedidos.length, 1);
    },
    // AC-04
    async falha() {
        const caso = async (o, situacao, re) => { b = banco(o); const r = await mde({ nunota: 1, confirm: true }); assert.ok(r.erro, situacao); assert.equal(r.j.ok, false); assert.equal(r.j.resultados[0].situacao, situacao, r.t); assert.equal(r.j.resultados[0].registrado, false); assert.match(r.t, re); assert.equal(b.pedidos.length, 1); return r.j.resultados[0]; };
        await caso({ sefaz: { 1: { mudo: true } } }, 'NAO_REGISTRADO', /O banco não mudou/);
        assert.equal((await caso({ sefaz: { 1: { cStat: 596 } } }, 'REJEITADO', /motivo da SEFAZ/)).cStat, 596);
        await caso({ sefaz: { 1: { cStat: 650 } } }, 'REJEITADO', /650/);
        await caso({ sefaz: { 1: { cStat: 573 } } }, 'DUPLICADO_NA_SEFAZ', /já tinha este evento/);
        await caso({ sefaz: { 1: { erro: 'CORE_E09999 Certificado vencido' } } }, 'NAO_REGISTRADO', /CORE_E09999 Certificado vencido/);
        await caso({ sefaz: { 1: { erro: 'CORE_E09999 Certificado vencido', base64: true } } }, 'NAO_REGISTRADO', /CORE_E09999 Certificado vencido/);
        await caso({ cai: 1, sefaz: { 1: { mudo: true } } }, 'SEM_RESPOSTA', /antes de repetir/);
        // texto real da homologação: vem no erro do ERP ou só em TGFMDEMSGS, sem número de retorno
        const MUDA = 'Falha ao conectar-se ao servidor de autorização de documentos eletrônicos. Tempo máximo excedido (Timeout).';
        for (const s of [{ erro: MUDA }, { cStat: null, motivo: MUDA }]) assert.equal((await caso({ sefaz: { 1: s } }, 'SEFAZ_NAO_RESPONDEU', /Tempo máximo excedido/)).cStat, null);
        assert.equal((await caso({ sefaz: { 1: { cStat: null, motivo: 'Outro motivo' } } }, 'REJEITADO', /Outro motivo/)).cStat, null);
        // a ciência automática entrou, a confirmação não
        const r = await caso({ sefaz: { 1: { mudo: true, antes: [evento(1, 210210)] } } }, 'NAO_REGISTRADO', /CIENCIA/); assert.equal(r.linhaTGFMDELOG, null);
        // caiu a conexão, mas o banco mostra o registro
        b = banco({ cai: 1 }); assert.equal((await mde({ nunota: 1, confirm: true })).j.resultados[0].situacao, 'REGISTRADO');
        b = banco({ sqlQuebra: (s) => b.pedidos.length > 0 && /TGFMDELOG/.test(s) }); assert.match((await mde({ nunota: 1, confirm: true })).t, /NAO_CONFERIDO/);
    },
    // AC-05
    async lote() {
        b = banco({ sefaz: { 2: { cStat: 596 } } });
        const r = await mde({ nunota: [1, 2, 3], confirm: true });
        assert.ok(r.erro); assert.deepEqual([r.j.registradas, r.j.naoEnviadas, r.j.resultados.map((x) => x.situacao)], [[1], [3], ['REGISTRADO', 'REJEITADO']]);
        assert.deepEqual(b.pedidos.map((p) => p.corpo.params.nuNota), ['1', '2']);
        b = banco({ log: [evento(2, 210200)] });
        const d = await mde({ nunota: [1, 2, 3], confirm: true });
        assert.deepEqual([d.j.registradas, d.j.naoEnviadas, b.pedidos.length], [[1], [2, 3], 1]); assert.match(d.j.parou, /NUNOTA 2 recusada antes do envio/);
        b = banco(); assert.deepEqual((await mde({ nunota: [3, 1], confirm: true })).j.registradas, [3, 1]);
    },
    // AC-06
    async exclui() {
        b = banco({ exc: [{ NUNOTA: 1, DHEXCLUSAO: '2020-01-01' }] });
        const r = await apagar({ nunota: 1, confirm: true });
        assert.ok(!r.erro, r.t); assert.deepEqual([r.j.excluida, r.j.conferencia.saiuDeTGFCAB, r.j.conferencia.TGFCAB_EXC.DHEXCLUSAO], [true, true, '2026-12-31 10:00']);
        assert.deepEqual(b.pedidos.map((p) => [p.servico, p.modulo, p.corpo.notas.nota]), [[EXCLUIR, 'mgecom', { NUNOTA: '1' }]]);
        assert.match((await apagar({ nunota: 1, confirm: true })).t, /já foi excluída/); assert.equal(b.pedidos.length, 1);
        for (const [o, guarda] of [[{ STATUSNOTA: 'A' }, false], [{ STATUSNOTA: 'A', SERIENOTA: 'CF' }, true]]) {
            b = banco({ cab: [nota(1, o)] }); assert.equal((await apagar({ nunota: 1 })).j.nota.ficaEmTGFCAB_EXC, guarda);
            const p = await apagar({ nunota: 1, confirm: true });
            assert.ok(!p.erro, p.t); assert.deepEqual([p.j.situacao, Boolean(p.j.conferencia.TGFCAB_EXC), /não estava confirmada/.test(p.j.observacao ?? '')], ['EXCLUIDA', guarda, !guarda]);
            assert.equal(p.j.notaAntes.NUNOTA, 1);
        }
    },
    // AC-07
    async naoexclui() {
        for (const [o, re] of [[{ cab: [nota(1, { STATUSNFE: 'A' })] }, /cancelar, não excluir/], [{ liv: { 1: 1 } }, /TGFLIV/]]) {
            b = banco(o); const r = await apagar({ nunota: 1, confirm: true }); assert.ok(r.erro); assert.match(r.t, re); assert.equal(b.pedidos.length, 0); assert.equal((await apagar({ nunota: 1 })).j.nota.podeExcluir, false);
        }
        b = banco(); assert.match((await apagar({ nunota: 77, confirm: true })).t, /não encontrada/); assert.match((await apagar({ nunota: '1 OR 1=1', confirm: true })).t, /inteiro/); assert.equal(b.pedidos.length, 0);
        for (const [modo, situacao, re] of [['mudo', 'NAO_EXCLUIDA', /respondeu sem mensagem/], ['erro', 'NAO_EXCLUIDA', /CORE_E01234 Nota em ordem de carga/], ['pergunta', 'NAO_EXCLUIDA', /confirma\?/], ['semregistro', 'EXCLUIDA_SEM_REGISTRO', /não apareceu em TGFCAB_EXC/]]) {
            b = banco({ excluir: modo }); const r = await apagar({ nunota: 1, confirm: true }); assert.ok(r.erro, modo); assert.equal(r.j.situacao, situacao); assert.match(r.t, re);
        }
        b = banco({ excluir: 'mudo', cai: 1 }); assert.equal((await apagar({ nunota: 1, confirm: true })).j.situacao, 'SEM_RESPOSTA');
        b = banco({ sqlQuebra: (s) => b.pedidos.length > 0 && /TGFCAB/.test(s) }); assert.equal((await apagar({ nunota: 1, confirm: true })).j.situacao, 'NAO_CONFERIDA');
        // contagem que não veio não vale como "a nota saiu" nem como "sem livro fiscal"
        b = banco({ cab: [nota(1, { STATUSNOTA: 'A' })], semContagem: (s) => b.pedidos.length > 0 && /FROM TGFCAB /.test(s) }); assert.equal((await apagar({ nunota: 1, confirm: true })).j.situacao, 'NAO_CONFERIDA');
        b = banco({ semContagem: (s) => /TGFLIV/.test(s) }); assert.ok((await apagar({ nunota: 1, confirm: true })).erro); assert.equal(b.pedidos.length, 0);
        await client.close(); await abrir({ SANKHYA_ALLOW_WRITE: 'false' }); b = banco();
        for (const r of [await apagar({ nunota: 1, confirm: true }), await mde({ nunota: 1, confirm: true })]) { assert.ok(r.erro); assert.match(r.t, /somente leitura/); }
        assert.equal(b.pedidos.length, 0);
    },
};

const pedidos = process.argv.slice(2);
try {
    for (const g of pedidos.length ? pedidos : Object.keys(grupos)) {
        await abrir();
        try { await grupos[g](); console.log(`ok ${g}`); } finally { await client.close().catch(() => {}); }
    }
    for (let i = 1; i <= logs; i++) if (existsSync(path.join(raiz, `${i}.log`))) assert.doesNotMatch(readFileSync(path.join(raiz, `${i}.log`), 'utf8'), /senha-ficticia|SESSAOSECRETA/);
} finally { erp.closeAllConnections(); erp.close(); rmSync(raiz, { recursive: true, force: true }); }
