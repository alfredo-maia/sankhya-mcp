// Gravação sem resposta: o Sankhya a recebe uma vez só, e o agente sabe que precisa conferir antes de repetir.
// Processo real do MCP (index.js) contra um Sankhya falso que conta cada envio recebido.
// Uso: node tests/gravacao-sem-resposta.test.js [uma-vez|sessao|aviso|leitura|gateway]
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { falhaDeLogin } from '../core/login-block.js';
import { READ_TOOLS } from '../core/tool-policy.js';

const RELAY = 'ActionButtonsSP.executeJava';
const SALVAR = 'CRUDServiceProvider.saveRecord';
const LOGIN = 'MobileLoginSP.login';
const AVISO = /pode ter sido conclu[ií]da/;
const protocolo = (o) => ({ status: '1', statusMessage: 'DM_MCP_RELAY_V1:' + JSON.stringify({ protocol: 1, operation: 'SAVE_RECORD', ...o }) });
const gravou = protocolo({ ok: true, saved: true, responseBody: '<r><NUCAMPO>555</NUCAMPO></r>' });
// formato real da recusa do Sankhya (tests/action-button-diagnostic.test.js)
const recusa = (statusMessage, extra) => ({ serviceName: RELAY, status: '0', pendingPrinting: 'false', transactionId: 'BC0D03791D9959E3A08154735B2BBB46', statusMessage, ...extra });
let regra = {}; // serviço -> { espera, http, corpo, cai }
let recebidas = [];
let tokens = [];
let sessoes = [];
let logins = 0;
const erp = createServer(async (req, res) => {
    for await (const _ of req); // consome o corpo
    const servico = new URL(req.url, 'http://x').searchParams.get('serviceName');
    if (servico !== LOGIN) { recebidas.push(servico); if (servico) { tokens.push(req.headers.token); sessoes.push(req.headers.cookie); } }
    const daVez = regra[servico] ?? (servico === LOGIN ? {} : regra['*']);
    const { espera = 0, http = 200, corpo, cai, desvio } = (Array.isArray(daVez) ? daVez.shift() : daVez) ?? {};
    if (desvio) return res.writeHead(307, { location: desvio }).end();
    if (cai) return req.socket.destroy();
    await new Promise((r) => setTimeout(r, espera));
    if (res.destroyed) return;
    res.writeHead(http, { 'Content-Type': 'application/json' });
    if (typeof corpo === 'string') return res.end(corpo);
    res.end(JSON.stringify(corpo ?? (servico === LOGIN ? { status: '1', responseBody: { jsessionid: { $: `S${++logins}` } } } : servico === RELAY ? gravou : { status: '1', responseBody: {} })));
});
erp.listen(0, '127.0.0.1');
await new Promise((r) => erp.once('listening', r));
const raiz = mkdtempSync(path.join(tmpdir(), 'gravacao-sem-resposta-'));

let n = 0;
async function comMcp(r, extra, usar) {
    regra = r; recebidas = [];
    const id = ++n;
    const client = new Client({ name: 'gravacao', version: '1' });
    await client.connect(new StdioClientTransport({ command: 'node', args: ['index.js'], stderr: 'pipe', env: {
        ...process.env, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'AGENT_ENV', SANKHYA_PROFILE: 'teste', SANKHYA_ALLOW_WRITE: 'true',
        SANKHYA_BASE_URL: `http://127.0.0.1:${erp.address().port}`, SANKHYA_MGE_USER: 'SERVICO', SANKHYA_MGE_PASS: 'ficticia', SANKHYA_DB_TYPE: 'oracle',
        SANKHYA_COOKIES_PATH: path.join(raiz, `${id}.json`), SANKHYA_LOG_PATH: path.join(raiz, `${id}.log`), SANKHYA_LOGIN_PARADA_DIR: path.join(raiz, `p${id}`),
        SANKHYA_RELAY_ACTION_ID: '99', SANKHYA_RELAY_MASTER_ENTITY: 'DMEXE', SANKHYA_HTTP_TIMEOUT_MS: '700', SANKHYA_WRITE_STRATEGY: '', ...extra } }));
    try {
        return await usar(client);
    } finally { await client.close(); }
}
const chamar = (name, args, r, extra = {}) => comMcp(r, extra, async (client) => {
    const res = await client.callTool({ name, arguments: args });
    return { ...res, texto: res.content.map((c) => c.text ?? '').join('\n') };
});
const CAMPO = { nomeTabela: 'AD_TESTE', nomeCampo: 'QTD', descricao: 'Quantidade', tipoCampo: 'I', pesquisavel: false, confirm: true };
const criarCampo = (r, extra) => chamar('mge_dd_criar_campo', CAMPO, r, extra);
const servico = (serviceName, r, body = {}) => chamar('mge_generic_raw_service', { serviceName, payload: JSON.stringify(body), contentType: 'json', confirm: true }, r);

