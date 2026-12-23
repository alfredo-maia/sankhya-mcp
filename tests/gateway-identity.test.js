// Modo API Gateway (#142): quem age é o usuário de integração. Gateway HTTP real, com portal e
// API da Sankhya simulados: seleção mostra o usuário, a trava usa as telas dele, a auditoria leva
// o CODUSU e o WhatsApp é recusado.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startFakePortal } from './fake-portal.js';
import { criarIdentidadeGateway, sqlUsuarioIntegracao, textoIntegracao } from '../core/gateway-identity.js';

// ── unidade ──
const resposta = (rows) => ({ content: [{ type: 'text', text: JSON.stringify({ status: '1', responseBody: { fieldsMetadata: [{ name: 'CODUSU' }, { name: 'NOMEUSU' }], rows } }) }] });
{
    assert.match(sqlUsuarioIntegracao('sqlserver'), /= sankhya\.STP_GET_CODUSULOGADO\(\)/);
    assert.match(sqlUsuarioIntegracao(''), /SELECT STP_GET_CODUSULOGADO FROM DUAL/);
    let t = 0, n = 0, rows = [[20, 'INTEGRA ']];
    const id = criarIdentidadeGateway({ agora: () => t });
    const up = { callTool: async () => { n++; return resposta(rows); } };
    const gw = () => ({ profile: { apiType: 'gateway', databaseType: '', user: '' } });
    // legado nunca consulta
    assert.equal(await id({ profile: { apiType: 'legacy', user: 'mcp' } }, up), null); assert.equal(n, 0);
    // chamadas juntas: uma consulta só
    const a = gw();
    assert.deepEqual(await Promise.all([id(a, up), id(gw(), up)]), [{ codUsu: 20, nome: 'INTEGRA' }, { codUsu: 20, nome: 'INTEGRA' }]);
    assert.equal(n, 1); assert.match(a.profile.user, /INTEGRA \(CODUSU 20/);
    t = 11 * 60 * 1000; rows = [[21, 'OUTRO']]; assert.equal((await id(a, up)).codUsu, 21);
    // CODUSU 0 é o SUP; vazio ou erro nunca pode virar 0
    for (const [r, esperado] of [[[[0, 'SUP']], 0], [[[null, 'X']], undefined], [[['', 'X']], undefined], [[], undefined]]) {
        assert.equal((await id(gw(), { callTool: async () => resposta(r) }))?.codUsu, esperado);
    }
    // outro processo (credencial trocada) não reaproveita; falha é tentada de novo depois
    let quebra = true, m = 0;
    const up2 = { callTool: async () => { m++; if (quebra) throw new Error('fora do ar'); return resposta([[7, 'B']]); } };
    const b = gw();
    assert.equal(await id(b, up2), null); assert.match(b.profile.user, /não identificado/);
    quebra = false; await id(b, up2); assert.equal(m, 1);
    t += 21000; assert.equal((await id(b, up2)).codUsu, 7);
    assert.match(textoIntegracao('RECUSADO: o usuário do Sankhya desta pessoa não tem acesso à tela X.', { codUsu: 20, nome: 'INTEGRA' }), /o usuário INTEGRA \(CODUSU 20.*não tem acesso à tela X/);
    assert.equal(textoIntegracao(null, null), null);
}

// ── ponta a ponta ──
const ACESSO_TOTAL = 'F'.repeat(16); // todos os bits de permissão
let codUsu = 20; const sqls = [];
const telaLiberada = 'br.com.sankhya.core.cfg.modulo.java';
const erp = http.createServer((req, res) => {
    let corpo = ''; req.on('data', (c) => { corpo += c; });
    req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        if (req.url === '/authenticate') return res.end(JSON.stringify({ access_token: 'jwt', expires_in: 300 }));
        assert.equal(req.headers.authorization, 'Bearer jwt');
        const sql = JSON.parse(corpo).requestBody.sql; sqls.push(sql);
        const envia = (cols, rows) => res.end(JSON.stringify({ status: '1', responseBody: { fieldsMetadata: cols.map((name) => ({ name })), rows } }));
        if (/STP_GET_CODUSULOGADO/.test(sql)) return codUsu === null ? res.end(JSON.stringify({ status: '0', statusMessage: 'ORA-06550' })) : envia(['CODUSU', 'NOMEUSU'], [[codUsu, 'INTEGRA']]);
        if (/FROM TSIUSU/.test(sql)) return envia(['CODUSU', 'CODGRUPO', 'DTLIMACESSO'], [[20, 5, null]]);
        if (/FROM TDDPER/.test(sql)) return envia(['IDACESSO', 'CODUSU', 'CODGRUPO', 'ACESSO'], sql.includes(telaLiberada) && /CODUSU = 20 /.test(sql) ? [[telaLiberada, 20, 0, ACESSO_TOTAL]] : []);
        if (/FROM TSIMOD/.test(sql)) return envia(['CODMODULO'], [[36]]);
        return envia(['X'], []);
    });
});
erp.listen(0, '127.0.0.1'); await once(erp, 'listening');
const api = `http://127.0.0.1:${erp.address().port}`;
const secrets = { gwClientId: 'cid', gwClientSecret: 'csec', gwToken: 'xtok' };
const gw = (name, extra = {}) => ({ name, environment: 'producao', baseUrl: 'https://api.sankhya.com.br', apiType: 'gateway', databaseType: 'oracle', secrets, ...extra });
const NORMAL = 'smcp_normal-identidade-test-only', WHATS = 'smcp_whats-identidade-test-only', DOIS = 'smcp_dois-identidade-test-only';
// SV: a pessoa tem vínculo antigo com outro CODUSU (99), que não pode valer no modo gateway
const portal = await startFakePortal({
    clients: { sv: gw('SV', { erpPermissions: true, erpCodUsu: 99 }), falha: gw('Falha', { erpPermissions: true, secrets: { ...secrets, gwToken: 'outro' } }) },
    tokens: { [NORMAL]: { sv: 'read' }, [WHATS]: { sv: 'read' }, [DOIS]: { sv: 'read', falha: 'read' } },
    allowedTools: { [WHATS]: ['mge_crud_load_records', 'mge_guia'] },
});
const dir = mkdtempSync(path.join(tmpdir(), 'gateway-identidade-'));
const livre = http.createServer().listen(0, '127.0.0.1'); await once(livre, 'listening');
const porta = livre.address().port; await new Promise((r) => livre.close(r));
const gateway = spawn(process.execPath, ['http-server.js'], { stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, ...portal.env, HOME: dir, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_HTTP_HOST: '127.0.0.1', SANKHYA_HTTP_PORT: String(porta),
        SANKHYA_GATEWAY_API_URL: `${api}/gateway/v1`, SANKHYA_GATEWAY_AUTH_URL: `${api}/authenticate`, SANKHYA_GATEWAY_CONFIG: path.join(dir, 'nao-existe.json') } });
