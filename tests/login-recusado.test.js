// Login recusado pelo Sankhya: a senha não é mandada de novo até a pausa acabar.
// Processos reais do MCP (index.js) contra um Sankhya falso que conta cada senha recebida.
// Uso: node tests/login-recusado.test.js [para|compartilha|libera|passageira|motivo]
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { checkPerm } from '../core/perm-guard.js';
import { criarFontePermissoes } from '../core/sankhya-perm-source.js';
import { aplicarCentral } from '../core/central-aplicar.js';
import { falhaDeLogin } from '../core/login-block.js';

const SENHA = 'senha-ficticia-123';
const RECUSAS = {
    senha: 'CORE_E05421 Usuário/Senha inválido.',
    bloqueado: 'Usuário está bloqueado desde 21/12/2026. Favor solicitar o desbloqueio ao administrador do sistema.',
    desconhecida: 'Mensagem que o MCP nunca viu.',
    repeteSenha: `Senha ${SENHA} inválida.`,
    licenca: 'Quantidade de licenças simultâneas excedida.',
};
let modo = 'senha';
let logins = [];
const erp = createServer(async (req, res) => {
    let corpo = '';
    for await (const c of req) corpo += c;
    const json = (o, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (!/MobileLoginSP\.login\b/.test(req.url)) return json({ status: '1', responseBody: { fieldsMetadata: [{ name: 'X' }], rows: [[1]] } });
    logins.push(JSON.parse(corpo).requestBody.INTERNO.$);
    if (modo === 'ok') return json({ status: '1', responseBody: { jsessionid: { $: 'S1' } } });
    if (modo === 'http500') return json({ erro: 'fora do ar' }, 500);
    if (modo === 'http500eco') return json({ erro: `falha interna ao validar ${SENHA}`, statusMessage: `Senha ${SENHA}` }, 500);
    if (modo === 'http503eco') { res.writeHead(503, { 'Content-Type': 'text/html' }); return res.end(`<html>INTERNO=${SENHA}</html>`); }
    if (modo === 'queda') return req.socket.destroy();
    if (modo === 'http401') return json({ erro: 'nao autorizado' }, 401);
    if (modo === 'http403') return json({ erro: 'proibido' }, 403);
    if (modo === 'html') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>em manutencao</html>'); }
    return json({ status: '0', statusMessage: RECUSAS[modo] });
});
erp.listen(0, '127.0.0.1');
await new Promise((r) => erp.once('listening', r));
const URL_ERP = `http://127.0.0.1:${erp.address().port}`;
const raiz = mkdtempSync(path.join(tmpdir(), 'login-recusado-'));

let n = 0;
async function cenario(m, fn) {
    modo = m; logins = [];
    const dir = path.join(raiz, `c${++n}`);
    mkdirSync(dir);
    const abertos = [];
    const abrir = async (extra = {}) => {
        const proprio = path.join(dir, `p${abertos.length}`);
        mkdirSync(proprio);
        const client = new Client({ name: 'login-recusado', version: '1' });
        await client.connect(new StdioClientTransport({ command: 'node', args: ['index.js'], stderr: 'pipe', env: {
            ...process.env, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'AGENT_ENV', SANKHYA_PROFILE: 'teste',
            SANKHYA_BASE_URL: URL_ERP, SANKHYA_MGE_USER: 'SERVICO', SANKHYA_MGE_PASS: SENHA, SANKHYA_DB_TYPE: 'oracle',
            SANKHYA_COOKIES_PATH: path.join(proprio, 'cookies.json'), SANKHYA_LOG_PATH: path.join(proprio, 'audit.log'),
            SANKHYA_LOGIN_PARADA_DIR: dir, ...extra } }));
        abertos.push(client);
        const chamar = async (name, args = {}) => {
            const r = await client.callTool({ name, arguments: args });
            return { ...r, texto: (r.content ?? []).map((c) => c.text ?? '').join('\n') };
        };
        return { chamar, sql: () => chamar('mge_dbexplorer_query', { sql: 'SELECT 1 FROM DUAL' }), log: () => readFileSync(path.join(proprio, 'audit.log'), 'utf8') };
    };
    const arquivos = () => readdirSync(dir).filter((f) => f.startsWith('login-'));
    const estado = () => { const f = path.join(dir, arquivos()[0]); return { f, ...JSON.parse(readFileSync(f, 'utf8')) }; };
    const vencer = () => { const { f, ...e } = estado(); writeFileSync(f, JSON.stringify({ ...e, ate: Date.now() - 1 })); };
    try { await fn({ dir, abrir, arquivos, estado, vencer }); } finally { await Promise.all(abertos.map((c) => c.close())); }
}
const minutos = (e) => Math.round((e.ate - Date.now()) / 60000);

const grupos = {
    async para() {
        for (const m of ['senha', 'bloqueado', 'desconhecida', 'http401', 'http403']) await cenario(m, async ({ abrir }) => {
            const p = await abrir();
            for (let i = 0; i < 4; i++) assert.equal((await p.sql()).isError, true);
            assert.equal((await p.chamar('mge_session_status')).isError, true);
            assert.equal((await p.chamar('mge_mobile_login')).isError, true, 'login manual com a mesma senha também para');
            assert.equal(logins.length, 1, `${m}: uma senha enviada em seis chamadas`);
        });
        // o caminho principal (relay) falha no login e a reserva não pode mandar a senha outra vez
        await cenario('senha', async ({ abrir }) => {
            const p = await abrir({ SANKHYA_RELAY_ACTION_ID: '99' });
            await p.sql();
            assert.equal(logins.length, 1, 'uma consulta = uma senha');
        });
        await cenario('senha', async ({ abrir }) => {
            const p = await abrir();
            await Promise.all([p.sql(), p.sql(), p.sql()]);
            assert.equal(logins.length, 1, 'chamadas ao mesmo tempo');
        });
        // login manual com a senha informada, junto com consultas
        await cenario('senha', async ({ abrir }) => {
            const p = await abrir();
            const manual = () => p.chamar('mge_mobile_login', { nomusu: 'SERVICO', interno: SENHA });
            const rs = await Promise.all([manual(), manual(), manual(), p.sql()]);
            assert.ok(rs.every((r) => r.isError));
            assert.equal(logins.length, 1, 'login manual ao mesmo tempo');
        });
    },
    async compartilha() {
        await cenario('senha', async ({ abrir, arquivos, estado }) => {
            const leitura = await abrir(); const escrita = await abrir();
            await leitura.sql(); await escrita.sql();
            assert.equal(logins.length, 1, 'outro acesso da mesma conta respeita a pausa');
            const { f, ...e } = estado();
            assert.equal(arquivos().length, 1);
            assert.equal(statSync(f).mode & 0o777, 0o600);
            assert.doesNotMatch(f + JSON.stringify(e), new RegExp(SENHA));
        });
        // invalidação nó a nó: a mesma conta entra em cada nó do cluster
        await cenario('senha', async ({ dir }) => {
            const env = { ...process.env, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'AGENT_ENV', SANKHYA_BASE_URL: URL_ERP,
                SANKHYA_MGE_USER: 'SERVICO', SANKHYA_MGE_PASS: SENHA, SANKHYA_COOKIES_PATH: path.join(dir, 'c.json'), SANKHYA_LOG_PATH: path.join(dir, 'a.log'), SANKHYA_LOGIN_PARADA_DIR: dir };
            const { stdout } = await promisify(execFile)('node', ['--input-type=module', '-e', `import { invalidateCluster } from './core/cluster-invalidate.js';
                const r = await invalidateCluster({ actionId: 1, masterEntity: 'Produto', nodeUrls: ['${URL_ERP}', '${URL_ERP}', '${URL_ERP}'] },
                    { codModulo: 1, codJar: 1, sha256Esperado: 'a'.repeat(64), classesEsperadas: ['br.com.X'] });
                console.log(JSON.stringify(r)); process.exit(0);`], { env });
            assert.equal((stdout.match(/Falha no login Sankhya/g) ?? []).length, 3, stdout);
            assert.equal(logins.length, 1, 'uma senha para três nós');
        });
    },
    async libera() {
        await cenario('senha', async ({ abrir, estado, vencer, arquivos }) => {
            const p = await abrir();
            for (const espera of [30, 60, 120, 120]) {
                await p.sql();
                assert.equal(minutos(estado()), espera);
                await p.sql();
                vencer();
            }
            assert.equal(logins.length, 4, 'uma tentativa por pausa');
            modo = 'ok';
            assert.ok(!(await p.sql()).isError, 'depois da pausa volta sozinho');
            assert.equal(arquivos().length, 0, 'login aceito zera a contagem');
        });
        await cenario('senha', async ({ abrir }) => {
            await (await abrir()).sql();
            modo = 'ok';
            const nova = await abrir({ SANKHYA_MGE_PASS: 'outra-senha' });
            assert.ok(!(await nova.sql()).isError, 'senha corrigida no portal vale na hora');
            assert.deepEqual(logins, [SENHA, 'outra-senha']);
            for (const troca of [{ SANKHYA_MGE_USER: 'OUTRO' }, { SANKHYA_BASE_URL: URL_ERP.replace('127.0.0.1', 'localhost') }]) {
                assert.ok(!(await (await abrir(troca)).sql()).isError, 'usuário ou endereço corrigido vale na hora');
            }
        });
        // disco cheio ao renovar a pausa: vale a pausa da memória, não a do arquivo vencido
        await cenario('senha', async ({ dir, abrir, vencer }) => {
            await (await abrir()).sql();
            vencer();
            const env = { ...process.env, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'AGENT_ENV', SANKHYA_BASE_URL: URL_ERP,
                SANKHYA_MGE_USER: 'SERVICO', SANKHYA_MGE_PASS: SENHA, SANKHYA_COOKIES_PATH: path.join(dir, 'c.json'), SANKHYA_LOG_PATH: path.join(dir, 'a.log'), SANKHYA_LOGIN_PARADA_DIR: dir };
            await promisify(execFile)('node', ['--input-type=module', '-e', `import fs from 'node:fs';
                const { entrarNoSankhya } = await import('./core/login-sankhya.js');
                const grava = fs.writeFileSync;
                fs.writeFileSync = (f, ...a) => { if (String(f).includes('login-')) throw new Error('ENOSPC'); return grava(f, ...a); };
                for (let i = 0; i < 3; i++) await entrarNoSankhya({ baseUrl: '${URL_ERP}', usuario: 'SERVICO', senha: '${SENHA}' }).then(() => process.exit(9), () => {});
                process.exit(0);`], { env });
            assert.equal(logins.length, 2, 'uma tentativa depois do vencimento, e nenhuma a mais');
        });
    },
    async passageira() {
        for (const m of ['licenca', 'http500', 'html']) await cenario(m, async ({ abrir, arquivos }) => {
            const p = await abrir();
            assert.equal((await p.sql()).isError, true);
            assert.equal(arquivos().length, 0, `${m}: não é recusa da senha`);
            modo = 'ok';
            assert.ok(!(await p.sql()).isError, `${m}: volta assim que o Sankhya responde`);
        });
    },
    async motivo() {
        await cenario('bloqueado', async ({ abrir }) => {
            const p = await abrir();
            for (const r of [await p.sql(), await p.sql()]) {
                assert.match(r.texto, /Falha no login Sankhya/);
                assert.match(r.texto, /bloqueado desde 21\/12\/2026/);
                assert.match(r.texto, /pausad\S* até \d{2}:\d{2}/);
                assert.match(r.texto, /[Nn]ão repita/);
                assert.ok(falhaDeLogin(r), 'continua reconhecida como falha de login');
            }
            assert.doesNotMatch(p.log(), new RegExp(SENHA));
            // trava de acesso: conta a causa, e não "tente de novo em instantes"
            const callQuery = (sql) => p.chamar('mge_dbexplorer_query', { sql });
            for (const canal of ['mcp', 'whatsapp']) {
                const t = await checkPerm('mge_crud_find', { entityName: 'Parceiro' }, { codUsu: 51, canal, fonte: criarFontePermissoes(callQuery) });
                assert.match(t, /^RECUSADO: .*recusou o login/);
                assert.match(t, /até \d{2}:\d{2}/);
                assert.doesNotMatch(t, /em instantes|SERVICO/);
            }
            const c = await aplicarCentral({ name: 'mge_crud_find', args: { entityName: 'Parceiro' }, codUsu: 51,
                certificacao: { regras: () => criarFontePermissoes(callQuery).usuario(51) }, cadeia: {}, sel: async () => [], tabelaDaEntidade: async () => null });
            assert.match(c.recusa, /^RECUSADO: .*recusou o login/);
            assert.equal(logins.length, 1);
        });
        await cenario('repeteSenha', async ({ abrir, estado }) => {
            const p = await abrir();
            const r = await p.sql();
            assert.match(r.texto, /Senha \*\*\* inválida/);
            assert.doesNotMatch(r.texto + p.log() + JSON.stringify(estado()), new RegExp(SENHA));
        });
        // erro do servidor e queda de rede: a resposta crua não chega ao agente nem ao log, e a sessão não trava
        for (const [m, esperado] of [['http500eco', /HTTP 500/], ['http503eco', /HTTP 503/], ['queda', /socket hang up|ECONNRESET/]]) {
            await cenario(m, async ({ abrir, arquivos }) => {
                const p = await abrir();
                const manual = await p.chamar('mge_mobile_login', { nomusu: 'SERVICO', interno: SENHA });
                for (const r of [await p.sql(), await p.chamar('mge_session_status'), await p.chamar('mge_mobile_login'), manual]) {
                    assert.equal(r.isError, true);
                    assert.match(r.texto, esperado);
                    assert.doesNotMatch(r.texto, new RegExp(SENHA), `${m}: senha na mensagem`);
                    assert.equal(falhaDeLogin(r), false, `${m}: falha passageira não trava a sessão do agente`);
                }
                assert.doesNotMatch(p.log(), new RegExp(SENHA), `${m}: senha no log`);
                assert.equal(arquivos().length, 0);
            });
        }
        // login que falhou sem ser pela senha: dá para tentar de novo, e ninguém é mandado conferir a senha
        await cenario('licenca', async ({ abrir }) => {
            const p = await abrir();
            const fonte = criarFontePermissoes((sql) => p.chamar('mge_dbexplorer_query', { sql }));
            const t = await checkPerm('mge_crud_find', { entityName: 'Parceiro' }, { codUsu: 51, canal: 'mcp', fonte });
            assert.match(t, /tentar de novo em instantes/);
            assert.doesNotMatch(t, /recusou o login|senha/);
        });
        // qualquer outra falha segue como antes
        const lento = async () => ({ isError: true, content: [{ type: 'text', text: 'timeout of 20000ms exceeded' }] });
        assert.match(await checkPerm('mge_crud_find', { entityName: 'Parceiro' }, { codUsu: 51, canal: 'mcp', fonte: criarFontePermissoes(lento) }), /tentar de novo em instantes/);
    },
};

const pedidos = process.argv.slice(2);
let falhas = 0;
for (const g of pedidos.length ? pedidos : Object.keys(grupos)) {
    assert.ok(grupos[g], `grupo desconhecido: ${g}`);
    try { await grupos[g](); console.log(`login-recusado ${g}: OK`); }
    catch (e) { falhas++; console.error(`login-recusado ${g}: FALHOU ${e.message}`); }
}
erp.closeAllConnections(); erp.close();
rmSync(raiz, { recursive: true, force: true });
process.exit(falhas ? 1 : 0);
