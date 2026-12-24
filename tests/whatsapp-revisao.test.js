// Memória que aprende: revisão ao fim da conversa e sugestão de salvar o relatório repetido.
// Tenta quebrar: revisar cedo, misturar pessoas, reaprender depois do /esquecer, gravar depois de a
// pessoa voltar, repetir para sempre quando falha, texto da conversa no estado ou no log.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assinaturaDe, ferramentasUsadas } from '../whatsapp/src/claude.js';
import { createCompanyAssistant } from '../whatsapp/src/company.js';

const MIN = 60_000; const DIA = 24 * 60 * MIN; const A = '556291230001'; const B = '556291230004'; let seq = 0;
const msg = (de, t) => ({ event: 'messages.upsert', data: { key: { id: `M${++seq}`, fromMe: false, remoteJid: `${de}@s.whatsapp.net` }, message: { conversation: t } } });
const ehRevisao = (args) => args.includes('--fork-session');
function montar({ memoria: ligada = true, revisao = async () => ({ result: 'NADA' }), dataDir = mkdtempSync(path.join(tmpdir(), 'wa-rev-')), ferramentas, revisarMs = 0 } = {}) {
    const t = { agora: Date.UTC(2026, 11, 1, 12), sent: [], mem: [], logs: [], revisoes: [], conversas: 0, dataDir };
    const op = (nome, r) => async (q) => { t.mem.push({ op: nome, ...q }); return r; };
    t.a = createCompanyAssistant({ instance: 'snkia-n-556299990000', phone: '556299990000', empresas: [{}] }, {
        evolution: { sendText: async (i, to, x) => { t.sent.push(x); return { key: { id: `R${t.sent.length}` } }; }, presence: async () => ({}) },
        runClaude: async (args, o) => { if (ehRevisao(args)) { t.revisoes.push(args); return revisao(args, o, t); }
            t.conversas++; return { result: 'Total SEGREDO 10', session_id: args.includes('--resume') ? args[args.indexOf('--resume') + 1] : `S${t.conversas}`, ferramentas }; },
        sender: async (q) => ({ state: 'ok', token: `smcp_${q.phone}`, clientId: 'emp-z', empresa: 'Z', maxPerDay: 99, memoria: ligada, graficos: true }),
        memoria: { ler: op('ler', { ativa: true, itens: [{ id: 'a1', texto: 'Vendas = TOP 55' }], usados: 15, limite: 2200 }), lembrar: op('lembrar', { gravada: true }), substituir: op('substituir', { substituida: true }), esquecer: op('esquecer', { apagadas: 1 }), esquecerItem: op('esquecerItem', { apagada: true }) },
        log: (m, x) => t.logs.push([m, x]), dataDir, mcpUrl: 'u', now: () => t.agora, revisarMs });
    t.diz = async (de, x) => { t.agora += MIN; await t.a.onEvent(msg(de, x)); };
    t.gravou = () => t.mem.filter((x) => !['ler', 'esquecer'].includes(x.op));
    t.estado = (de) => t.a.people.get([...t.a.people.keys()].find((k) => k.endsWith(de.slice(-8)))).state;
    return t;
}

