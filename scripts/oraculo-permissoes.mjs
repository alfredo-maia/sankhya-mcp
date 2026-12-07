#!/usr/bin/env node
// Oráculo do motor de permissões (core/sankhya-perm.js) contra o próprio Sankhya. Só leitura no ERP.
//
// Dois modos:
//  ORACULO_MODO=servico (padrão): sem senha e sem criar usuário. Com a conta de serviço do gateway,
//    pergunta PermissaoAcessoSP.getXMLPermissaoAcessoFolha por usuário e por grupo
//    (core/sankhya-perm-oraculo.js). Serve para vários usuários de qualquer empresa.
//  ORACULO_MODO=login: entra no ERP como o próprio usuário e pergunta
//    PermissaoAcessoSP.getResourceAuthorization (item "C"). Prova mais direta, exige a senha.
//
// Em ambos: lê TSIUSU, TSIGPU (inclusive vencidos: quem filtra é o motor), TDDPER e a tela legada
// (mesma consulta do Sankhya, queLegacyResourceID.sql) pelo gateway, e compara tela a tela.
// SQL sem função de um banco só (vale para Oracle e SQL Server).
//
// Variáveis:
//   AGENT_TOKEN, ORACULO_PROFILE (clientId), ORACULO_GATEWAY (padrão http://127.0.0.1:3107/mcp)
//   ORACULO_USUARIOS=1519,23 ou ORACULO_AMOSTRA=n (escolhe usuários variados: por grupo principal,
//     o de mais e o de menos linhas próprias na TDDPER; ignora o SUP)
//   ORACULO_LIMITE (nº de telas), ORACULO_PARALELO (usuários ao mesmo tempo, padrão 1)
//   ORACULO_RITMO (máximo de chamadas por segundo ao serviço, padrão 1). Cada chamada passa pelo
//     gateway e gera requisições ao portal; hoje o portal regrava o api_log inteiro a cada requisição
//     (api-log.service.ts), então ~4 chamadas/s já esgotam o pool dele (07/12/2026: 40/s derrubaram
//     o portal por 16 min). Não aumente sem olhar `docker logs snkia-portal-api-1`.
//   ORACULO_SABOTAR=sobrescrita|grupos|sup: estraga de propósito os dados entregues ao motor,
//     para provar que o oráculo acusa (o esperado é haver divergências)
//   modo login: ORACULO_BASE_URL, ORACULO_CREDENCIAIS (arquivo 0600: login e senha, uma por linha)
// Saída: resumo por usuário; código 1 se houver divergência ou erro (0 com sabotagem só se acusar).
import fs from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { gruposDoUsuario, podeNaTelaDireto } from '../core/sankhya-perm.js';
import { compararUsuario } from '../core/sankhya-perm-oraculo.js';

const env = (k, d) => {
    const v = process.env[k] ?? d;
    if (v === undefined || v === '') { console.error(`defina ${k}`); process.exit(2); }
    return v;
};
const MODO = env('ORACULO_MODO', 'servico');
const EP = `${env('ORACULO_GATEWAY', 'http://127.0.0.1:3107/mcp')}?profile=${encodeURIComponent(env('ORACULO_PROFILE'))}`;
const TOKEN = env('AGENT_TOKEN').trim();
const SABOTAR = process.env.ORACULO_SABOTAR || '';
const inteiro = (x) => { const n = Number(x); if (!Number.isInteger(n) || n < 0) throw new Error(`número inválido: ${x}`); return n; };

const tr = new StreamableHTTPClientTransport(new URL(EP), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } });
const mcp = new Client({ name: 'oraculo-permissoes', version: '2.0.0' }, { capabilities: {} });
await mcp.connect(tr);
const texto = (r) => (r.content || []).map((x) => x.text).join('');
async function q(sql) {
    const t = texto(await mcp.callTool({ name: 'mge_dbexplorer_query', arguments: { sql } }));
    const j = JSON.parse(t.slice(t.indexOf('{')));
    const b = j.responseBody || j;
    if (!b.fieldsMetadata) throw new Error(`consulta falhou: ${t.slice(0, 200)}`);
    const names = b.fieldsMetadata.map((f) => f.name);
    return (b.rows || []).map((row) => Object.fromEntries(row.map((v, i) => [names[i], v])));
}
async function fim(code) {
    try { await fetch(EP, { method: 'DELETE', headers: { Authorization: `Bearer ${TOKEN}`, 'mcp-session-id': tr.sessionId } }); } catch { /* já encerrada */ }
    await mcp.close().catch(() => {});
    process.exit(code);
}

