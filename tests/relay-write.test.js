// Sem ERP: roteamento de escrita de dicionário (Campo) pelo relay interno
// (McpRelayAction OPERACAO=SAVE_RECORD) vs saveRecord direto. Nenhuma gravação real.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'relay-write-test-'));
Object.assign(process.env, {
    INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '',
    SANKHYA_TARGET: 'SOCIAL', SANKHYA_MGE_PASS: 'test-only', SANKHYA_ALLOW_WRITE: 'true',
    SANKHYA_LOG_PATH: path.join(dir, 'audit.log'), SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'),
    SANKHYA_BASE_URL: 'http://127.0.0.1:9', SANKHYA_DB_TYPE: 'oracle',
    SANKHYA_RELAY_ACTION_ID: '777', SANKHYA_RELAY_MASTER_ENTITY: 'DMEXE',
});
// Sessão fixa para não exigir login no mock.
writeFileSync(process.env.SANKHYA_COOKIES_PATH, JSON.stringify([{ name: 'JSESSIONID', value: 'SESSAOTESTE', path: '/mge' }]));

const { default: dd } = await import('../tools/dicionario-dados.js');
const tool = (n) => dd.find(t => t.definition.name === n);

const { default: axios } = await import('axios');
const original = axios.post;
let posts = [];
const relayOk = { data: { status: '1', statusMessage: 'DM_MCP_RELAY_V1:' + JSON.stringify({
    protocol: 1, operation: 'SAVE_RECORD', ok: true, saved: true,
    responseBody: '<serviceResponse status="1"><responseBody><entities total="1"><entity><NUCAMPO>555</NUCAMPO></entity></entities></responseBody></serviceResponse>',
}) } };
const directSaveOk = { data: { status: '1', responseBody: { entities: { total: '1', entity: { NUCAMPO: { $: '999' } } } } } };

function mock(onServiceName) {
    posts = [];
    axios.post = async (url, body) => {
        const name = /serviceName=([^&]+)/.exec(String(url))?.[1] || '';
        posts.push({ name, body, url: String(url) });
        if (name.includes('MobileLoginSP.login')) return { data: { status: '1', responseBody: { jsessionid: { $: 'SESSAOTESTE' } } } };
        return onServiceName(name, body);
    };
}

// ── 1) strategy=relay → criar_campo dispara ActionButtonsSP.executeJava com SAVE_RECORD ──
process.env.SANKHYA_WRITE_STRATEGY = 'relay';
mock((name) => name.includes('ActionButtonsSP.executeJava') ? relayOk
    : (() => { throw new Error('não deveria chamar ' + name + ' no modo relay'); })());
let r = await tool('mge_dd_criar_campo').handler({ nomeTabela: 'AD_TGSPIXLOG', nomeCampo: 'QTD_CONSULTA_EXP', descricao: 'Qtd. Consulta Expirada', tipoCampo: 'I', pesquisavel: false, confirm: true });
assert.ok(!r.isError, 'relay deveria gravar com sucesso: ' + r.content[0].text);
const relayCall = posts.find(p => p.name.includes('ActionButtonsSP.executeJava'));
assert.ok(relayCall, 'esperava chamada ao relay');
const params = relayCall.body.requestBody.javaCall.params.param;
const byName = Object.fromEntries(params.map(p => [p.paramName, p.$]));
assert.equal(byName.OPERACAO, 'SAVE_RECORD');
assert.equal(byName.ENTITY, 'Campo');
assert.match(byName.DATASET, /rootEntity="Campo"/);
assert.match(byName.DATASET, /QTD_CONSULTA_EXP/);
assert.ok(!posts.some(p => p.name.includes('CRUDServiceProvider.saveRecord')), 'não pode gravar direto no modo relay');
// sem SANKHYA_RELAY_RESOURCE_ID, vai o resourceID da tela adicional da instância:
// é com ele que o ERP confere a liberação do botão na TDDPER (sem ele, só o SUP passa)
assert.match(relayCall.url, /[?&]resourceID=br\.com\.sankhya\.menu\.adicional\.DMEXE(&|$)/);
{
    const { relayDefaultResource } = await import('../core/relay.js');
    assert.equal(relayDefaultResource('DMEXE'), 'br.com.sankhya.menu.adicional.DMEXE');
    assert.equal(relayDefaultResource('a.b&x=1'), null);
    assert.equal(relayDefaultResource(''), null);
}

