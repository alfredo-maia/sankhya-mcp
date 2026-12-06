#!/usr/bin/env node
// Oráculo do motor de permissões (core/sankhya-perm.js) contra o próprio Sankhya. Só leitura.
//
// 1) Pelo gateway (token com acesso ao perfil), lê TSIUSU, TSIGPU e TDDPER do usuário e a lista de telas.
//    As linhas de TODOS os grupos adicionais (inclusive vencidos) são carregadas: quem filtra é o motor.
// 2) Entra no ERP como o próprio usuário e pergunta, tela a tela,
//    PermissaoAcessoSP.getResourceAuthorization -> item "C" (sem item C = sem definição = não pode).
// 3) Compara com podeNaTelaDireto (regra central do Sankhya, sem a regra de variações da API).
//
// Uso (credenciais do usuário em arquivo 0600, uma por linha: login, senha):
//   ORACULO_BASE_URL=http://host:porta ORACULO_PROFILE=<clientId> ORACULO_CODUSU=1519 \
//   ORACULO_CREDENCIAIS=~/.arquivo AGENT_TOKEN=... node scripts/oraculo-permissoes.mjs
// Opcional: ORACULO_GATEWAY (padrão http://127.0.0.1:3107/mcp), ORACULO_LIMITE (nº de telas).
import fs from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { gruposDoUsuario, podeNaTelaDireto } from '../core/sankhya-perm.js';

const env = (k, d) => {
    const v = process.env[k] ?? d;
    if (v === undefined || v === '') { console.error(`defina ${k}`); process.exit(2); }
    return v;
};
const BASE = env('ORACULO_BASE_URL').replace(/\/+$/, '');
const CODUSU = Number(env('ORACULO_CODUSU'));
if (!Number.isInteger(CODUSU) || CODUSU <= 0) { console.error('ORACULO_CODUSU deve ser inteiro > 0'); process.exit(2); }
const EP = `${env('ORACULO_GATEWAY', 'http://127.0.0.1:3107/mcp')}?profile=${encodeURIComponent(env('ORACULO_PROFILE'))}`;
const TOKEN = env('AGENT_TOKEN').trim();
const CRED = env('ORACULO_CREDENCIAIS').replace(/^~(?=\/)/, process.env.HOME);

const tr = new StreamableHTTPClientTransport(new URL(EP), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } });
const mcp = new Client({ name: 'oraculo-permissoes', version: '1.0.0' }, { capabilities: {} });
await mcp.connect(tr);
async function q(sql) {
    const r = await mcp.callTool({ name: 'mge_dbexplorer_query', arguments: { sql } });
    const t = (r.content || []).map((x) => x.text).join('');
    const j = JSON.parse(t.slice(t.indexOf('{')));
    const b = j.responseBody || j;
    const names = (b.fieldsMetadata || []).map((f) => f.name);
    return (b.rows || []).map((row) => Object.fromEntries(row.map((v, i) => [names[i], v])));
}