// ---- dados comuns ----
const telas = [];
for (let ini = 0; ; ini += 1000) {
    const page = await q(`SELECT IDACESSO FROM (SELECT IDACESSO, ROW_NUMBER() OVER (ORDER BY IDACESSO) RN FROM (SELECT DISTINCT IDACESSO FROM TDDPER) D) X WHERE RN > ${ini} AND RN <= ${ini + 1000}`);
    telas.push(...page.map((r) => r.IDACESSO));
    if (page.length < 1000) break;
}
const legado = {};
for (const r of await q("SELECT PCO2.VALOR RID, PROP.VALOR LEG FROM TRDCON CTR INNER JOIN TRDPCO PCO2 ON (CTR.NUCONTROLE = PCO2.NUCONTROLE AND PCO2.NOME = 'resourceID') INNER JOIN TRDPCO PROP ON (CTR.NUCONTROLE = PROP.NUCONTROLE AND PROP.NOME = 'legacyResourceID') WHERE CTR.TIPOCONTROLE = 'MN'")) {
    if (r.RID && r.LEG && !(r.RID in legado)) legado[r.RID] = r.LEG;
}

let usuarios;
if (process.env.ORACULO_USUARIOS) {
    usuarios = process.env.ORACULO_USUARIOS.split(',').map((s) => inteiro(s.trim()));
} else {
    const n = inteiro(env('ORACULO_AMOSTRA', '6'));
    const cont = await q('SELECT U.CODUSU, U.CODGRUPO, (SELECT COUNT(*) FROM TDDPER P WHERE P.CODUSU = U.CODUSU AND P.CODGRUPO = 0) LINHAS FROM TSIUSU U WHERE U.CODUSU <> 0');
    const porGrupo = new Map();
    for (const r of cont) { const g = Number(r.CODGRUPO ?? 0); if (!porGrupo.has(g)) porGrupo.set(g, []); porGrupo.get(g).push(r); }
    const escolhidos = [];
    const grupos = [...porGrupo.entries()].sort((a, b) => b[1].length - a[1].length);
    for (const [, lista] of grupos) {
        lista.sort((a, b) => Number(b.LINHAS) - Number(a.LINHAS) || Number(a.CODUSU) - Number(b.CODUSU));
        for (const r of [lista[0], lista[lista.length - 1]]) if (!escolhidos.includes(Number(r.CODUSU))) escolhidos.push(Number(r.CODUSU));
    }
    usuarios = escolhidos.slice(0, n);
}

async function carregarUsuario(codUsu) {
    const [usu] = await q(`SELECT CODUSU, CODGRUPO FROM TSIUSU WHERE CODUSU = ${codUsu}`);
    if (!usu) throw new Error(`usuário ${codUsu} não encontrado`);
    const adicionais = await q(`SELECT CODGRUPO, DATAINICIO, DATAFIM FROM TSIGPU WHERE CODUSU = ${codUsu}`);
    const grupos = gruposDoUsuario({ codGrupo: usu.CODGRUPO, adicionais, hoje: new Date() });
    const todos = [...new Set([Number(usu.CODGRUPO ?? 0), ...adicionais.map((a) => Number(a.CODGRUPO))])].filter(Number.isInteger);
    const linhas = await q(`SELECT IDACESSO, CODUSU, CODGRUPO, ACESSO FROM TDDPER WHERE (CODUSU = ${codUsu} AND CODGRUPO = 0) OR (CODUSU = 0 AND CODGRUPO IN (${todos.join(',')}))`);
    return { codUsu, grupos, linhas, legado, info: { grupoPrincipal: Number(usu.CODGRUPO ?? 0), adicionais: adicionais.length, linhasProprias: linhas.filter((l) => Number(l.CODUSU) !== 0).length } };
}

function sabotar(u) {
    if (SABOTAR === 'sobrescrita') return { ...u, linhas: u.linhas.filter((l) => Number(l.CODUSU) === 0) };
    if (SABOTAR === 'grupos') return { ...u, grupos: u.grupos.slice(0, 1).map((g) => g + 100000) };
    if (SABOTAR === 'sup') return { ...u, codUsu: 0 };
    if (SABOTAR) throw new Error(`ORACULO_SABOTAR desconhecido: ${SABOTAR}`);
    return u;
}

const lim = Number(process.env.ORACULO_LIMITE || telas.length);
const alvoTelas = telas.slice(0, lim);
console.log(`modo=${MODO} telas=${alvoTelas.length} legado=${Object.keys(legado).length} usuarios=${JSON.stringify(usuarios)}${SABOTAR ? ` SABOTAGEM=${SABOTAR}` : ''}`);

let totalDiv = 0; let totalErros = 0;
const relatorio = (codUsu, info, r) => {
    totalDiv += r.divergencias.length; totalErros += r.erros;
    console.log(`usuario ${codUsu} grupo=${info.grupoPrincipal} adicionais=${info.adicionais} linhasProprias=${info.linhasProprias} | comparadas=${r.comparadas} iguais=${r.iguais} divergentes=${r.divergencias.length} erros=${r.erros} | Sankhya libera C em ${r.liberadasSankhya}`);
    for (const d of r.divergencias.slice(0, 5)) console.log('  DIVERGE', JSON.stringify(d));
    for (const e of r.amostraErros) console.log('  ERRO', e);
};