// ── 2) relay recusa (saved=false) → erro informativo, sem repetir ──
mock((name) => name.includes('ActionButtonsSP.executeJava')
    ? { data: { status: '1', statusMessage: 'DM_MCP_RELAY_V1:' + JSON.stringify({ protocol: 1, operation: 'SAVE_RECORD', ok: true, saved: false, serviceStatus: '0', serviceMessage: 'Erro interno. Não autorizado.' }) } }
    : (() => { throw new Error('inesperado ' + name); })());
r = await tool('mge_dd_criar_campo').handler({ nomeTabela: 'AD_TGSPIXLOG', nomeCampo: 'QTD_CONSULTA_EXP', descricao: 'x', tipoCampo: 'I', confirm: true });
assert.ok(r.isError, 'recusa do serviço deve virar isError');
assert.match(r.content[0].text, /autorizad/i);
// a ação respondeu (status 1): mesmo com "Não autorizado" no texto, nada de repetir a gravação
assert.equal(posts.filter(p => p.name.includes('ActionButtonsSP.executeJava')).length, 1, 'erro da ação não pode repetir o SAVE_RECORD');

// ── 2b) sessão recusada (status 3 "Não autorizado.") → renova a sessão e repete uma vez ──
// Caso real (NOVA/Social, 18/12): a primeira chamada depois de horas parada voltava status 3,
// o relay não renovava a sessão e a consulta caía no caminho direto.
{
    let n = 0;
    mock((name) => {
        if (!name.includes('ActionButtonsSP.executeJava')) throw new Error('inesperado ' + name);
        return ++n === 1 ? { data: { status: '3', statusMessage: 'Não autorizado.' } } : relayOk;
    });
    r = await tool('mge_dd_criar_campo').handler({ nomeTabela: 'AD_TGSPIXLOG', nomeCampo: 'QTD_CONSULTA_EXP', descricao: 'x', tipoCampo: 'I', confirm: true });
    assert.ok(!r.isError, 'depois de renovar a sessão o relay deveria gravar: ' + r.content[0].text);
    assert.equal(n, 2, 'status 3 repete uma única vez');
    assert.ok(posts.some(p => p.name.includes('MobileLoginSP.login')), 'esperava novo login antes de repetir');
}

// ── 3) strategy=direct → ignora relay e grava direto ──
process.env.SANKHYA_WRITE_STRATEGY = 'direct';
mock((name) => name.includes('CRUDServiceProvider.saveRecord') ? directSaveOk
    : (() => { throw new Error('modo direct não deveria chamar ' + name); })());
r = await tool('mge_dd_criar_campo').handler({ nomeTabela: 'AD_TGSPIXLOG', nomeCampo: 'QTD_CONSULTA_EXP', descricao: 'x', tipoCampo: 'I', confirm: true });
assert.ok(!r.isError, 'direct deveria gravar: ' + r.content[0].text);
assert.ok(posts.some(p => p.name.includes('CRUDServiceProvider.saveRecord')), 'esperava saveRecord direto');
assert.ok(!posts.some(p => p.name.includes('ActionButtonsSP.executeJava')), 'direct não usa relay');

// ── 4) dry-run nunca chama o ERP (independe da estratégia) ──
process.env.SANKHYA_WRITE_STRATEGY = 'relay';
mock(() => { throw new Error('dry-run não pode chamar o ERP'); });
r = await tool('mge_dd_criar_campo').handler({ nomeTabela: 'AD_TGSPIXLOG', nomeCampo: 'QTD_CONSULTA_EXP', descricao: 'x', tipoCampo: 'I' });
const j = JSON.parse(r.content[0].text);
assert.equal(j.dryRun, true);
assert.equal(posts.length, 0);

axios.post = original;
console.log('relay-write.test.js OK');