const [usu] = await q(`SELECT CODUSU, CODGRUPO FROM TSIUSU WHERE CODUSU = ${CODUSU}`);
if (!usu) { console.error('usuário não encontrado'); process.exit(1); }
const adicionais = await q(`SELECT CODGRUPO, TO_CHAR(DATAINICIO,'YYYY-MM-DD') DATAINICIO, TO_CHAR(DATAFIM,'YYYY-MM-DD') DATAFIM FROM TSIGPU WHERE CODUSU = ${CODUSU}`);
const grupos = gruposDoUsuario({ codGrupo: usu.CODGRUPO, adicionais, hoje: new Date() });
const todosGrupos = [...new Set([Number(usu.CODGRUPO ?? 0), ...adicionais.map((a) => Number(a.CODGRUPO))])].filter(Number.isInteger);
const linhas = await q(`SELECT IDACESSO, CODUSU, CODGRUPO, ACESSO FROM TDDPER WHERE (CODUSU = ${CODUSU} AND CODGRUPO = 0) OR (CODUSU = 0 AND CODGRUPO IN (${todosGrupos.join(',')}))`);
const telas = [];
for (let ini = 0; ; ini += 1000) {
    const page = await q(`SELECT IDACESSO FROM (SELECT IDACESSO, ROW_NUMBER() OVER (ORDER BY IDACESSO) RN FROM (SELECT DISTINCT IDACESSO FROM TDDPER)) WHERE RN > ${ini} AND RN <= ${ini + 1000}`);
    telas.push(...page.map((r) => r.IDACESSO));
    if (page.length < 1000) break;
}
try { await fetch(EP, { method: 'DELETE', headers: { Authorization: `Bearer ${TOKEN}`, 'mcp-session-id': tr.sessionId } }); } catch { /* sessão já encerrada */ }
await mcp.close();
console.log(`usuario ${CODUSU} grupos vigentes=${JSON.stringify(grupos)} grupos carregados=${JSON.stringify(todosGrupos)} linhasTDDPER=${linhas.length} telas=${telas.length}`);

const [U, P] = fs.readFileSync(CRED, 'utf8').split('\n');
const lr = await fetch(`${BASE}/mge/service.sbr?outputType=json&serviceName=MobileLoginSP.login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json;charset=UTF-8' },
    body: JSON.stringify({ serviceName: 'MobileLoginSP.login', requestBody: { NOMUSU: { $: U }, INTERNO: { $: P } } }),
});
const S = (await lr.json())?.responseBody?.jsessionid?.$;
if (!S) { console.error('login do usuário falhou'); process.exit(1); }
const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
async function oraculo(rid) {
    const body = `<serviceRequest serviceName="PermissaoAcessoSP.getResourceAuthorization"><requestBody><resource id="${esc(rid)}"/></requestBody></serviceRequest>`;
    const r = await fetch(`${BASE}/mge/service.sbr?serviceName=PermissaoAcessoSP.getResourceAuthorization&mgeSession=${S}`, {
        method: 'POST', headers: { Cookie: `JSESSIONID=${S}`, 'Content-Type': 'text/xml;charset=UTF-8' }, body,
    });
    const t = await r.text();
    const m = /<item[^>]*name="C"[^>]*status="(true|false)"/.exec(t) || /<item[^>]*status="(true|false)"[^>]*name="C"/.exec(t);
    if (m) return { c: m[1] === 'true' };
    if (/<authorization\b/.test(t)) return { c: false }; // sem definição de acesso: o Sankhya só devolve G/O
    return { erro: t.replace(/\s+/g, ' ').slice(0, 200) };
}

const u = { codUsu: CODUSU, grupos, linhas, legado: {} };
const lim = Number(process.env.ORACULO_LIMITE || telas.length);
let iguais = 0; let liberadas = 0; let erros = 0;
const diverg = [];
for (const rid of telas.slice(0, lim)) {
    const o = await oraculo(rid);
    if (o.erro) { erros++; continue; }
    const nosso = podeNaTelaDireto(rid, u, 'C');
    if (o.c) liberadas++;
    if (nosso === o.c) iguais++; else diverg.push({ rid, sankhya: o.c, motor: nosso });
}
await fetch(`${BASE}/mge/service.sbr?serviceName=MobileLoginSP.logout&outputType=json&mgeSession=${S}`, {
    method: 'POST', headers: { Cookie: `JSESSIONID=${S}`, 'Content-Type': 'application/json' }, body: '{"serviceName":"MobileLoginSP.logout","requestBody":{}}',
}).catch(() => {});
console.log(`telas comparadas=${Math.min(lim, telas.length) - erros} iguais=${iguais} divergentes=${diverg.length} erros=${erros} | Sankhya libera C em ${liberadas}`);
for (const d of diverg.slice(0, 20)) console.log('DIVERGE', JSON.stringify(d));
process.exit(diverg.length || erros ? 1 : 0);