if (MODO === 'servico') {
    const cacheGrupo = new Map();
    const intervalo = 1000 / Math.min(Math.max(Number(process.env.ORACULO_RITMO || 1), 0.5), 20);
    let proxima = 0;
    const aguardarVez = async () => {
        const agora = Date.now();
        const minha = Math.max(agora, proxima);
        proxima = minha + intervalo;
        if (minha > agora) await new Promise((ok) => setTimeout(ok, minha - agora));
    };
    const folha = async (rid, alvo) => {
        await aguardarVez();
        const attr = alvo.codGrupo !== undefined ? `codGrupo="${inteiro(alvo.codGrupo)}"` : `codUsu="${inteiro(alvo.codUsu)}"`;
        const idAcesso = String(rid).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        const payload = `<serviceRequest serviceName="PermissaoAcessoSP.getXMLPermissaoAcessoFolha"><requestBody><params idAcesso="${idAcesso}" ${attr}/></requestBody></serviceRequest>`;
        for (let tentativa = 1; ; tentativa++) {
            try {
                return texto(await mcp.callTool({ name: 'mge_generic_raw_service', arguments: { serviceName: 'PermissaoAcessoSP.getXMLPermissaoAcessoFolha', contentType: 'xml', payload, confirm: true } }));
            } catch (e) {
                if (tentativa >= 3) return `falha: ${e.message}`;
            }
        }
    };
    const fila = [...usuarios];
    const paralelo = Math.max(1, Number(process.env.ORACULO_PARALELO || 1));
    await Promise.all(Array.from({ length: paralelo }, async () => {
        for (let cu = fila.shift(); cu !== undefined; cu = fila.shift()) {
            const u = await carregarUsuario(cu);
            const r = await compararUsuario({ u, telas: alvoTelas, folha, motorU: sabotar(u), cacheGrupo });
            relatorio(cu, u.info, r);
        }
    }));
} else if (MODO === 'login') {
    if (usuarios.length !== 1) { console.error('modo login: informe um usuário em ORACULO_USUARIOS'); await fim(2); }
    const u = await carregarUsuario(usuarios[0]);
    const BASE = env('ORACULO_BASE_URL').replace(/\/+$/, '');
    const CRED = env('ORACULO_CREDENCIAIS').replace(/^~(?=\/)/, process.env.HOME);
    const [U, P] = fs.readFileSync(CRED, 'utf8').split('\n');
    const lr = await fetch(`${BASE}/mge/service.sbr?outputType=json&serviceName=MobileLoginSP.login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        body: JSON.stringify({ serviceName: 'MobileLoginSP.login', requestBody: { NOMUSU: { $: U }, INTERNO: { $: P } } }),
    });
    const S = (await lr.json())?.responseBody?.jsessionid?.$;
    if (!S) { console.error('login do usuário falhou'); await fim(1); }
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const motorU = sabotar(u);
    const r = { comparadas: 0, iguais: 0, erros: 0, liberadasSankhya: 0, divergencias: [], amostraErros: [] };
    for (const rid of alvoTelas) {
        const body = `<serviceRequest serviceName="PermissaoAcessoSP.getResourceAuthorization"><requestBody><resource id="${esc(rid)}"/></requestBody></serviceRequest>`;
        const t = await (await fetch(`${BASE}/mge/service.sbr?serviceName=PermissaoAcessoSP.getResourceAuthorization&mgeSession=${S}`, {
            method: 'POST', headers: { Cookie: `JSESSIONID=${S}`, 'Content-Type': 'text/xml;charset=UTF-8' }, body,
        })).text();
        const m = /<item[^>]*name="C"[^>]*status="(true|false)"/.exec(t) || /<item[^>]*status="(true|false)"[^>]*name="C"/.exec(t);
        let c;
        if (m) c = m[1] === 'true';
        else if (/<authorization\b/.test(t)) c = false; // sem definição de acesso: o Sankhya só devolve G/O
        else { r.erros++; if (r.amostraErros.length < 5) r.amostraErros.push(`${rid}: ${t.replace(/\s+/g, ' ').slice(0, 120)}`); continue; }
        const motor = podeNaTelaDireto(rid, motorU, 'C');
        r.comparadas++; if (c) r.liberadasSankhya++;
        if (motor === c) r.iguais++; else r.divergencias.push({ rid, tipo: 'decisao', sankhya: c, motor });
    }
    await fetch(`${BASE}/mge/service.sbr?serviceName=MobileLoginSP.logout&outputType=json&mgeSession=${S}`, {
        method: 'POST', headers: { Cookie: `JSESSIONID=${S}`, 'Content-Type': 'application/json' }, body: '{"serviceName":"MobileLoginSP.logout","requestBody":{}}',
    }).catch(() => {});
    relatorio(usuarios[0], u.info, r);
} else {
    console.error(`ORACULO_MODO desconhecido: ${MODO}`); await fim(2);
}

console.log(`TOTAL divergentes=${totalDiv} erros=${totalErros}`);
if (SABOTAR) await fim(totalDiv > 0 && totalErros === 0 ? 0 : 1); // sabotagem tem que ser acusada
await fim(totalDiv || totalErros ? 1 : 0);
