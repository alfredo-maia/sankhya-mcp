// Sem cliente selecionado, a recusa já traz o que falta para escolher; nada é escolhido sozinho (docs/specs/193-cliente-ausente.md).
// Uso: node tests/cliente-ausente.test.js [recusa|nome|consulta|trava]. Sobe o gateway inteiro com um portal falso.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startFakePortal } from './fake-portal.js';
import { GUIAS } from '../core/guias.js';

const TOKEN = 'smcp_cliente-ausente-test-only', CANAL = 'smcp_cliente-ausente-canal-test-only';
const erp = { baseUrl: 'http://127.0.0.1:9/mge', databaseType: 'oracle' };
const state = {
    clients: {
        'id-prod': { name: 'Loja', environment: 'producao', ...erp }, 'id-homolog': { name: 'Loja', environment: 'homologacao', ...erp },
        'id-nota': { name: 'Nota', environment: 'producao', ...erp }, 'id-alheio': { name: 'Empresa Alheia', environment: 'producao', ...erp },
    },
    tokens: { [TOKEN]: { 'id-prod': 'write', 'id-homolog': 'read', 'id-nota': 'write' }, [CANAL]: { 'id-prod': 'read', 'id-nota': 'read' } },
    allowedTools: { [CANAL]: ['mge_dbexplorer_query', 'mge_crud_find', 'sankhya_selecionar_cliente'] },
};
const portal = await startFakePortal(state);
const probe = createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const gateway = spawn(process.execPath, ['http-server.js'], { stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, ...portal.env, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_HTTP_HOST: '127.0.0.1', SANKHYA_HTTP_PORT: String(port) } });
let stderr = '';
gateway.stderr.on('data', (c) => { stderr += c; });