const grupos = {
    // AC-01
    async 'uma-vez'() {
        const perdidas = [{ espera: 4000 }, { cai: true }, ...[408, 500, 502, 503, 504, 520, 524].flatMap((http) => [{ http, corpo: {} }, { http, corpo: '<html>erro</html>' }]),
            { http: 500, corpo: { status: '0', statusMessage: 'erro depois de gravar' } }, { http: 413, corpo: '<html>grande</html>' },
            { corpo: protocolo({ ok: false, error: 'NullPointerException', message: 'falhou depois de chamar o serviço' }) },
            { corpo: protocolo({ ok: false, error: 'IllegalArgumentException', message: 'erro dentro do serviço' }) },
            { corpo: '' }, { corpo: '<html>erro</html>' }, { corpo: {} }, { corpo: { status: '1', statusMessage: 'texto que não é do protocolo' } },
            // HTTP 200 com JSON que não é uma recusa conhecida do Sankhya
            ...[504, 0, null, '', 'error', false, {}].map((status) => ({ corpo: { status, statusMessage: 'FORBIDDEN' } })), { corpo: { status: 504 } }, { corpo: 'null' }, { corpo: '[]' }, { corpo: '"FORBIDDEN"' },
            { corpo: { status: '0', statusMessage: 'FORBIDDEN' } }, { corpo: recusa('FORBIDDEN', { serviceName: 'OutroSP.x' }) },
            { corpo: recusa('Erro interno: falha ao concluir a transação') }, { corpo: recusa(undefined) }, { corpo: recusa('FORBIDDEN', { status: '7' }) },
            { corpo: protocolo({}) }, { corpo: protocolo({ ok: 'x', saved: true }) }, { corpo: protocolo({ ok: true }) }];
        const vistos = [];
        for (const p of perdidas) { const r = await criarCampo({ [RELAY]: p }); vistos.push([p, recebidas, r.isError, AVISO.test(r.texto)]); }
        for (const [p, quais, erro, avisou] of vistos) assert.deepEqual([p, quais, erro, avisou], [p, [RELAY], true, p.http !== 413]); // 413: recusado na entrada
        // a reserva continua quando o caminho interno respondeu que não gravou
        for (const corpo of [protocolo({ ok: false, error: 'IllegalArgumentException', message: 'ENTITY nao permitida neste relay: Campo' }), recusa('FORBIDDEN'), recusa('Erro interno. Não autorizado.')]) {
            const r = await criarCampo({ [RELAY]: { corpo } });
            assert.deepEqual([corpo, recebidas], [corpo, [RELAY, SALVAR]]);
            assert.ok(!r.isError, r.texto);
        }
    },
    // AC-01: a repetição por sessão vencida exige a recusa do próprio Sankhya
    async sessao() {
        const NEGADO = 'Não autorizado.';
        const xml = (status, msg, nome) => `<?xml version="1.0"?><serviceResponse${nome ? ` serviceName="${nome}"` : ''} status="${status}"><statusMessage><![CDATA[${msg}]]></statusMessage></serviceResponse>`;
        const TRAVA = 'Bearer Token gerado pelo Autenticador';
        const upload = { corpo: '<script>if (true) { window.close(); }</script>' };
        const AJUDA = 'HelpTelasAdicionaisSP.salvaArquivo';
        const bruto = (contentType) => ['mge_generic_raw_service', { serviceName: 'CACSP.incluirNota', payload: contentType === 'xml' ? '<nota/>' : '{}', contentType, confirm: true }, 'CACSP.incluirNota'];
        const formas = { json: bruto('json'), xml: bruto('xml'), relay: ['mge_dd_criar_campo', CAMPO, RELAY],
            fixa: ['mge_tela_ajuda_salvar', { caminho: '/x', pdfBase64: Buffer.from('%PDF-1').toString('base64'), confirm: true }, AJUDA] };
        const paginas = [401, 403].flatMap((http) => [{ http, corpo: '<html>proibido</html>' }, { http, corpo: {} }, { http, corpo: { status: 3, statusMessage: NEGADO } }]).concat({ corpo: '<html>login</html>' });
        // [resposta, o agente é avisado]
        const semProva = {
            json: [...paginas.map((p) => [p, true]), ...[{ status: 3, statusMessage: 'desconhecida' }, { status: 3, statusMessage: NEGADO }, { status: '3', statusMessage: 'desconhecida' }, { status: '3' }, { status: '0', statusMessage: NEGADO }, { status: '7', statusMessage: NEGADO },
                { serviceName: 'OutroSP.x', status: '3', statusMessage: NEGADO }, { status: 504, statusMessage: TRAVA }, { status: '0', statusMessage: TRAVA }, { serviceName: 'CACSP.incluirNota', status: '0', statusMessage: `Erro na integração: ${TRAVA}` }].map((corpo) => [{ corpo }, false])],
            xml: [...paginas.map((p) => [p, true]), ...[xml(3, 'desconhecida'), xml(3, ''), xml(3, NEGADO, 'OutroSP.x'), xml(1, TRAVA), xml(0, TRAVA), `erro ${TRAVA}`].map((corpo) => [{ corpo }, false])],
            relay: [...paginas, { corpo: { status: 3, statusMessage: 'desconhecida' } }, { corpo: { status: 3, statusMessage: NEGADO } }, { corpo: { status: '3', statusMessage: 'desconhecida' } }, { corpo: { status: 504, statusMessage: TRAVA } }].map((p) => [p, true]),
            fixa: [...paginas.map((p) => [p, true]), ...[xml(3, 'desconhecida'), xml(3, NEGADO, 'OutroSP.x'), { status: '0', statusMessage: NEGADO }].map((corpo) => [{ corpo }, false])],
        };
        const comProva = {
            json: [{ corpo: { status: '3', statusMessage: NEGADO } }, { http: 401, corpo: { status: '3', statusMessage: NEGADO } }, { corpo: { serviceName: 'CACSP.incluirNota', status: '3', statusMessage: 'Sessão expirada' } }],
            xml: [{ corpo: xml(3, NEGADO) }, { corpo: xml(3, Buffer.from(NEGADO, 'latin1').toString('base64') + '\n', 'CACSP.incluirNota') }, { http: 403, corpo: xml(3, NEGADO) }],
            relay: [{ corpo: { status: '3', statusMessage: NEGADO } }],
            fixa: [{ corpo: xml(3, NEGADO) }, { http: 401, corpo: xml(3, NEGADO) }],
        };
        const trava = { SANKHYA_GATEWAY_CLIENT_ID: 'c', SANKHYA_GATEWAY_CLIENT_SECRET: 's', SANKHYA_GATEWAY_X_TOKEN: 'x', SANKHYA_GATEWAY_CONFIG: path.join(raiz, 'nao-existe'), SANKHYA_GATEWAY_AUTH_URL: `http://127.0.0.1:${erp.address().port}/authenticate` };
        for (const [forma, [name, args, alvo]] of Object.entries(formas)) await comMcp({}, trava, async (client) => {
            const enviar = async (p) => {
                recebidas = []; tokens = []; sessoes = [];
                regra = { [alvo]: [p], null: forma === 'fixa' ? upload : { corpo: { access_token: 't', expires_in: 300 } } };
                const r = await client.callTool({ name, arguments: args });
                return { tokens, sessoes, envios: recebidas.filter((s) => s), erro: r.isError === true, texto: r.content.map((c) => c.text ?? '').join('') };
            };
            let recusada = null; // sessão posta em dúvida pela resposta anterior
            for (const [p, avisa] of [...semProva[forma], [{}, false]]) {
                const r = await enviar(p);
                assert.notEqual(r.sessoes[0], recusada, `${forma}: a sessão não foi renovada antes de ${JSON.stringify(p)}`);
                const texto = typeof p.corpo === 'string' ? p.corpo : '';
                recusada = p.http || /<html|status="3"/.test(texto) || String(p.corpo?.status) === '3' ? r.sessoes[0] : null;
                assert.deepEqual([forma, p, r.envios, avisa ? AVISO.test(r.texto) && r.erro : AVISO.test(r.texto)], [forma, p, [alvo], avisa]);
            }
            if (forma === 'json' || forma === 'xml') {
                // o Sankhya pediu o token do Gateway: esta gravação não é reenviada, e a próxima já sai com ele
                assert.deepEqual((await enviar({})).tokens, ['t']);
                // consulta não duplica nada e continua repetindo na hora
                recebidas = []; regra = { 'DbExplorerSP.executeQuery': [{ corpo: forma === 'xml' ? xml(0, TRAVA) : { status: '0', statusMessage: TRAVA } }], null: { corpo: { access_token: 't', expires_in: 300 } } };
                await client.callTool({ name, arguments: { ...args, serviceName: 'DbExplorerSP.executeQuery' } });
                assert.deepEqual(recebidas.filter((s) => s), ['DbExplorerSP.executeQuery', 'DbExplorerSP.executeQuery']);
            }
            for (const p of comProva[forma]) {
                const r = await enviar(p);
                assert.deepEqual([forma, p, r.envios, r.erro, AVISO.test(r.texto)], [forma, p, [alvo, alvo], false, false]);
            }
        });
    },
    // AC-02
    async aviso() {
        for (const [s, r] of [['CACSP.incluirNota', { espera: 4000 }], ['CACSP.incluirNota', { cai: true }], [SALVAR, { http: 504, corpo: { x: 1 } }], [SALVAR, { http: 500, corpo: '<html>erro</html>' }], [SALVAR, { http: 503, corpo: {} }], ['ServicoNovoSP.fazAlgo', { espera: 4000 }]]) {
            const res = await servico(s, { [s]: r });
            assert.deepEqual([s, recebidas], [s, [s]]);
            assert.equal(res.isError, true);
            assert.match(res.texto, AVISO);
            assert.match(res.texto, /Não repita/);
            assert.ok(res.texto.includes(s), 'diz qual serviço ficou sem resposta');
            assert.equal(falhaDeLogin(res), false, 'não trava a sessão do agente');
        }
        // resposta clara do Sankhya continua igual: nada de "pode ter sido"
        for (const r of [{ corpo: { status: '0', statusMessage: 'Campo obrigatório' } }, { http: 400, corpo: { erro: 'pedido inválido' } }]) {
            assert.doesNotMatch((await servico('CACSP.incluirNota', { 'CACSP.incluirNota': r })).texto, AVISO);
        }
    },
    // AC-03
    async leitura() {
        for (const s of ['CRUDServiceProvider.loadRecords', 'DbExplorerSP.executeQuery', 'DynaDashboardBuilderSP.getLayout', 'crud.find', 'TelasAdicionais.verificaSeEhView', 'TelasAdicionais.exportarEntidade', 'HelpTelasAdicionaisSP.abreArquivo']) {
            const res = await servico(s, { [s]: { espera: 4000 } });
            assert.equal(res.isError, true, s);
            assert.doesNotMatch(res.texto, AVISO, s);
        }
        // todas as ferramentas de leitura, com o Sankhya sem responder a nada
        const exemplo = (p) => p.enum?.[0] ?? { number: 1, integer: 1, boolean: true, array: [p.items?.type === 'object' ? {} : 'X'], object: { X: '1' } }[p.type] ?? 'X';
        const textos = await comMcp({ '*': { espera: 4000 } }, {}, async (client) => {
            const { tools } = await client.listTools();
            return Promise.all(tools.filter((t) => READ_TOOLS.has(t.name)).map(async (t) => {
                const args = Object.fromEntries((t.inputSchema.required ?? []).map((c) => [c, exemplo(t.inputSchema.properties[c])]));
                if (t.name === 'mge_dbexplorer_query') args.sql = 'SELECT 1 FROM DUAL';
                return [t.name, JSON.stringify(await client.callTool({ name: t.name, arguments: args }, undefined, { timeout: 15000 }).catch((e) => e.message))];
            }));
        });
        assert.ok(textos.length > 40 && new Set(recebidas).size > 10, `${textos.length} ferramentas, ${new Set(recebidas).size} serviços`);
        assert.deepEqual(textos.filter(([, t]) => AVISO.test(t)), []);
        // o login demorou: nenhuma gravação saiu
        const lento = await servico('CACSP.incluirNota', { [LOGIN]: { espera: 4000 } });
        assert.deepEqual(recebidas, []);
        assert.equal(lento.isError, true);
        assert.doesNotMatch(lento.texto, AVISO);
        // a sessão venceu (o Sankhya recusou antes de gravar) e o login novo demorou ou caiu
        for (const novo of [{ espera: 4000 }, { cai: true }, { http: 504, corpo: {} }]) {
            const vencida = await servico('CACSP.incluirNota', { 'CACSP.incluirNota': [{ corpo: { status: '3', statusMessage: 'Não autorizado.' } }], [LOGIN]: [{}, novo] });
            assert.deepEqual(recebidas, ['CACSP.incluirNota']);
            assert.equal(vencida.isError, true);
            assert.doesNotMatch(vencida.texto, AVISO);
        }
        // desvio para outro servidor é recusado: a gravação não chegou a lugar nenhum
        const desviada = await servico('CACSP.incluirNota', { 'CACSP.incluirNota': { desvio: 'http://localhost:1/x' } });
        assert.match(desviada.texto, /outro servidor/);
        assert.doesNotMatch(desviada.texto, AVISO);
        // o Sankhya está fora do ar: também não saiu
        const fora = await chamar('mge_generic_raw_service', { serviceName: 'CACSP.incluirNota', payload: '{}', contentType: 'json', confirm: true }, {}, { SANKHYA_BASE_URL: 'http://127.0.0.1:1' });
        assert.equal(fora.isError, true);
        assert.doesNotMatch(fora.texto, AVISO);
    },
    // AC-04
    async gateway() {
        const { chamarFilho } = await import('../core/gravacao-sem-resposta.js');
        const { callOptionsFor } = await import('../core/tool-timeouts.js');
        const cai = (code, message) => ({ callTool: async () => { throw Object.assign(new Error(`MCP error ${code}: ${message}`), { code }); } });
        const pedido = (name, args = {}) => ({ name, arguments: args });
        for (const filho of [cai(-32001, 'Request timed out'), cai(-32000, 'Connection closed')]) {
            const r = await chamarFilho(filho, pedido('mge_cac_incluir_nota', { confirm: true }));
            assert.equal(r.isError, true);
            assert.match(r.content[0].text, AVISO);
            assert.equal(falhaDeLogin(r), false);
            // sem confirm é só a prévia, e leitura não grava: o erro segue como era
            await assert.rejects(chamarFilho(filho, pedido('mge_cac_incluir_nota')), /MCP error/);
            await assert.rejects(chamarFilho(filho, pedido('mge_dbexplorer_query', { confirm: true })), /MCP error/);
        }
        await assert.rejects(chamarFilho(cai(-32602, 'argumento inválido'), pedido('mge_cac_incluir_nota', { confirm: true })), /argumento inválido/);
        let opcoes;
        assert.equal(await chamarFilho({ callTool: async (...a) => { opcoes = a[2]; return 'ok'; } }, pedido('x'), { timeout: 7 }), 'ok');
        assert.deepEqual(opcoes, { timeout: 7 });
        // a gravação faz vários envios de até 20 s: o prazo geral não pode cortar antes da resposta clara
        assert.equal(callOptionsFor('mge_dd_criar_evento').timeout, 300000);
        assert.equal(callOptionsFor('mge_dd_listar_campos'), undefined);
        assert.equal(callOptionsFor('mge_dbexplorer_query').timeout, 90000);
        // nenhum caminho do gateway chama a ferramenta sem passar por aqui
        const texto = readFileSync(new URL('../http-server.js', import.meta.url), 'utf8');
        assert.equal([...texto.matchAll(/chamarFilho\(/g)].length, 3);
    },
};

const pedidos = process.argv.slice(2);
let falhas = 0;
for (const g of pedidos.length ? pedidos : Object.keys(grupos)) {
    assert.ok(grupos[g], `grupo desconhecido: ${g}`);
    try { await grupos[g](); console.log(`gravacao-sem-resposta ${g}: OK`); }
    catch (e) { falhas++; console.error(`gravacao-sem-resposta ${g}: FALHOU ${e.message}`); }
}
erp.closeAllConnections(); erp.close();
rmSync(raiz, { recursive: true, force: true });
process.exit(falhas ? 1 : 0);
