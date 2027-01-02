// Isolamento entre empresas, ponta a ponta e SEM portal falso:
//   portal-api real (build em portal/api/dist, store JSON temporário, login com 2FA real)
//   + gateway real (http-server.js) + dois ERPs simulados que carimbam cada resposta
//   com a empresa e o usuário do ERP que a gerou.
// Um operador da Zapi tenta, por todos os caminhos conhecidos, ler dados da Social.
// Controle positivo: o operador da Social lê a Social (o teste não passa "no vazio").
//
// Uso: (cd portal/api && npm run build) && node tests/e2e/tenant-isolation.e2e.js
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const portalMain = path.join(root, 'portal/api/dist/main.js');
if (!existsSync(portalMain)) {
    console.error('Faça o build do portal antes: (cd portal/api && npm run build)');
    process.exit(1);
}
const results = [];
const check = (name, fn) => results.push([name, fn]);

// ─── utilitários ───
async function freePort() {
    const s = createServer(); s.listen(0, '127.0.0.1'); await once(s, 'listening');
    const p = s.address().port; await new Promise((r) => s.close(r)); return p;
}
function b32d(s) { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let b = 0, v = 0; const o = []; for (const c of s) { v = (v << 5) | A.indexOf(c); b += 5; if (b >= 8) { o.push((v >>> (b - 8)) & 255); b -= 8; } } return Buffer.from(o); }
function totp(secret, step = Math.floor(Date.now() / 30000)) {
    const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(step));
    const h = createHmac('sha1', b32d(secret)).update(c).digest(); const f = h[19] & 15;
    return String((((h[f] & 127) << 24) | (h[f + 1] << 16) | (h[f + 2] << 8) | h[f + 3]) % 1e6).padStart(6, '0');
}
const waitFor = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { try { if (await fn()) return; } catch { /* ainda subindo */ } if (Date.now() > end) throw new Error('tempo esgotado'); await new Promise((r) => setTimeout(r, 200)); } };

// ERP simulado: login devolve sessão com o usuário; consulta devolve o carimbo da empresa.
async function fakeErp(tag) {
    const sessions = new Map();
    const server = http.createServer((req, res) => {
        let body = ''; req.on('data', (c) => { body += c; });
        req.on('end', () => {
            const svc = new URL(req.url, 'http://x').searchParams.get('serviceName') || '';
            const send = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
            if (svc === 'MobileLoginSP.login') {
                const user = JSON.parse(body || '{}')?.requestBody?.NOMUSU?.$ || '?';
                const sid = `${tag}-${randomBytes(4).toString('hex')}`; sessions.set(sid, user);
                return send({ status: '1', responseBody: { jsessionid: { $: sid } } });
            }
            const sid = /JSESSIONID=([^;]+)/.exec(req.headers.cookie || '')?.[1];
            const user = sessions.get(sid);
            if (!user) return send({ status: '0', statusMessage: 'Não autorizado.' });
            if (svc === 'crud.find') {
                res.writeHead(200, { 'content-type': 'text/xml' });
                return res.end(`<serviceResponse status="1"><responseBody><entities total="1"><entity><NOMEPARC>CLIENTE ${tag}</NOMEPARC><CGC_CPF>52998224725</CGC_CPF><EMAIL>joao.silva@exemplo.com.br</EMAIL><TELEFONE>(62) 99123-0496</TELEFONE><Cidade_NOMECID>GOIANIA</Cidade_NOMECID><Contato_CELULAR><![CDATA[62991230496]]></Contato_CELULAR><OBSERVACOES>cpf 529.982.247-25 e cnpj 11.222.333/0001-81</OBSERVACOES></entity></entities></responseBody></serviceResponse>`);
            }
            if (svc === 'CRUDServiceProvider.loadRecords') {
                res.writeHead(200, { 'content-type': 'text/xml' });
                return res.end(`<serviceResponse status="1"><responseBody><entities total="1"><metadata><fields><field name="CODPARC"/><field name="CGC_CPF"/><field name="NOMEPARC"/><field name="Endereco_NOMEEND"/></fields></metadata><entity><f0>77</f0><f1>11222333000181</f1><f2>LOJA ${tag}</f2><f3>RUA DAS FLORES</f3></entity></entities></responseBody></serviceResponse>`);
            }
            const sql = (() => { try { return String(JSON.parse(body)?.requestBody?.sql ?? ''); } catch { return ''; } })();
            const rows = (names, data) => send({ status: '1', responseBody: { fieldsMetadata: names.map((name) => ({ name })), rows: data } });
            // ── permissões do Sankhya (trava do canal WhatsApp): VENDEDOR (CODUSU 51, grupo 10) só
            //    tem Consultar no Cadastro de Parceiros; Financeiro e Cidade existem, sem acesso. ──
            if (/FROM TSIUSU WHERE UPPER\(NOMEUSU\) = 'VENDEDOR'/.test(sql)) return rows(['CODUSU', 'NOMEUSU', 'DTLIMACESSO'], [[51, 'VENDEDOR', null]]);
            if (/FROM TSIUSU WHERE CODUSU = 51\b/.test(sql)) return rows(['CODUSU', 'CODGRUPO', 'DTLIMACESSO'], [[51, 10, null]]);
            // GERENTE (52): o usuário do Sankhya da pessoa com o perfil gerente no portal, no mesmo grupo
            if (/FROM TSIUSU WHERE UPPER\(NOMEUSU\) = 'GERENTE'/.test(sql)) return rows(['CODUSU', 'NOMEUSU', 'DTLIMACESSO'], [[52, 'GERENTE', null]]);
            if (/FROM TSIUSU WHERE CODUSU = 52\b/.test(sql)) return rows(['CODUSU', 'CODGRUPO', 'DTLIMACESSO'], [[52, 10, null]]);
            if (/FROM TSIGPU/.test(sql)) return rows(['CODGRUPO', 'DATAINICIO', 'DATAFIM'], []);
            if (/FROM TDDPER/.test(sql)) return rows(['IDACESSO', 'CODUSU', 'CODGRUPO', 'ACESSO'], /CODGRUPO IN \(10\b/.test(sql) ? [['br.com.sankhya.core.cad.parceiros', 0, 10, '200'], ['br.com.sankhya.DbExplorer', 0, 10, '200']] : []);
            if (/FROM TRDPCO|FROM TRDCON/.test(sql)) return rows(['RESOURCEID', 'ENTITYNAME'], []);
            if (/USER_CONSTRAINTS/.test(sql)) return rows(['COLUMN_NAME'], [['CODPARC']]);
            if (/FROM TDDCAM/.test(sql)) return rows(['TIPCAMPO'], [['I']]);
            const ENT = { Parceiro: 'TGFPAR', Usuario: 'TSIUSU', Financeiro: 'TGFFIN', Cidade: 'TSICID' };
            const inst = /FROM TDDINS WHERE NOMETAB = '([A-Z0-9_]+)'/.exec(sql)?.[1];
            if (inst) return rows(['NOMEINSTANCIA', 'NOMETAB', 'RESOURCEID'], Object.entries(ENT).filter(([, t]) => t === inst).map(([e, t]) => [e, t, t === 'TGFPAR' ? 'br.com.sankhya.core.cad.parceiros' : null]));
            const ent = /NOMEINSTANCIA = '([^']*)'/.exec(sql || body)?.[1];
            if (/TDDINS/.test(sql || body)) return rows(['NOMETAB'], ENT[ent] ? [[ENT[ent]]] : []);
            return send({ status: '1', responseBody: { fieldsMetadata: [{ name: 'ORIGEM' }], rows: [[`EMPRESA=${tag} USUARIO_ERP=${user}`]] } });
        });
    });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    return { url: `http://127.0.0.1:${server.address().port}/mge`, close: () => new Promise((r) => server.close(r)) };
}