let stderr = ''; gateway.stderr.on('data', (c) => { stderr += c; });
const abertos = [];
async function conectar(token, profile) {
    const c = new Client({ name: 'identidade-test', version: '1' }); abertos.push(c);
    const url = new URL(`http://127.0.0.1:${porta}/mcp`); if (profile) url.searchParams.set('profile', profile);
    await c.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    return c;
}
const chamar = async (c, name, args = {}) => { const r = await c.callTool({ name, arguments: args }); return { erro: !!r.isError, texto: r.content.map((x) => x.text || '').join('\n') }; };
try {
    for (let i = 0; i < 100 && !stderr.includes('gateway rodando'); i++) await new Promise((r) => setTimeout(r, 100));
    assert.match(stderr, /gateway rodando/);

    // seleção mostra o usuário de integração; a trava usa as telas do CODUSU 20, não o vínculo 99
    const m = await conectar(DOIS);
    let r = await chamar(m, 'sankhya_selecionar_cliente', { cliente: 'sv' });
    assert.match(r.texto, /usuário INTEGRA \(CODUSU 20, integração do API Gateway\)/);
    r = await chamar(m, 'mge_modulo_listar'); assert.ok(!r.erro, r.texto);
    r = await chamar(m, 'mge_aag_listar');
    assert.ok(r.erro); assert.match(r.texto, /o usuário INTEGRA \(CODUSU 20.*não tem acesso à tela Ações Agendadas/);
    assert.ok(!sqls.some((s) => /CODUSU = 99/.test(s)), 'o vínculo da pessoa não vale neste modo');
    assert.equal(sqls.filter((s) => /STP_GET/.test(s)).length, 1, 'identidade consultada uma vez');
    r = await chamar(m, 'mge_session_status'); assert.ok(!r.erro, r.texto);
    assert.deepEqual(JSON.parse(r.texto).user, { codUsu: 20, nome: 'INTEGRA', tipo: 'usuário de integração' });

    // auditoria: CODUSU de integração em cada chamada, inclusive na recusa
    await new Promise((s) => setTimeout(s, 300));
    const reg = portal.calls.filter((c) => c.path === '/internal/tool-call').map((c) => c.dto);
    assert.deepEqual(['mge_modulo_listar', 'mge_aag_listar'].map((t) => { const x = reg.find((d) => d.tool === t); return [x.outcome, x.integracaoCodUsu, x.clientId]; }), [['ok', 20, 'sv'], ['recusa', 20, 'sv']]);

    // cliente fixo (?profile) segue a mesma regra
    const s = await conectar(NORMAL, 'sv');
    assert.ok(!(await chamar(s, 'mge_modulo_listar')).erro);
    assert.match((await chamar(s, 'mge_aag_listar')).texto, /CODUSU 20/);

    // WhatsApp: valeria o acesso da pessoa, que este modo não conhece
    const w = await conectar(WHATS, 'sv');
    r = await chamar(w, 'mge_crud_load_records', { rootEntity: 'Parceiro', fields: ['CODPARC'] });
    assert.ok(r.erro); assert.match(r.texto, /só o API Gateway/);
    assert.ok(!(await chamar(w, 'mge_guia')).erro, 'ferramenta sem dados continua');

    // ERP não diz quem é: a seleção avisa e a leitura é negada
    codUsu = null;
    r = await chamar(m, 'sankhya_selecionar_cliente', { cliente: 'falha' });
    assert.ok(!r.erro); assert.match(r.texto, /não identificado/);
    r = await chamar(m, 'mge_modulo_listar'); assert.ok(r.erro); assert.match(r.texto, /não foi possível descobrir agora qual é o usuário de integração/);
    assert.ok(!(await chamar(m, 'mge_guia')).erro);
    console.log('gateway-identity: ok');
} catch (e) { console.error(stderr.slice(-3000)); throw e; } finally {
    for (const c of abertos) await c.close().catch(() => {});
    gateway.kill(); erp.close(); erp.closeAllConnections?.(); await portal.close?.();
    rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
