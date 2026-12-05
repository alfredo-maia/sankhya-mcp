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
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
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
        IDENTITY_RECHECK_MS: '0', INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '',
    }, 'gateway');
    await waitFor(() => gateway.logs().includes('gateway rodando'));
    const G = `http://127.0.0.1:${gwPort}/mcp`;
    const connect = async (token, profile) => {
        const url = new URL(G); if (profile) url.searchParams.set('profile', profile);
        const c = new Client({ name: 'e2e-isolamento', version: '1' }); clients.push(c);
        await c.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
        return c;
    };
    const text = (r) => (r?.content || []).map((x) => x.text || '').join('\n');
    const query = (c, extra = {}) => c.callTool({ name: 'mge_dbexplorer_query', arguments: { sql: 'SELECT 1 FROM DUAL', ...extra } });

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
        await api('DELETE', `/grants/${g.id}`, null, adm);
    });
    check('escrita rebaixada para leitura derruba a sessão aberta com escrita', async () => {
        const w = await connect(TZ, cZapi.id);
        assert.match(text(await query(w)), /EMPRESA=ZAPI/);
        await api('POST', '/grants', { userId: uZapi.id, clientId: cZapi.id, access: 'read' }, adm);
        await assert.rejects(query(w), /401|revogad|mudou/);
        await api('POST', '/grants', { userId: uZapi.id, clientId: cZapi.id, access: 'write' }, adm);
    });
    check('concessão removida derruba a sessão aberta na chamada seguinte', async () => {
        const s = await connect(TZ, cZapi.id);
        assert.match(text(await query(s)), /EMPRESA=ZAPI/);
        const g = (await api('GET', `/grants/user/${uZapi.id}`, null, adm)).find((x) => x.clientId === cZapi.id);
        await api('DELETE', `/grants/${g.id}`, null, adm);
        await assert.rejects(query(s), /401|revogad|mudou/);
        await api('POST', '/grants', { userId: uZapi.id, clientId: cZapi.id, access: 'write' }, adm);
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