const abertos = [];
async function sessao(token = TOKEN) {
    const c = new Client({ name: 'cliente-ausente-test', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    abertos.push(c);
    return async (name, args = {}) => {
        const r = await c.callTool({ name, arguments: args });
        return { erro: r.isError === true, texto: r.content.map((x) => x.text || '').join('\n') };
    };
}
const SQL = { sql: 'SELECT 1 FROM DUAL' };
const auditadas = () => portal.calls.filter((c) => c.path === '/internal/tool-call').map((c) => c.dto);
function trazLista(texto) {
    assert.match(texto, /Loja — producao · acesso write · id=id-prod ⚠PROD/);
    assert.match(texto, /Loja — homologacao · acesso read · id=id-homolog/);
    assert.match(texto, /Nota — producao/);
    assert.doesNotMatch(texto, /Alheia|id-alheio/, 'só os clientes liberados');
}

const provas = {
    async recusa() {
        const chamar = await sessao();
        const r = await chamar('mge_dbexplorer_query', SQL);
        assert.equal(r.erro, true);
        assert.match(r.texto, /nenhum cliente selecionado/);
        trazLista(r.texto);
        assert.match(r.texto, /pergunte à pessoa/);
        // A concessão tirada no meio da sessão não aparece: a lista é lida na hora.
        const antes = state.tokens[TOKEN];
        state.tokens[TOKEN] = { 'id-prod': 'write', 'id-homolog': 'read' };
        assert.doesNotMatch((await chamar('mge_dbexplorer_query', SQL)).texto, /Nota/);
        state.tokens[TOKEN] = antes;
        // O mesmo vale na gravação com nome errado, já com cliente ativo.
        const grava = await sessao();
        await grava('sankhya_selecionar_cliente', { cliente: 'id-prod' });
        state.tokens[TOKEN] = { 'id-prod': 'write', 'id-homolog': 'read' };
        const errada = await grava('mge_dmexe', { sql: 'UPDATE AD_X SET A = 1', cliente: 'Outro nome' });
        assert.match(errada.texto, /escrita: cliente "Outro nome" não encontrado/);
        assert.match(errada.texto, /id=id-homolog/);
        assert.doesNotMatch(errada.texto, /Nota/, 'concessão retirada não aparece');
        // Perdeu a concessão do cliente ativo: a gravação diz isso e não acontece.
        state.tokens[TOKEN] = { 'id-homolog': 'read' };
        assert.match((await grava('mge_dmexe', { sql: 'UPDATE AD_X SET A = 1', cliente: 'id-prod' })).texto, /concessão para Loja não existe mais/);
        state.tokens[TOKEN] = antes;
        // A auditoria registra a recusa sem copiar a lista de empresas.
        await chamar('sankhya_selecionar_cliente', { cliente: 'Errado' });
        await chamar('sankhya_selecionar_cliente', { cliente: 'Nota' });
        await chamar('mge_dmexe', { sql: 'UPDATE AD_X SET A = 1', cliente: 'Errado' });
        const recusas = () => auditadas().filter((d) => d.outcome === 'recusa' && !/Outro nome|não existe mais/.test(d.detail));
        for (let i = 0; i < 100 && recusas().length < 4; i++) await new Promise((ok) => setTimeout(ok, 20));
        assert.deepEqual(recusas().map((d) => d.detail.match(/nenhum cliente selecionado|escrita: cliente "Errado" não encontrado|cliente "Errado" não encontrado/)?.[0]).sort(),
            ['cliente "Errado" não encontrado', 'escrita: cliente "Errado" não encontrado', 'nenhum cliente selecionado', 'nenhum cliente selecionado']);
        for (const d of recusas()) assert.doesNotMatch(d.detail, /id-prod|Loja|Nota/);
        // Canal com lista fechada, sem a ferramenta de listar: a recusa não entrega o que ela esconderia.
        const canal = await (await sessao(CANAL))('mge_crud_find', { entityName: 'Produto' });
        assert.equal(canal.erro, true);
        assert.doesNotMatch(canal.texto, /id-prod|Nota —/);
    },
    async nome() {
        const chamar = await sessao();
        for (const cliente of ['Loja', 'Lojinha', '']) {
            const r = await chamar('sankhya_selecionar_cliente', { cliente });
            assert.equal(r.erro, true, cliente);
            assert.match(r.texto, { Loja: /ambíguo/, Lojinha: /não encontrado/, '': /informe o cliente/ }[cliente]);
            assert.match(r.texto, /Loja — producao · acesso write · id=id-prod/, cliente);
            assert.match(r.texto, /Loja — homologacao · acesso read · id=id-homolog/, cliente);
        }
        assert.doesNotMatch((await chamar('sankhya_selecionar_cliente', { cliente: 'Loja' })).texto, /Nota —/, 'ambíguo mostra só os de mesmo nome');
        const ok = await chamar('sankhya_selecionar_cliente', { cliente: 'id-homolog' });
        assert.equal(ok.erro, false, ok.texto);
        assert.match(ok.texto, /Cliente ativo: Loja — HOMOLOGACAO/);
    },
    async consulta() {
        const chamar = await sessao();
        const estado = await chamar('mge_session_status');
        assert.equal(estado.erro, false, estado.texto);
        assert.match(estado.texto, /nenhum cliente selecionado/);
        assert.match(estado.texto, /ERP não foi consultado/);
        trazLista(estado.texto);
        for (const tema of ['campos', 'telas']) {
            const guia = await chamar('mge_guia', { tema });
            assert.equal(guia.erro, false, guia.texto);
            assert.ok(guia.texto.startsWith(GUIAS[tema]), `o guia entregue é o de ${tema}, inteiro`); // pode vir uma DICA_MCP depois
        }
        assert.match((await chamar('mge_guia')).texto, /^# Guias do MCP Sankhya/);
        // Com cliente escolhido, o estado volta a vir do ERP (aqui fora do ar de propósito).
        await chamar('sankhya_selecionar_cliente', { cliente: 'id-homolog' });
        const comCliente = await chamar('mge_session_status');
        assert.doesNotMatch(comCliente.texto, /ERP não foi consultado|nenhum cliente/);
        assert.match(comCliente.texto, /Loja/);
    },
    async trava() {
        const chamar = await sessao();
        await chamar('mge_session_status');
        await chamar('mge_guia', {});
        await chamar('mge_dbexplorer_query', SQL);
        // Nada do que veio antes escolheu um cliente.
        assert.match((await chamar('sankhya_listar_clientes')).texto, /^Nenhum cliente selecionado/);
        for (const cliente of [undefined, 'id-prod']) {
            const r = await chamar('mge_dmexe', { sql: 'UPDATE AD_X SET A = 1', confirm: true, ...(cliente ? { cliente } : {}) });
            assert.equal(r.erro, true);
            assert.match(r.texto, /nenhum cliente selecionado/);
        }
        await chamar('sankhya_selecionar_cliente', { cliente: 'id-nota' });
        const outro = await chamar('mge_dmexe', { sql: 'UPDATE AD_X SET A = 1', confirm: true, cliente: 'id-prod' });
        assert.equal(outro.erro, true);
        assert.match(outro.texto, /alvo da escrita \(Loja\) ≠ sessão ativa \(Nota\)/);
    },
};

const pedida = process.argv[2];
if (pedida && !provas[pedida]) throw new Error(`Prova desconhecida: ${pedida}`);
let falhas = 0;
try {
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Gateway startup timeout: ' + stderr)), 10000);
        gateway.once('exit', (code) => { clearTimeout(timer); reject(new Error('Gateway exited: ' + code + stderr)); });
        gateway.stderr.on('data', () => { if (stderr.includes('gateway rodando')) { clearTimeout(timer); resolve(); } });
    });
    for (const nome of pedida ? [pedida] : Object.keys(provas)) {
        try { await provas[nome](); console.log(`ok - ${nome}`); } catch (e) { falhas++; console.error(`FALHOU - ${nome}: ${e.message.slice(0, 700)}`); }
    }
} finally {
    for (const c of abertos) await c.close().catch(() => {});
    if (gateway.exitCode === null) {
        const saiu = once(gateway, 'exit');
        gateway.kill('SIGTERM');
        await saiu;
    }
    await portal.close();
    for (const t of [TOKEN, CANAL]) {
        for (const id of Object.keys(state.clients)) {
            for (const acesso of ['read', 'write']) {
                rmSync(path.join(homedir(), '.cache', 'sankhya-agent-env', createHash('sha256').update(`${t}\0${id}\0${acesso}`).digest('hex')), { recursive: true, force: true });
            }
        }
    }
}
process.exitCode = falhas ? 1 : 0;