// 1) só depois de 30 min, uma vez, na sessão certa, sem ferramentas; grava com a empresa da conversa
{
    const t = montar({ revisao: async () => ({ result: 'texto solto\n<substituir id="a1">Vendas = TOPs 55 e 97</substituir>\n<lembrar>Exclui a empresa 3</lembrar>' }) });
    await t.diz(A, 'vendas'); await t.diz(A, 'não, sem a empresa 3');
    t.agora += 29 * MIN; await t.a.revisarConversas(); assert.equal(t.revisoes.length, 0, 'cedo demais');
    const enviadas = t.sent.length; t.agora += 2 * MIN; await t.a.revisarConversas();
    const args = t.revisoes[0]; assert.equal(args[args.indexOf('--resume') + 1], 'S1'); assert.equal(args[args.indexOf('--tools') + 1], '');
    for (const x of ['--no-session-persistence', '--strict-mcp-config']) assert.ok(args.includes(x)); assert.ok(!args.includes('--mcp-config') && !args.includes('--allowedTools'));
    assert.deepEqual(t.gravou().map((x) => [x.op, x.phone, x.empresa]), [['substituir', A, 'emp-z'], ['lembrar', A, 'emp-z']]);
    assert.equal(t.sent.length, enviadas, 'nada vai para a pessoa');
    t.agora += 5 * MIN; await t.a.revisarConversas(); assert.equal(t.revisoes.length, 1, 'não repete');
    assert.ok(!JSON.stringify(t.logs).includes('empresa 3'));
}
// 2) uma resposta só, ou memória desligada: não gasta IA
{
    const t = montar(); await t.diz(A, 'oi'); t.agora += 40 * MIN; await t.a.revisarConversas(); assert.equal(t.revisoes.length, 0); assert.equal(t.estado(A).revisar, null);
    const d = montar({ memoria: false }); await d.diz(A, 'a'); await d.diz(A, 'b'); d.agora += 40 * MIN; await d.a.revisarConversas(); assert.equal(d.revisoes.length, 0); assert.ok(!d.estado(A).revisar);
}
// 3) a pessoa volta no meio: a revisão para e nada é gravado; a resposta sai
{
    const t = montar({ revisao: (args, { signal }) => new Promise((ok, no) => signal.addEventListener('abort', () => no(new Error('interrompida')))) });
    await t.diz(A, 'a'); await t.diz(A, 'b'); t.agora += 31 * MIN;
    const rev = t.a.revisarConversas(); await new Promise((r) => setTimeout(r, 10)); assert.equal(t.revisoes.length, 1);
    await t.diz(A, 'voltei'); await rev; assert.equal(t.gravou().length, 0); assert.equal(t.conversas, 3);
    assert.equal(t.estado(A).revisar.sessionId, 'S3', 'a conversa nova não foi apagada pela revisão antiga');
}
// 4) /esquecer: a conversa apagada não ensina de novo, nem continuando a falar
{
    const t = montar(); await t.diz(A, 'a'); await t.diz(A, 'b'); await t.diz(A, '/esquecer'); t.agora += 31 * MIN; await t.a.revisarConversas(); assert.equal(t.revisoes.length, 0);
    await t.diz(A, 'c'); assert.equal(t.estado(A).sessionId, 'S3', 'sessão nova');
}
// 5) falha: tenta duas vezes e desiste; conversa velha é descartada; /novo revisa logo
{
    const t = montar({ revisao: async () => { throw new Error('fora'); } }); await t.diz(A, 'a'); await t.diz(A, 'b'); t.agora += 31 * MIN;
    for (let i = 0; i < 5; i++) await t.a.revisarConversas(); assert.equal(t.revisoes.length, 2);
    const v = montar(); await v.diz(A, 'a'); await v.diz(A, 'b'); v.agora += 2 * DIA; await v.a.revisarConversas(); assert.equal(v.revisoes.length, 0);
    const n = montar(); await n.diz(A, 'a'); await n.diz(A, 'b'); await n.diz(A, '/novo'); await n.a.revisarConversas(); assert.equal(n.revisoes.length, 1);
}
// 6) duas pessoas: uma revisão por vez, cada uma com o seu telefone; reinício do serviço não perde a fila
{
    const dataDir = mkdtempSync(path.join(tmpdir(), 'wa-rev-')); const t = montar({ dataDir });
    for (const p of [A, B]) { await t.diz(p, 'a'); await t.diz(p, 'b'); }
    const novo = montar({ dataDir, revisarMs: 3_600_000 }); novo.agora = t.agora + 31 * MIN;
    await novo.a.revisarConversas(); assert.equal(novo.revisoes.length, 1); await novo.a.revisarConversas();
    assert.deepEqual(novo.mem.map((x) => x.phone).sort(), [A, B]); novo.a.close();
    const disco = readFileSync(path.join(dataDir, 'snkia-n-556299990000', [...t.a.people.keys()][0], 'state.json'), 'utf8'); assert.ok(!disco.includes('SEGREDO'));
}
// 7) mesma assinatura com outras datas; outra com outro filtro; nunca o conteúdo
const rel = (x = {}) => ({ rootEntity: 'CabecalhoNota', agruparPor: ['CODVEND'], somar: ['VLRNOTA'], criteriaExpression: "this.CODTIPOPER IN (55,97) AND this.DTNEG >= ?", parameters: [{ type: 'D', value: '01/11/2026' }], ...x });
{
    const h = assinaturaDe(rel());
    assert.equal(assinaturaDe(rel({ parameters: [{ type: 'D', value: '01/12/2026' }], formato: 'pdf' })), h);
    assert.equal(assinaturaDe(rel({ criteriaExpression: "this.DTNEG >= ? AND this.CODTIPOPER IN (55, 97)" })), h);
    for (const x of [{ criteriaExpression: 'this.CODTIPOPER IN (55) AND this.DTNEG >= ?' }, { agruparPor: ['CODPARC'] }, { parameters: [{ type: 'I', value: 3 }] }]) assert.notEqual(assinaturaDe(rel(x)), h);
    assert.equal(typeof assinaturaDe(undefined), 'string');
    const l = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: '1', name: 'mcp__sankhya__mge_crud_resumir', input: rel() }] } });
    assert.deepEqual(ferramentasUsadas(l), [{ nome: 'mge_crud_resumir', assinatura: h }]);
}
// 8) sugere salvar no terceiro dia diferente, uma vez só; no mesmo dia não conta
{
    const t = montar({ ferramentas: [{ nome: 'mge_crud_resumir', assinatura: 'h1' }] }); const sugeriu = () => /com frequência/.test(t.sent.at(-1));
    for (let i = 0; i < 4; i++) await t.diz(A, `rel ${i}`); assert.ok(!sugeriu());
    t.agora += DIA; await t.diz(A, 'rel'); assert.ok(!sugeriu());
    t.agora += DIA; await t.diz(B, 'rel'); assert.ok(!sugeriu(), 'a contagem é de cada pessoa');
    await t.diz(A, 'rel'); assert.ok(sugeriu()); assert.match(t.sent.at(-1), /com frequência.*responda \*1\*/);
    t.agora += DIA; await t.diz(A, 'rel'); assert.ok(!sugeriu(), 'não insiste');
}
console.log('whatsapp-revisao: ok');
