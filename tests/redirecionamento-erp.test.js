// #206 (VPN, AC-03): o ERP não leva a senha nem a sessão para outro servidor por redirecionamento.
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const subir = (fn) => new Promise((ok) => {
    const s = http.createServer(async (req, res) => { let corpo = ''; for await (const c of req) corpo += c; fn(req, res, corpo); });
    s.listen(0, '0.0.0.0', () => ok(s));
});
const visto = [];
const login = JSON.stringify({ status: '1', responseBody: { jsessionid: { $: 'sessao-1' } } });
const outro = await subir((req, res, corpo) => { visto.push(`${req.url} ${req.headers.cookie ?? ''} ${corpo}`); res.setHeader('content-type', 'application/json'); res.end(login); });
let desvio = null; // { status, host }
const erp = await subir((req, res) => {
    if (desvio) { res.writeHead(desvio.status, { location: `http://${desvio.host}:${outro.address().port}${req.url}` }); return res.end(); }
    res.setHeader('content-type', 'application/json'); res.end(login);
});
const base = `http://127.0.0.1:${erp.address().port}`;
Object.assign(process.env, { SANKHYA_BASE_URL: base, SANKHYA_MGE_USER: 'U', SANKHYA_MGE_PASS: 'segredo', SANKHYA_COOKIES_PATH: join(mkdtempSync(join(tmpdir(), 'redir-')), 'c.json') });
const { entrarNoSankhya } = await import('../core/login-sankhya.js');
const { callJson, callXml, callXmlInSession } = await import('../core/http.js');

const chamadas = {
    login: () => entrarNoSankhya({ baseUrl: base, usuario: 'U', senha: 'segredo' }),
    json: () => callJson('CRUDServiceProvider.loadRecords', {}),
    xml: () => callXml('X.y', '<a/>'),
    'xml em sessão': () => callXmlInSession('X.y', '<a/>', 'sessao-1'),
};
await chamadas.json(); // sessão aberta antes do desvio
for (const status of [301, 302, 307, 308]) {
    for (const [nome, chamar] of Object.entries(chamadas)) {
        visto.length = 0;
        desvio = { status, host: 'localhost' };
        await assert.rejects(chamar(), /outro servidor/, `${nome} ${status}`);
        assert.deepEqual(visto, [], `${nome} ${status}: nada chega ao outro servidor`);
    }
}
// no mesmo servidor (ex.: de http para https) continua valendo
desvio = { status: 308, host: '127.0.0.1' };
visto.length = 0;
assert.equal((await chamadas.login()).responseBody.jsessionid.$, 'sessao-1');
assert.match(visto[0], /segredo/);
// O API Gateway também: a autenticação leva client_secret e X-Token
const { mesmoServidor } = await import('../core/mesmo-servidor.js');
assert.throws(() => mesmoServidor('https://api.sankhya.com.br/authenticate').beforeRedirect({ hostname: 'outro.exemplo.com' }), /outro servidor/);

// Guarda: um envio novo com senha ou sessão não pode nascer sem a proteção.
const raiz = new URL('../', import.meta.url);
const listar = (pasta) => readdirSync(new URL(pasta, raiz), { recursive: true }).map((f) => `${pasta}${f}`).filter((f) => /\.(js|ts)$/.test(f) && !f.endsWith('.spec.ts'));
/** Do nome da função até fechar o parêntese dela. */
const chamadasDe = (texto, nome) => [...texto.matchAll(nome)].map((m) => {
    let i = m.index + m[0].length, abertos = 1;
    while (abertos && i < texto.length) { const c = texto[i++]; if (c === '(') abertos++; else if (c === ')') abertos--; }
    return texto.slice(m.index, i);
});
const semProtecao = [];
let conferidas = 0;
for (const f of [...listar('core/'), ...listar('tools/')]) {
    for (const c of chamadasDe(readFileSync(new URL(f, raiz), 'utf8'), /\baxios(?:\.\w+)?\(/g)) { conferidas++; if (!/mesmoServidor\(|maxRedirects: 0/.test(c)) semProtecao.push(`${f}: ${c.slice(0, 80)}`); }
}
for (const f of ['portal/api/src/clients/', 'portal/api/src/erp-links/'].flatMap(listar).filter((f) => !/mesmo-servidor\.ts$/.test(f))) {
    for (const c of chamadasDe(readFileSync(new URL(f, raiz), 'utf8'), /(?<![\w.])fetch\(/g)) semProtecao.push(`${f}: ${c.slice(0, 80)}`);
}
assert.ok(conferidas >= 10, `só ${conferidas} envios encontrados: a guarda deixou de enxergar o código`);
assert.deepEqual(semProtecao, []);
console.log('redirecionamento do ERP: ok');
process.exit(0);
