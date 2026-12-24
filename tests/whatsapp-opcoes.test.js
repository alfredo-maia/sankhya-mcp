// Opções no fim da resposta: quem oferece é o serviço; a escolha volta por número ou toque na lista.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MENU_VENCIDO, enviarComMenu, extrairOpcoes, menuEmLista, menuEmTexto, montarMenu, resolverEscolha } from '../whatsapp/src/opcoes.js';
import { ferramentasUsadas, resultadoDoClaude, systemPrompt } from '../whatsapp/src/claude.js';
import { classifyIncoming } from '../whatsapp/src/filter.js';
import { createCompanyAssistant } from '../whatsapp/src/company.js';
import { createAssistant, SESSION_TTL_MS } from '../whatsapp/src/assistant.js';

const RESUMO = [{ nome: 'mge_crud_resumir' }];
const chaves = (m) => m?.itens.map((x) => x.chave) ?? null;
const base = { modelo: null, texto: '', graficos: true };

// 1) marca da IA: sai do texto, limpa, sem repetir; menos de 2 itens não vira menu
{
    const r = extrairOpcoes('Achei 2 clientes.\n\n<opcoes pergunta="Qual cliente?">*ACME* | ACME | Beta <b>\n</opcoes>');
    assert.equal(r.limpo, 'Achei 2 clientes.');
    assert.deepEqual(r.modelo, { pergunta: 'Qual cliente?', itens: ['ACME', 'Beta b'] });
    assert.equal(extrairOpcoes('x <opcoes>Só um</opcoes>').modelo, null);
    assert.equal(extrairOpcoes('texto <opcoes>A | B').limpo, 'texto A | B', 'marca aberta não aparece');
    assert.equal(extrairOpcoes(`<opcoes>${Array.from({ length: 30 }, (_, i) => `i${i}`).join('|')}</opcoes>`).modelo.itens.length, 10);
}
// 2) ferramentas usadas: a que falhou não conta; os argumentos não saem
{
    const l = (o) => JSON.stringify(o);
    const out = [l({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'mcp__sankhya__mge_crud_resumir', input: { criteriaExpression: 'segredo' } }, { type: 'tool_use', id: 'b', name: 'mcp__sankhya__mge_relatorio_gerar', input: { formato: 'pdf' } }] } }),
        l({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', is_error: true }, { type: 'tool_result', tool_use_id: 'b' }] } }), '{cortada "tool_use"', l({ type: 'result', result: 'ok', session_id: 's' })].join('\n');
    assert.deepEqual(ferramentasUsadas(out), [{ nome: 'mge_relatorio_gerar', formato: 'pdf' }]);
    assert.deepEqual(resultadoDoClaude(out).ferramentas, [{ nome: 'mge_relatorio_gerar', formato: 'pdf' }]);
}
// 3) o que oferecer
{
    assert.deepEqual(chaves(montarMenu({}, { ...base, ferramentas: RESUMO })), ['grafico', 'pdf', 'salvar']);
    assert.deepEqual(chaves(montarMenu({}, { ...base, ferramentas: RESUMO, graficos: false })), ['salvar'], 'empresa sem gráficos');
    assert.deepEqual(chaves(montarMenu({}, { ...base, ferramentas: [{ nome: 'mge_relatorio_gerar' }] })), ['pdf', 'salvar'], 'já saiu em imagem');
    assert.deepEqual(chaves(montarMenu({}, { ...base, ferramentas: [...RESUMO, { nome: 'sankhya_receita_ler' }] })), ['grafico', 'pdf'], 'já está salvo');
    assert.equal(montarMenu({}, { ...base, ferramentas: [{ nome: 'mge_crud_find' }] }), null, 'consulta simples');
    assert.equal(montarMenu({}, { ...base, ferramentas: undefined, texto: 'Oi, tudo bem?' }), null);
    assert.ok(montarMenu({}, { ...base, ferramentas: undefined, texto: '1. *A* — R$ 1\n2. *B* — R$ 2\n3. *C* — R$ 3' }), 'provedor reserva não informa as ferramentas');
}
// 4) sequência: escolheu gráfico → sobra PDF e salvar → escolheu salvar → sobra PDF
{
    const st = {}; const dentroDaSessao = true;
    montarMenu(st, { ...base, ferramentas: RESUMO });
    let e = resolverEscolha(st, { text: ' 1. ', dentroDaSessao }); assert.equal(e.chave, 'grafico');
    assert.deepEqual(chaves(montarMenu(st, { ...base, ferramentas: [{ nome: 'mge_relatorio_gerar', formato: 'imagem' }], escolha: e })), ['pdf', 'salvar']);
    e = resolverEscolha(st, { text: '2', dentroDaSessao }); assert.equal(e.chave, 'salvar'); assert.match(e.prompt, /^Sim, salve/);
    assert.deepEqual(chaves(montarMenu(st, { ...base, ferramentas: [{ nome: 'sankhya_receita_salvar' }], escolha: e })), ['pdf']);
    assert.equal(menuEmTexto(st.menu), 'Para receber em pdf, responda *1*.'.replace('pdf', 'PDF'));
    // número fora do menu, texto comum e menu vencido seguem como pergunta
    assert.equal(resolverEscolha(st, { text: '7', dentroDaSessao }), null);
    assert.equal(resolverEscolha(st, { text: '1 nota', dentroDaSessao }), null);
    assert.equal(resolverEscolha(st, { text: '1', dentroDaSessao: false }), null);
}
// 5) dois relatórios sem usar o menu: para de oferecer; usar volta a contar do zero
{
    const st = {}; const m = () => montarMenu(st, { ...base, ferramentas: RESUMO });
    assert.ok(m()); assert.ok(m()); assert.equal(m(), null); assert.equal(m(), null);
}
// 6) lista nativa: corpo, toque e menu antigo; falha no envio cai para texto
{
    const st = {}; const menu = montarMenu(st, { ...base, modelo: { pergunta: 'Qual?', itens: ['I G DE AQUINO TRANSPORTES LTDA', 'Beta'] } });
    const lista = menuEmLista(menu); const rows = lista.sections[0].rows;
    assert.ok(rows.every((x) => x.title.length <= 24)); assert.equal(rows[0].description, 'I G DE AQUINO TRANSPORTES LTDA');
    const ev = { event: 'messages.upsert', data: { key: { id: 'L1', fromMe: false, remoteJid: '556291230001@s.whatsapp.net' }, message: { listResponseMessage: { title: rows[1].title, singleSelectReply: { selectedRowId: rows[1].rowId } } } } };
    const r = classifyIncoming(ev); assert.equal(r.linha, rows[1].rowId);
    assert.deepEqual(resolverEscolha(st, { ...r, dentroDaSessao: true }), { prompt: 'Escolhi: Beta', chave: undefined });
    assert.deepEqual(resolverEscolha(st, { linha: 'op-00000000-1', dentroDaSessao: true }), { vencido: true });
    const saiu = []; const p = { menu, texto: 'R', modo: 'lista', enviar: async (t) => saiu.push(t), enviarTexto: async (t) => saiu.push(t) };
    await enviarComMenu({ ...p, enviarLista: async () => { throw new Error('400'); } });
    assert.equal(saiu[0], 'R'); assert.match(saiu[1], /1\. I G DE AQUINO/);
    saiu.length = 0; await enviarComMenu({ ...p, enviarLista: async () => saiu.push('LISTA') }); assert.deepEqual(saiu, ['R', 'LISTA']);
}
// 7) ponta a ponta no número da empresa: menu no texto, número vira pedido, isolamento entre pessoas
{
    const sent = []; const prompts = []; let clock = Date.UTC(2026, 11, 24, 12); let ferramentas = RESUMO; let n = 0;
    const a = createCompanyAssistant({ instance: 'snkia-n-556299990000', phone: '556299990000', empresas: [{}] }, {
        evolution: { sendText: async (i, to, t) => { sent.push([to, t]); return { key: { id: `R${sent.length}` } }; }, presence: async () => ({}) },
        runClaude: async (args) => { prompts.push(args[1]); return { result: 'Vendas: *R$ 10,00*', session_id: 's', ferramentas }; },
        log: () => {}, dataDir: mkdtempSync(path.join(tmpdir(), 'wa-op-')), mcpUrl: 'http://m/mcp', now: () => clock,
        sender: async (q) => ({ state: 'ok', token: `smcp_${q.phone}`, clientId: 'z', graficos: true }) });
    const diz = (de, message) => a.onEvent({ event: 'messages.upsert', data: { key: { id: `I${++n}`, fromMe: false, remoteJid: `${de}@s.whatsapp.net` }, message } });
    const A = '556291230001'; const B = '556291230002';
    await diz(A, { conversation: 'vendas do mês' });
    assert.match(sent[0][1], /1\. Ver em gráfico\n2\. Receber em PDF\n3\. Salvar este relatório/);
    await diz(B, { conversation: '1' }); assert.equal(prompts[1], '1', 'o menu de uma pessoa não vale para outra');
    ferramentas = [{ nome: 'mge_relatorio_gerar', formato: 'pdf' }];
    await diz(A, { conversation: '2' }); assert.match(prompts[2], /em PDF/); assert.doesNotMatch(sent.at(-1)[1], /Receber em PDF/);
    await diz(A, { listResponseMessage: { title: 'x', singleSelectReply: { selectedRowId: 'op-ffffffff-1' } } });
    assert.ok(sent.at(-1)[1].includes(MENU_VENCIDO)); assert.equal(prompts.length, 3, 'opção vencida não gasta consulta');
    clock += SESSION_TTL_MS + 1; ferramentas = [];
    await diz(A, { conversation: '1' }); assert.equal(prompts[3], '1', 'depois de 30 min o número é texto comum');
}
// 8) número pessoal: mesmo menu, sempre em texto
{
    const sent = []; const prompts = []; const me = '5562999990000'; let n = 0;
    const a = createAssistant({ instance: 'snkia-x', ownerNumber: me, token: 'smcp_x' }, {
        evolution: { sendText: async (i, to, t) => { sent.push(t); return { key: { id: `R${sent.length}` } }; }, presence: async () => ({}), sendList: async () => { throw new Error('não usar'); } },
        runClaude: async (args) => { prompts.push(args[1]); return { result: 'Total: 1', session_id: 's', ferramentas: RESUMO }; },
        log: () => {}, dataDir: mkdtempSync(path.join(tmpdir(), 'wa-op-')), mcpUrl: 'http://m/mcp', opcoes: 'lista', sender: async () => ({ state: 'ok', graficos: false }) });
    const diz = (t) => a.onEvent({ event: 'messages.upsert', data: { key: { id: `M${++n}`, fromMe: true, remoteJid: `${me}@s.whatsapp.net` }, message: { conversation: t } } });
    await diz('vendas'); assert.match(sent[0], /Para salvar este relatório, responda \*1\*/);
    await diz('1'); assert.match(prompts[1], /^Sim, salve/);
}
assert.match(systemPrompt({}, undefined, undefined, null, null, false, true), /Nunca ofereça gráfico, PDF nem salvar/);
console.log('whatsapp-opcoes: ok');