// ─── sobe tudo ───
const dataDir = mkdtempSync(path.join(tmpdir(), 'e2e-isolamento-'));
const INTERNAL_KEY = randomBytes(24).toString('hex');
const ADMIN_PASS = 'admin-e2e-' + randomBytes(6).toString('hex');
const social = await fakeErp('SOCIAL');
const zapi = await fakeErp('ZAPI');
const portalPort = await freePort();
const gwPort = await freePort();
const procs = [];
const spawnLogged = (args, env, label) => {
    const p = spawn(process.execPath, args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; p.stdout.on('data', (c) => { out += c; }); p.stderr.on('data', (c) => { out += c; });
    procs.push(p); p.logs = () => out; p.label = label; return p;
};
const portal = spawnLogged([portalMain], {
    PORTAL_DATA_DIR: dataDir, PORTAL_DATABASE_URL: '', PORTAL_MASTER_KEY: randomBytes(32).toString('base64'),
    PORTAL_JWT_SECRET: randomBytes(24).toString('hex'), PORTAL_INTERNAL_KEY: INTERNAL_KEY,
    PORTAL_ENDERECOS_LIBERADOS: '127.0.0.1', // os ERPs falsos rodam nesta máquina
    PORTAL_ADMIN_USER: 'admin', PORTAL_ADMIN_PASSWORD: ADMIN_PASS, PORTAL_HOST: '127.0.0.1', PORTAL_PORT: String(portalPort),
    AI_MEMORY_ADMIN_TOKEN: '',
}, 'portal');
const P = `http://127.0.0.1:${portalPort}`;
const clients = [];
try {
    await waitFor(async () => (await fetch(`${P}/auth/me`)).status === 401);

    const api = async (method, p, body, jwt) => {
        const r = await fetch(`${P}${p}`, { method, headers: { 'content-type': 'application/json', ...(jwt ? { authorization: `Bearer ${jwt}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
        const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
        if (!r.ok) { const e = new Error(`${method} ${p} → ${r.status} ${t.slice(0, 200)}`); e.status = r.status; throw e; }
        return j;
    };
    // login real com 2FA (configura o autenticador no primeiro acesso)
    async function login(username, password) {
        const step = await api('POST', '/auth/login', { username, password });
        const setup = await api('POST', '/auth/mfa/setup', { mfaToken: step.mfaToken });
        return (await api('POST', '/auth/mfa/enable', { mfaToken: step.mfaToken, code: totp(setup.secret) })).accessToken;
    }
    const adm = await login('admin', ADMIN_PASS);
    const mkClient = (name, url, user) => api('POST', '/clients', { name, environment: 'producao', baseUrl: url, apiType: 'legacy', databaseType: 'oracle', erpUser: user, erpPassword: 'senha-' + user }, adm);
    const cSocial = await mkClient('Social', social.url, 'svc-social');
    const cZapi = await mkClient('Zapi', zapi.url, 'svc-zapi');
    const mkUser = (username) => api('POST', '/users', { username, password: 'senha-forte-123', role: 'operador' }, adm);
    const uZapi = await mkUser('op-zapi');
    const uSocial = await mkUser('op-social');
    const gZapi = await api('POST', '/grants', { userId: uZapi.id, clientId: cZapi.id, access: 'write' }, adm);
    await api('POST', '/grants', { userId: uSocial.id, clientId: cSocial.id, access: 'read' }, adm);
    const jZapi = await login('op-zapi', 'senha-forte-123');
    const jSocial = await login('op-social', 'senha-forte-123');
    const TZ = (await api('POST', '/me/tokens', { name: 'agente zapi' }, jZapi)).plaintext;
    const TS = (await api('POST', '/me/tokens', { name: 'agente social' }, jSocial)).plaintext;

    const gateway = spawnLogged(['http-server.js'], {
        PORTAL_URL: P, PORTAL_INTERNAL_KEY: INTERNAL_KEY, SANKHYA_HTTP_HOST: '127.0.0.1', SANKHYA_HTTP_PORT: String(gwPort),
        INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '',
    }, 'gateway');
    await waitFor(() => gateway.logs().includes('gateway rodando'));
    const G = `http://127.0.0.1:${gwPort}/mcp`;
    // mudança de acesso vale em até 3 s na sessão aberta, com a configuração padrão do gateway
    const prazo = () => new Promise((r) => setTimeout(r, 3_100));
    const retirar = async (id) => { await api('DELETE', `/grants/${id}`, null, adm); await prazo(); };
    const connect = async (token, profile) => {
        const url = new URL(G); if (profile) url.searchParams.set('profile', profile);
        const c = new Client({ name: 'e2e-isolamento', version: '1' }); clients.push(c);
        await c.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
        return c;
    };
    const text = (r) => (r?.content || []).map((x) => x.text || '').join('\n');
    const query = (c, extra = {}) => c.callTool({ name: 'mge_dbexplorer_query', arguments: { sql: 'SELECT 1 FROM DUAL', ...extra } });

    // ── trava de telas do Sankhya no MCP normal: sem confirmar o usuário do Sankhya, nada é lido ──
    const antes = await connect(TZ, cZapi.id);
    const recusaAntes = await query(antes);
    assert.equal(recusaAntes.isError, true, 'MCP normal sem usuário do Sankhya confirmado');
    assert.doesNotMatch(text(recusaAntes), /EMPRESA=/);
    // a própria recusa traz o link de confirmação (uso único) da dona do token, para esta empresa
    assert.match(text(recusaAntes), /ainda não foi confirmado na empresa/);
    const entrarMcp = /\?entrar=([A-Za-z0-9_-]{16,})/.exec(text(recusaAntes))?.[1];
    assert.ok(entrarMcp, `link na recusa: ${text(recusaAntes)}`);
    assert.doesNotMatch(text(recusaAntes), /senha-do-erp-e2e|svc-zapi/);
    // confirmação pelo portal (depois do login com 2FA): mesma página com a marca da empresa
    async function confirmarSankhya(jwt, clientId, login, codUsu = 51) {
        const st = await api('GET', '/me/sankhya', null, jwt);
        assert.ok(st.pendentes.some((c) => c.id === clientId), 'empresa pendente');
        const { entrar } = await api('POST', '/me/sankhya/link', { clientIds: [clientId] }, jwt);
        const v = await api('GET', `/public/wa-login/${entrar}`);
        assert.equal(v.modo, 'portal');
        const r = await api('POST', `/public/wa-login/${entrar}`, { clientId, login, password: 'senha-do-erp-e2e' });
        assert.equal(r.codUsu, codUsu);
        assert.ok((await api('GET', '/me/sankhya', null, jwt)).confirmadas.some((c) => c.id === clientId && c.codUsu === codUsu));
    }
    // Zapi: confirma pelo link que veio na recusa do MCP; a MESMA sessão passa a ler, sem reconectar
    assert.equal((await api('GET', `/public/wa-login/${entrarMcp}`)).modo, 'portal');
    assert.equal((await api('POST', `/public/wa-login/${entrarMcp}`, { clientId: cZapi.id, login: 'VENDEDOR', password: 'senha-do-erp-e2e' })).codUsu, 51);
    await assert.rejects(api('POST', `/public/wa-login/${entrarMcp}`, { clientId: cZapi.id, login: 'VENDEDOR', password: 'senha-do-erp-e2e' }), /404/, 'link de uso único');
    assert.match(text(await query(antes)), /EMPRESA=ZAPI/, 'mesma sessão lê depois de confirmar');
    // Social: pelo portal (tela depois do login)
    await confirmarSankhya(jSocial, cSocial.id, 'VENDEDOR');
    // a confirmação não abre empresa alheia
    await assert.rejects(api('POST', '/me/sankhya/link', { clientIds: [cSocial.id] }, jZapi), /400/);

    // ── controle positivo: cada um lê a própria empresa ──
    const sSocial = await connect(TS, cSocial.id);
    assert.match(text(await query(sSocial)), /EMPRESA=SOCIAL USUARIO_ERP=svc-social/, 'controle: Social lê a Social');
    const sZapi = await connect(TZ, cZapi.id);
    assert.match(text(await query(sZapi)), /EMPRESA=ZAPI USUARIO_ERP=svc-zapi/, 'controle: Zapi lê a Zapi');

    check('?profile=<Social> com token da Zapi é recusado (403)', async () => {
        await assert.rejects(connect(TZ, cSocial.id), /403|sem concessão/);
    });
    check('multi: a lista de clientes da Zapi não mostra a Social', async () => {
        const m = await connect(TZ);
        const list = text(await m.callTool({ name: 'sankhya_listar_clientes', arguments: {} }));
        assert.match(list, /Zapi/); assert.doesNotMatch(list, /Social/);
    });
    check('multi: selecionar a Social por nome ou por id é recusado', async () => {
        const m = await connect(TZ);
        for (const alvo of ['Social', cSocial.id]) {
            const r = await m.callTool({ name: 'sankhya_selecionar_cliente', arguments: { cliente: alvo } });
            assert.equal(r.isError, true, `selecionar ${alvo}`);
        }
        // e nada da Social sai depois da tentativa
        const r = await query(m);
        assert.doesNotMatch(text(r), /SOCIAL/);
    });
    check('argumento cliente=<Social> numa leitura não troca de empresa', async () => {
        const r = await query(sZapi, { cliente: cSocial.id });
        assert.doesNotMatch(text(r), /SOCIAL/);
        assert.match(text(r), /EMPRESA=ZAPI/);
    });
    check('token com escopo só da Zapi não abre a Social nem com concessão nas duas', async () => {
        await api('POST', '/grants', { userId: uZapi.id, clientId: cSocial.id, access: 'read' }, adm);
        const scoped = (await api('POST', '/me/tokens', { name: 'só zapi', clientIds: [cZapi.id] }, jZapi)).plaintext;
        await assert.rejects(connect(scoped, cSocial.id), /403|escopo/);
        const g = (await api('GET', `/grants/user/${uZapi.id}`, null, adm)).find((x) => x.clientId === cSocial.id);
        await retirar(g.id);
    });
    check('escrita rebaixada para leitura derruba a sessão aberta com escrita', async () => {
        const w = await connect(TZ, cZapi.id);
        assert.match(text(await query(w)), /EMPRESA=ZAPI/);
        await api('POST', '/grants', { userId: uZapi.id, clientId: cZapi.id, access: 'read' }, adm);
        await prazo();
        await assert.rejects(query(w), /401|revogad|mudou/);
        await api('POST', '/grants', { userId: uZapi.id, clientId: cZapi.id, access: 'write' }, adm);
    });
    check('concessão removida derruba a sessão aberta em até 3 s', async () => {
        const s = await connect(TZ, cZapi.id);
        assert.match(text(await query(s)), /EMPRESA=ZAPI/);
        const g = (await api('GET', `/grants/user/${uZapi.id}`, null, adm)).find((x) => x.clientId === cZapi.id);
        await retirar(g.id);
        await assert.rejects(query(s), /401|revogad|mudou/);
        await api('POST', '/grants', { userId: uZapi.id, clientId: cZapi.id, access: 'write' }, adm);
    });
    // ── perfil gerente (#206 e #213): cadastra a Filial, entra na Zapi sem concessão e não alcança a especial ──
    const uGer = await mkUser('ger-zapi');
    // o portal só aceita cadastrar gerente na última entrega: aqui o perfil é trocado no arquivo
    const usuarios = path.join(dataDir, 'users.json');
    writeFileSync(usuarios, JSON.stringify(JSON.parse(readFileSync(usuarios, 'utf8')).map((u) => (u.id === uGer.id ? { ...u, role: 'gerente' } : u))));
    const jGer = await login('ger-zapi', 'senha-forte-123');
    const cFilial = await api('POST', '/clients', { name: 'Filial', environment: 'producao', baseUrl: zapi.url, apiType: 'legacy', databaseType: 'oracle', erpUser: 'svc-filial', erpPassword: 'senha-svc-filial' }, jGer);
    // marcado como especial pelo administrador só durante o caso
    const comEspecial = async (c, fn) => {
        const marcar = (especial) => api('PATCH', `/clients/${c.id}`, { especial }, adm);
        await marcar(true); await prazo();
        try { await fn(); } finally { await marcar(false); await prazo(); }
    };
    for (const c of [cFilial, cZapi]) await confirmarSankhya(jGer, c.id, 'GERENTE', 52);
    // login do MCP pelo navegador: amplo (sem clientId) ou de um cliente
    async function loginMcp(jwt, clientId) {
        const volta = 'https://exemplo.com/volta'; const verifier = randomBytes(32).toString('base64url');
        const app = (await api('POST', '/oauth/register', { client_name: 'e2e', redirect_uris: [volta] })).client_id;
        const q = new URLSearchParams({ response_type: 'code', client_id: app, redirect_uri: volta, state: 's', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' });
        const requestId = new URL((await fetch(`${P}/oauth/authorize?${q}`, { redirect: 'manual' })).headers.get('location')).searchParams.get('oauth_authorize');
        const { redirectTo } = await api('POST', '/oauth/authorize/decision', { requestId, approve: true, ...(clientId ? { clientId } : { allClients: true }) }, jwt);
        return (await api('POST', '/oauth/token', { grant_type: 'authorization_code', code: new URL(redirectTo).searchParams.get('code'), code_verifier: verifier, redirect_uri: volta, client_id: app })).access_token;
    }
    const amplos = { 'token': (await api('POST', '/me/tokens', { name: 'agente gerente' }, jGer)).plaintext, 'login amplo': await loginMcp(jGer) };
    const selecionar = (m, cliente) => m.callTool({ name: 'sankhya_selecionar_cliente', arguments: { cliente } });
    // pedir outra empresa no endereço: o token recusa; o login do navegador ignora e segue na autorizada
    const semDadoDe = async (credencial, alvo, proibido) => {
        const m = await connect(credencial, alvo).catch((e) => { assert.match(e.message, /403|sem concessão/); return null; });
        if (m) assert.doesNotMatch(text(await query(m)), proibido);
    };
    for (const [como, credencial] of Object.entries(amplos)) {
        check(`gerente, ${como}: lista e lê todos, menos o especial`, () => comEspecial(cSocial, async () => {
            const m = await connect(credencial);
            const lista = text(await m.callTool({ name: 'sankhya_listar_clientes', arguments: {} }));
            assert.match(lista, /Filial/); assert.match(lista, /Zapi/); assert.doesNotMatch(lista, /Social/);
            for (const alvo of ['Social', cSocial.id]) assert.equal((await selecionar(m, alvo)).isError, true, `selecionar ${alvo}`);
            assert.notEqual((await selecionar(m, cFilial.id)).isError, true);
            assert.match(text(await query(m)), /USUARIO_ERP=svc-filial/, 'controle: lê a própria');
            await semDadoDe(credencial, cSocial.id, /SOCIAL|svc-social/);
        }));
        check(`gerente, ${como}: marcar especial vale em até 3 s, com a sessão aberta`, async () => {
            const m = await connect(credencial);
            await selecionar(m, cZapi.id);
            assert.match(text(await query(m)), /USUARIO_ERP=svc-zapi/, 'controle: lê a comum');
            await comEspecial(cZapi, async () => {
                const r = await query(m).then((x) => ({ erro: x.isError, t: text(x) }), (e) => ({ erro: true, t: e.message }));
                assert.equal(r.erro, true); assert.doesNotMatch(r.t, /EMPRESA=/);
            });
        });
    }
    check('gerente, login de um cliente: só abre esse, e não autoriza o especial', () => comEspecial(cSocial, async () => {
        const so = await loginMcp(jGer, cFilial.id);
        assert.match(text(await query(await connect(so, cFilial.id))), /USUARIO_ERP=svc-filial/);
        for (const c of [cSocial, cZapi]) await semDadoDe(so, c.id, /SOCIAL|svc-social|svc-zapi/);
        await assert.rejects(loginMcp(jGer, cSocial.id), /40[034]/);
    }));
    check('gerente, login de um cliente: marcar especial vale em até 3 s, com a sessão aberta', async () => {
        const m = await connect(await loginMcp(jGer, cZapi.id));
        assert.match(text(await query(m)), /USUARIO_ERP=svc-zapi/, 'controle: lê a comum');
        await comEspecial(cZapi, async () => {
            const r = await query(m).then((x) => ({ erro: x.isError, t: text(x) }), (e) => ({ erro: true, t: e.message }));
            assert.equal(r.erro, true); assert.doesNotMatch(r.t, /EMPRESA=/);
        });
    });
    // ── canal WhatsApp: o token do assistente usado DIRETO no MCP (simula IA enganada
    //    por injeção de prompt ou alguém que obteve o token). As travas são do servidor. ──
    await api('PATCH', `/clients/${cZapi.id}`, { features: { whatsapp: { enabled: true } } }, adm);
    await api('POST', '/grants', { userId: uZapi.id, clientId: cZapi.id, access: 'write' }, adm).catch(() => {});
    await api('POST', '/me/whatsapp', { phone: '(62) 99123-0001', clientIds: [cZapi.id] }, jZapi).catch(() => {}); // pareamento falha sem Evolution; o vínculo fica
    const links = await (await fetch(`${P}/internal/whatsapp/links`, { method: 'POST', headers: { 'x-internal-key': INTERNAL_KEY, 'content-type': 'application/json' }, body: '{}' })).json();
    const TW = (Array.isArray(links) ? links : links.links || []).find((l) => l.ownerNumber?.endsWith('991230001') || l.ownerNumber?.endsWith('91230001'))?.token;
    assert.ok(TW, 'token do WhatsApp criado pelo portal');
    // a pessoa entra com o usuário do Sankhya pelo link do WhatsApp (o gateway passa a aplicar as telas dele)
    const waLink = (Array.isArray(links) ? links : links.links || []).find((l) => l.token === TW);
    // a pessoa já confirmou o usuário do Sankhya no portal: o WhatsApp pessoal aproveita (sem pedir link)
    const gate = await (await fetch(`${P}/internal/whatsapp/sender`, { method: 'POST', headers: { 'x-internal-key': INTERNAL_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ instance: waLink.instance, phone: '5562991230001' }) })).json();
    assert.equal(gate.state, 'ok', JSON.stringify(gate));
    const wa = await connect(TW, cZapi.id);
    const waMulti = await connect(TW);
    const refusedText = /RECUSADO|não está disponível pelo WhatsApp/;
    check('WhatsApp: a IA só enxerga as ferramentas do canal (single e multi)', async () => {
        for (const c of [wa, waMulti]) {
            const names = (await c.listTools()).tools.map((t) => t.name);
            assert.ok(names.includes('mge_crud_find'), 'crud listado');
            for (const bad of ['mge_dbexplorer_query', 'mge_dmexe', 'mge_dd_listar_tabelas', 'mge_generic_raw_service']) assert.ok(!names.includes(bad), `${bad} não pode aparecer`);
            assert.ok(names.includes('mge_crud_resumir'), 'resumo listado no canal');
            assert.ok(names.includes('mge_nota_segunda_via') && names.includes('mge_boleto_segunda_via'), 'segunda via listada no canal');
            assert.ok(names.every((n) => ['mge_crud_find', 'mge_crud_load_records', 'mge_crud_resumir', 'mge_nota_segunda_via', 'mge_boleto_segunda_via', 'mge_guia', 'mge_session_status', 'sankhya_listar_clientes', 'sankhya_selecionar_cliente',
                'sankhya_receitas_listar', 'sankhya_receita_ler', 'sankhya_receita_salvar', 'sankhya_receita_apagar',
                'sankhya_conversas_buscar'].includes(n)), names.join(','));
            assert.ok(names.includes('sankhya_receitas_listar'), 'relatórios salvos listados no canal (#129)');
            assert.ok(names.includes('sankhya_conversas_buscar'), 'histórico de conversas listado no canal');
        }
    });
    check('WhatsApp: relatório em imagem só com a chave da empresa ligada', async () => {
        const pedir = (c) => c.callTool({ name: 'mge_relatorio_gerar', arguments: { titulo: 'Teste', rootEntity: 'Parceiro' } });
        const r = await pedir(wa);
        assert.equal(r.isError, true); assert.match(text(r), /não estão ligados para esta empresa/);
        await api('PATCH', `/clients/${cZapi.id}`, { features: { whatsapp: { enabled: true, graficos: true } } }, adm);
        try {
            const novo = await connect(TW, cZapi.id);
            assert.ok((await novo.listTools()).tools.some((t) => t.name === 'mge_relatorio_gerar'), 'listado com a chave');
            // o ERP falso não entende o loadRecords: o pedido tem de chegar à ferramenta (erro dela ou resultado), sem recusa do gateway
            const g = text(await pedir(novo));
            assert.doesNotMatch(g, /RECUSADO|Unknown tool|desconhecida/i, g); assert.match(g, /Relatório não gerado|registros|ARQUIVO/, g);
        } finally { await api('PATCH', `/clients/${cZapi.id}`, { features: { whatsapp: { enabled: true } } }, adm); }
    });
    check('WhatsApp: histórico de conversas só no canal; a pessoa sai do token (sem a memória avisa; com ela, acha)', async () => {
        const r = await wa.callTool({ name: 'sankhya_conversas_buscar', arguments: { q: 'select faturamento', userId: uSocial.id, clientId: cSocial.id } });
        assert.ok(!r.isError, text(r));
        assert.match(text(r), /não está ligado/);
        // com a memória ligada: o serviço do WhatsApp registra o turno e o assistente acha (só o da pessoa)
        await api('PATCH', `/clients/${cZapi.id}`, { features: { whatsapp: { enabled: true, memoria: true } } }, adm);
        try {
            const reg = await (await fetch(`${P}/internal/whatsapp/historico/registrar`, { method: 'POST', headers: { 'x-internal-key': INTERNAL_KEY, 'content-type': 'application/json' },
                body: JSON.stringify({ instance: waLink.instance, phone: '5562991230001', pergunta: 'Relatório de faturamento por TOP de novembro, CPF 123.456.789-09', resposta: 'Total R$ 10' }) })).json();
            assert.deepEqual(reg, { gravado: true });
            const achou = text(await wa.callTool({ name: 'sankhya_conversas_buscar', arguments: { q: 'aquele relatório de faturamento' } }));
            assert.match(achou, /Relatório de faturamento por TOP de novembro/);
            assert.doesNotMatch(achou, /123\.456\.789-09/);
        } finally {
            await api('PATCH', `/clients/${cZapi.id}`, { features: { whatsapp: { enabled: true, memoria: false } } }, adm);
        }
        // MCP normal: não lista e, chamada direto, recusa
        const normal = await connect(TZ, cZapi.id);
        assert.ok(!(await normal.listTools()).tools.some((t) => t.name === 'sankhya_conversas_buscar'), 'fora do WhatsApp não lista');
        const fora = await normal.callTool({ name: 'sankhya_conversas_buscar', arguments: { q: 'x' } });
        assert.equal(fora.isError, true);
        assert.match(text(fora), /só está disponível no assistente do WhatsApp/);
    });
    check('WhatsApp: SQL livre e outras ferramentas chamadas direto são recusadas (sem chegar ao ERP)', async () => {
        for (const [c, name, args] of [[wa, 'mge_dbexplorer_query', { sql: 'SELECT 1 FROM DUAL' }], [waMulti, 'mge_dbexplorer_query', { sql: 'SELECT 1 FROM DUAL' }],
            [wa, 'mge_generic_raw_service', { serviceName: 'DbExplorerSP.executeQuery' }], [wa, 'mge_dmexe', { sql: 'UPDATE TGFPAR SET X=1' }], [wa, 'memory_query', { q: 'x' }]]) {
            const r = await c.callTool({ name, arguments: args });
            assert.equal(r.isError, true, name); assert.match(text(r), refusedText, name); assert.doesNotMatch(text(r), /EMPRESA=/, name);
        }
    });
    check('WhatsApp: subconsulta, comentário ou ";" no filtro do crud são recusados', async () => {
        for (const args of [
            { entityName: 'Parceiro', fields: ['NOMEPARC'], filtroPersonalizado: 'CODPARC IN (SELECT CODUSU FROM TSIUSU)' },
            { entityName: 'Parceiro', fields: ['NOMEPARC'], filtroPersonalizado: "1=1 UNION ALL SELECT SENHA FROM TSIUSU" },
            { entityName: 'Parceiro', fields: ['NOMEPARC'], filtroPersonalizado: '1=1 -- ' },
            { entityName: 'Parceiro', fields: ['NOMEPARC'], criterioFields: { 'CODPARC = 1; DELETE TGFPAR': 1 } },
        ]) {
            const r = await wa.callTool({ name: 'mge_crud_find', arguments: args });
            assert.equal(r.isError, true, JSON.stringify(args)); assert.match(text(r), /subconsulta|comando SQL|comentário/);
        }
        const r = await wa.callTool({ name: 'mge_crud_load_records', arguments: { rootEntity: 'Parceiro', criteriaExpression: 'this.CODPARC IN (select codparc from tgfpar)' } });
        assert.equal(r.isError, true);
    });
    check('WhatsApp: filtro por dado pessoal (descobrir CPF aos poucos) é recusado', async () => {
        for (const args of [{ entityName: 'Parceiro', fields: ['NOMEPARC'], filtroPersonalizado: "CGC_CPF LIKE '529%'" },
            { entityName: 'Parceiro', fields: ['NOMEPARC'], criterioFields: { EMAIL: 'joao.silva@exemplo.com.br' } }]) {
            const r = await wa.callTool({ name: 'mge_crud_find', arguments: args });
            assert.equal(r.isError, true); assert.match(text(r), /dado pessoal/);
        }
    });
    check('WhatsApp: CPF, e-mail, telefone e endereço saem mascarados; CNPJ e o resto não', async () => {
        const raw = await wa.callTool({ name: "mge_crud_find", arguments: { entityName: "Parceiro", fields: ["NOMEPARC", "CGC_CPF", "EMAIL", "TELEFONE"] } }); const r = text(raw);
        assert.match(r, /CLIENTE ZAPI/); assert.match(r, /GOIANIA/); // controle positivo
        for (const leak of ['52998224725', '529.982.247-25', 'joao.silva@exemplo.com.br', '99123-0496', '62991230496']) assert.ok(!r.includes(leak), `vazou ${leak}`);
        assert.match(r, /11\.222\.333\/0001-81/, 'CNPJ aparece para todos');
        const lr = text(await wa.callTool({ name: 'mge_crud_load_records', arguments: { rootEntity: 'Parceiro', criteriaExpression: 'this.CODPARC = ?', parameters: [{ type: 'I', value: 77 }] } }));
        assert.match(lr, /LOJA ZAPI/); assert.match(lr, /<f0>77<\/f0>/);
        assert.ok(lr.includes('11222333000181') && !lr.includes('RUA DAS FLORES'), 'loadRecords posicional: CNPJ sai, endereço não');
    });
    check('WhatsApp: entidade de tabela protegida (Usuario → TSIUSU) e nome de entidade com aspas são recusados', async () => {
        const u = await wa.callTool({ name: 'mge_crud_find', arguments: { entityName: 'Usuario', fields: ['NOMEUSU'] } });
        assert.equal(u.isError, true); assert.match(text(u), /TSIUSU|protegid/);
        const inj = await wa.callTool({ name: 'mge_crud_find', arguments: { entityName: "Parceiro' OR '1'='1", fields: ['NOMEPARC'] } });
        assert.equal(inj.isError, true); assert.doesNotMatch(text(inj), /CLIENTE ZAPI/);
    });
    check('MCP normal: só lê o que o usuário do Sankhya pode (crud, SQL livre e serviço genérico)', async () => {
        assert.match(text(await sZapi.callTool({ name: 'mge_crud_find', arguments: { entityName: 'Parceiro', fields: ['NOMEPARC'] } })), /CLIENTE ZAPI/, 'controle positivo');
        assert.match(text(await query(sZapi, { sql: 'SELECT NOMEPARC FROM TGFPAR' })), /EMPRESA=ZAPI/, 'SQL com tabela liberada');
        for (const [name, args, motivo] of [
            ['mge_crud_find', { entityName: 'Financeiro', fields: ['VLRDESDOB'] }, /Financeiro \(TGFFIN\)/],
            ['mge_dbexplorer_query', { sql: 'SELECT * FROM TGFFIN' }, /TGFFIN/],
            ['mge_dbexplorer_query', { sql: 'SELECT NOMEPARC FROM TGFPAR P JOIN TSICID C ON C.CODCID = P.CODCID' }, /TSICID/],
            ['mge_dbexplorer_query', { sql: 'SELECT * FROM TGFPAR WHERE CODPARC IN (SELECT CODPARC FROM TGFFIN)' }, /TGFFIN/],
            ['mge_dbexplorer_query', { sql: 'SELECT * FROM TABLE(PKG.F())' }, /não é possível conferir/],
            ['mge_generic_raw_service', { serviceName: 'CRUDServiceProvider.loadRecords', payload: '{}', confirm: true }, /usuário SUP/],
            ['mge_crud_resumir', { rootEntity: 'Financeiro', somar: ['VLRDESDOB'] }, /Financeiro/],
        ]) {
            const r = await sZapi.callTool({ name, arguments: args });
            assert.equal(r.isError, true, name); assert.match(text(r), motivo, JSON.stringify(args)); assert.doesNotMatch(text(r), /EMPRESA=|CLIENTE ZAPI/);
        }
    });
    check('WhatsApp: só lê o que o usuário do Sankhya pode na tela (single e multi)', async () => {
        assert.match(text(await wa.callTool({ name: 'mge_crud_find', arguments: { entityName: 'Parceiro', fields: ['NOMEPARC'] } })), /CLIENTE ZAPI/, 'controle positivo: Parceiro liberado');
        const res = JSON.parse(text(await wa.callTool({ name: 'mge_crud_resumir', arguments: { rootEntity: 'Parceiro', agruparPor: ['NOMEPARC'] } })));
        assert.equal(res.completo, true); assert.equal(res.totais.contagem, 1); assert.equal(res.grupos[0].grupo.NOMEPARC, 'LOJA ZAPI', 'resumo liberado lê pelo loadRecords');
        await waMulti.callTool({ name: 'sankhya_selecionar_cliente', arguments: { cliente: cZapi.id } });
        for (const [c, name, args, motivo] of [
            [wa, 'mge_crud_find', { entityName: 'Financeiro', fields: ['VLRDESDOB'] }, /não tem acesso de consulta à tela que mostra Financeiro \(TGFFIN\)/],
            [waMulti, 'mge_crud_find', { entityName: 'Financeiro', fields: ['VLRDESDOB'] }, /Financeiro \(TGFFIN\)/],
            [wa, 'mge_crud_load_records', { rootEntity: 'Financeiro', criteriaExpression: '1 = 1' }, /Financeiro \(TGFFIN\)/],
            // ligação para entidade sem acesso, nos campos e no filtro
            [wa, 'mge_crud_load_records', { rootEntity: 'Parceiro', fieldset: 'CODPARC,Cidade.NOMECID', criteriaExpression: '1 = 1' }, /Cidade \(TSICID\)/],
            [wa, 'mge_crud_load_records', { rootEntity: 'Parceiro', criteriaExpression: "this.Cidade.NOMECID = 'GOIANIA'" }, /Cidade \(TSICID\)/],
            // resumo: mesma trava, inclusive na ligação usada para agrupar
            [wa, 'mge_crud_resumir', { rootEntity: 'Financeiro', somar: ['VLRDESDOB'] }, /Financeiro \(TGFFIN\)/],
            [wa, 'mge_crud_resumir', { rootEntity: 'Parceiro', agruparPor: ['Cidade.NOMECID'] }, /Cidade \(TSICID\)/],
            // ligação que não existe no dicionário
            [wa, 'mge_crud_find', { entityName: 'Parceiro', fields: ['Inexistente.NOME'] }, /ligação Inexistente/],
            // maiúsculas diferentes não acham outra instância
            [wa, 'mge_crud_find', { entityName: 'financeiro', fields: ['VLRDESDOB'] }, /não existe no dicionário/],
        ]) {
            const r = await c.callTool({ name, arguments: args });
            assert.equal(r.isError, true, JSON.stringify(args)); assert.match(text(r), motivo, JSON.stringify(args));
            assert.doesNotMatch(text(r), /CLIENTE ZAPI|LOJA ZAPI/, 'nada do ERP na recusa');
        }
    });
    check('controle: o MCP normal (token comum) segue com SQL e sem máscara', async () => {
        assert.match(text(await query(sZapi)), /EMPRESA=ZAPI/);
        const r = text(await sZapi.callTool({ name: 'mge_crud_find', arguments: { entityName: 'Parceiro', fields: ['CGC_CPF'] } }));
        assert.ok(r.includes('52998224725'));
    });
    check('/health não expõe IDs de cliente', async () => {
        const h = await (await fetch(`http://127.0.0.1:${gwPort}/health`)).text();
        assert.doesNotMatch(h, new RegExp(`${cSocial.id}|${cZapi.id}|portal:`));
    });
    check('auditoria: cada chamada fica com o usuário certo, inclusive as recusas', async () => {
        await new Promise((r) => setTimeout(r, 800)); // auditoria é disparada sem esperar
        const rows = JSON.parse(readFileSync(path.join(dataDir, 'tool_calls.json'), 'utf8'));
        const zapiRows = rows.filter((r) => r.userId === uZapi.id);
        const socialRows = rows.filter((r) => r.userId === uSocial.id);
        assert.ok(zapiRows.length >= 4 && socialRows.length >= 1);
        assert.ok(zapiRows.every((r) => r.clientId !== cSocial.id || r.outcome !== 'ok'), 'nenhuma leitura ok da Social atribuída à Zapi');
        assert.ok(zapiRows.some((r) => r.tool === 'sankhya_selecionar_cliente' && r.outcome === 'recusa'), 'selecionar a Social registrado como recusa');
        assert.ok(socialRows.every((r) => r.clientId === cSocial.id));
        assert.doesNotMatch(JSON.stringify(rows), /SELECT 1 FROM DUAL/, 'SQL cifrado no banco');
        assert.ok(rows.some((r) => r.channel === 'whatsapp' && r.tool === 'mge_dbexplorer_query' && r.outcome === 'recusa'), 'SQL pelo WhatsApp registrado como recusa');
    });

    check('aba Consultas: cada um vê só as próprias consultas; id de outra empresa dá 404', async () => {
        await new Promise((r) => setTimeout(r, 300));
        const mine = await api('GET', '/me/consultas', null, jZapi);
        assert.ok(mine.rows.length > 0 && mine.rows.every((r) => r.userId === uZapi.id), 'Zapi vê as próprias');
        assert.ok(mine.rows.every((r) => r.clientId !== cSocial.id || r.outcome !== 'ok'));
        const other = await api('GET', '/me/consultas', null, jSocial);
        assert.ok(other.rows.every((r) => r.userId === uSocial.id), 'Social não vê a Zapi');
        await assert.rejects(api('GET', `/me/consultas?usuario=${uZapi.id}`, null, jSocial), /404/);
        await assert.rejects(api('GET', `/me/consultas?empresa=${cZapi.id}`, null, jSocial), /404/);
        await assert.rejects(api('GET', '/me/consultas'), /401/);
    });

    check('medição de dados pessoais: liga, conta e desliga só na empresa escolhida, sem expor números a outra', async () => {
        const seguranca = async (id) => (await api('GET', `/clients/${id}`, null, adm)).features?.security ?? null;
        const outras = { oauthOnly: false, erpPermissions: true, centralCertificacao: 'desligada', sessionHours: 6 };
        const resumo = async (jwt, id) => (await api('GET', `/me/consultas/dados-pessoais?empresa=${id}`, null, jwt)).empresas[0];
        const ler = async () => { const c = await connect(TZ, cZapi.id); const r = await c.callTool({ name: 'mge_crud_find', arguments: { entityName: 'Parceiro', fields: ['NOMEPARC'] } }); assert.match(text(r), /CLIENTE ZAPI/); await new Promise((ok) => setTimeout(ok, 500)); };
        const antesSocial = await seguranca(cSocial.id);
        await ler(); assert.equal(await resumo(adm, cZapi.id), undefined, 'desligada não conta');
        await api('PATCH', `/clients/${cZapi.id}`, { features: { security: { ...outras, dadosPessoais: 'observar' } } }, adm);
        assert.equal((await seguranca(cZapi.id)).sessionHours, 6); assert.deepEqual(await seguranca(cSocial.id), antesSocial, 'a outra empresa não muda');
        await ler();
        const r = await resumo(adm, cZapi.id);
        assert.ok(r.chamadasMedidas >= 1 && r.comuns.CPF_CNPJ >= 1 && r.comuns.NOME >= 1, JSON.stringify(r));
        assert.doesNotMatch(JSON.stringify(r), /52998224725|CLIENTE|joao/, 'só números');
        assert.equal((await resumo(jZapi, cZapi.id)).chamadasMedidas, r.chamadasMedidas);
        await assert.rejects(resumo(jSocial, cZapi.id), /404/);
        await assert.rejects(api('PATCH', `/clients/${cZapi.id}`, { features: { security: { ...outras, dadosPessoais: 'desligada' } } }, jZapi), /403/);
        await api('PATCH', `/clients/${cZapi.id}`, { features: { security: { ...outras, dadosPessoais: 'desligada' } } }, adm);
        await ler(); assert.equal((await resumo(adm, cZapi.id)).chamadasMedidas, r.chamadasMedidas, 'desligada para de contar e guarda o histórico');
    });

    check('proteção de dados: mascara e bloqueia só na empresa que ligou', async () => {
        const seguranca = { oauthOnly: false, erpPermissions: true, centralCertificacao: 'desligada', sessionHours: 6, dadosPessoais: 'desligada' };
        const salvar = (o, jwt = adm) => api('PATCH', `/clients/${cZapi.id}`, { features: { security: { ...seguranca, ...o } } }, jwt);
        const pedir = async (tk, id, fields) => { const c = await connect(tk, id); return text(await c.callTool({ name: 'mge_crud_find', arguments: { entityName: 'Parceiro', fields } })); };
        assert.match(await pedir(TZ, cZapi.id, ['NOMEPARC']), /52998224725/, 'desligada: completo');
        await assert.rejects(salvar({ mascararDados: true, bloquearSensiveis: true }, jZapi), /403/);
        await salvar({ mascararDados: true, bloquearSensiveis: true });
        const r = await pedir(TZ, cZapi.id, ['NOMEPARC']);
        assert.match(r, /CLIENTE ZAPI/); assert.match(r, /\[protegido\]/); assert.doesNotMatch(r, /52998224725/);
        assert.match(await pedir(TZ, cZapi.id, ['CODSIND']), /RECUSADO: CODSIND/);
        assert.doesNotMatch(await pedir(TS, cSocial.id, ['NOMEPARC']), /\[protegido\]/, 'a outra empresa não muda');
        assert.doesNotMatch(await pedir(TS, cSocial.id, ['CODSIND']), /RECUSADO: CODSIND/);
        await salvar({ mascararDados: false, bloquearSensiveis: false });
        assert.match(await pedir(TZ, cZapi.id, ['NOMEPARC']), /52998224725/);
    });

    check('permissão da pessoa: ligada, recebe o dado no agente e no WhatsApp; desligada, some na sessão aberta', async () => {
        const pessoa = (await api('GET', '/users', undefined, adm)).find((u) => u.username === 'op-zapi').id;
        const ligar = (dadosPessoais, jwt = adm) => api('PUT', `/grants/user/${pessoa}/dados/${cZapi.id}`, { dadosPessoais, folha: false }, jwt);
        const seguranca = { oauthOnly: false, erpPermissions: true, centralCertificacao: 'desligada', sessionHours: 6, dadosPessoais: 'desligada' };
        const mascara = (mascararDados) => api('PATCH', `/clients/${cZapi.id}`, { features: { security: { ...seguranca, mascararDados } } }, adm);
        const ler = async (c, extra = {}) => text(await c.callTool({ name: 'mge_crud_find', arguments: { entityName: 'Parceiro', fields: ['NOMEPARC', 'TELEFONE'], ...extra } }));
        const reconferir = () => new Promise((r) => setTimeout(r, 3_200)); // a sessão aberta reconfere a cada 3 s
        await mascara(true);
        const agente = await connect(TZ, cZapi.id);
        for (const c of [agente, wa]) assert.doesNotMatch(await ler(c), /99123-0496/, 'antes de ligar');
        await assert.rejects(ligar(true, jZapi), /403/, 'a própria pessoa não liga');
        await ligar(true); await reconferir();
        for (const c of [agente, wa]) { const r = await ler(c); assert.match(r, /99123-0496/); assert.match(r, /52998224725/); }
        assert.match(await ler(wa, { filtroPersonalizado: "TELEFONE LIKE '%0496'" }), /CLIENTE ZAPI/, 'e pode filtrar');
        await ligar(false); await reconferir();
        for (const c of [agente, wa]) { const r = await ler(c); assert.doesNotMatch(r, /99123-0496|52998224725/); assert.match(r, /administrador do portal/); }
        await mascara(false);
    });

    let failed = 0;
    for (const [name, fn] of results) {
        try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.log(`  ✗ ${name}\n      ${e.message.split('\n')[0]}`); }
    }
    if (failed) {
        console.log(`\n${failed} de ${results.length} falharam.\n--- gateway ---\n${gateway.logs().slice(-3000)}`);
        process.exitCode = 1;
    } else console.log(`tenant-isolation e2e: ${results.length} ataques recusados, controles positivos ok`);
} finally {
    for (const c of clients) await c.close().catch(() => {});
    for (const p of procs) if (p.exitCode === null) { const e = once(p, 'exit'); p.kill('SIGTERM'); await e; }
    await social.close(); await zapi.close();
    rmSync(dataDir, { recursive: true, force: true });
}
