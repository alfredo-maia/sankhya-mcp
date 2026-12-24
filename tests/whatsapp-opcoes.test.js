// Opções: a enquete só aparece quando a conversa precisa de uma escolha, nunca por hábito depois de um número.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createCipheriv, createHash, createHmac } from 'node:crypto';
import { DICA_FORMATOS, MENU_VENCIDO, abrirVoto, dicaDeFormatos, enqueteDe, enviarComMenu, extrairOpcoes, menuEmTexto, montarMenu, resolverEscolha } from '../whatsapp/src/opcoes.js';
import { assinaturaDe, ferramentasUsadas, resultadoDoClaude, systemPrompt } from '../whatsapp/src/claude.js';
import { createCompanyAssistant } from '../whatsapp/src/company.js';
import { createAssistant, SESSION_TTL_MS } from '../whatsapp/src/assistant.js';

const RESUMO = [{ nome: 'mge_crud_resumir' }];
const chaves = (m) => m?.itens.map((x) => x.chave) ?? null;
const { corrigir, DE } = createRequire(import.meta.url)('../whatsapp/evolution/voto-da-enquete.cjs');
/** Cifra um voto como o celular faz. */
function votar({ id, segredo, criador, votante, opcoes }) {
    const h = (k, d) => createHmac('sha256', k).update(d).digest(); const iv = Buffer.alloc(12, 5);
    const c = createCipheriv('aes-256-gcm', h(h(Buffer.alloc(32), segredo), Buffer.concat([Buffer.from(`${id}${criador}${votante}Poll Vote`), Buffer.from([1])])), iv);
    c.setAAD(Buffer.from(`${id}\0${votante}`));
    const pt = Buffer.concat(opcoes.map((o) => Buffer.concat([Buffer.from([0x0a, 32]), createHash('sha256').update(o).digest()])));
    return { encPayload: Buffer.concat([c.update(pt), c.final(), c.getAuthTag()]), encIv: iv };
}

// 1) marca da IA: sai do texto, limpa, sem repetir; menos de 2 itens não vira menu
{
    const r = extrairOpcoes('Achei 2 clientes.\n\n<opcoes pergunta="Qual cliente?">*ACME* | ACME | Beta <b>\n</opcoes>');
    assert.equal(r.limpo, 'Achei 2 clientes.');
    assert.deepEqual(r.modelo, { pergunta: 'Qual cliente?', itens: ['ACME', 'Beta b'] });
    assert.equal(extrairOpcoes('x <opcoes>Só um</opcoes>').modelo, null);
    assert.equal(extrairOpcoes('texto <opcoes>A | B').limpo, 'texto A | B', 'marca aberta não aparece');
    assert.equal(extrairOpcoes(`<opcoes>${Array.from({ length: 30 }, (_, i) => `i${i}`).join('|')}</opcoes>`).modelo.itens.length, 10);
}
// 1b) a pergunta sai uma vez só, como título da enquete
{
    const e = (t) => { const r = extrairOpcoes(`${t}<opcoes pergunta="Qual?">A | B</opcoes>`); return [r.limpo, r.modelo.pergunta]; };
    assert.deepEqual(e('Em qual formato você quer?'), ['', 'Em qual formato você quer?']); assert.deepEqual(e('Achei 2.\n\n*Qual deles?*'), ['Achei 2.', 'Qual deles?']); assert.deepEqual(e('Achei 2 clientes.'), ['Achei 2 clientes.', 'Qual?']);
    assert.equal(extrairOpcoes('É essa mesma?').limpo, 'É essa mesma?', 'sem enquete, a pergunta fica no texto');
    const saiu = []; await enviarComMenu({ menu: montarMenu({}, { modelo: { pergunta: 'Qual?', itens: ['A', 'B'] } }), texto: '', enviar: async (t) => saiu.push(t), enviarTexto: async (t) => saiu.push(t), enviarEnquete: async (p) => { saiu.push(p.name); return { key: { id: 'P' }, message: { messageContextInfo: { messageSecret: Buffer.alloc(32).toString('base64') } } }; } }); assert.deepEqual(saiu, ['Qual?'], 'sem mensagem vazia');
}
// 2) ferramentas usadas: a que falhou não conta; os argumentos não saem
{
    const l = (o) => JSON.stringify(o);
    const out = [l({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'mcp__sankhya__mge_crud_resumir', input: { criteriaExpression: 'segredo' } }, { type: 'tool_use', id: 'b', name: 'mcp__sankhya__mge_relatorio_gerar', input: { formato: 'pdf' } }] } }),
        l({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', is_error: true }, { type: 'tool_result', tool_use_id: 'b' }] } }), '{cortada "tool_use"', l({ type: 'result', result: 'ok', session_id: 's' })].join('\n');
    assert.deepEqual(ferramentasUsadas(out), [{ nome: 'mge_relatorio_gerar', formato: 'pdf', assinatura: assinaturaDe({ formato: 'pdf' }) }]);
    assert.deepEqual(resultadoDoClaude(out).ferramentas, [{ nome: 'mge_relatorio_gerar', formato: 'pdf', assinatura: assinaturaDe({ formato: 'pdf' }) }]);
}
// 3) relatório, arquivo e conversa comum: sem menu (era o que deixava a conversa repetitiva)
const FORMATOS = { pergunta: 'Em qual formato?', itens: ['Gráfico', 'PDF', 'Excel', 'Todos'] };
for (const ferramentas of [RESUMO, [{ nome: 'mge_relatorio_gerar', formato: 'pdf' }], [{ nome: 'mge_crud_find' }], undefined]) assert.equal(montarMenu({}, { ferramentas }), null);
// 4) menu só com escolha de verdade; sugestão de salvar é uma linha, uma vez, e não se o relatório já está salvo
{
    const st = {}; const dentroDaSessao = true; assert.equal(montarMenu(st, { modelo: FORMATOS, ferramentas: RESUMO }).motivo, 'escolha');
    assert.equal(resolverEscolha(st, { text: ' 2. ', dentroDaSessao }).prompt, 'Escolhi: PDF');
    for (const [text, d] of [['7', true], ['1 nota', true], ['1', false]]) assert.equal(resolverEscolha(st, { text, dentroDaSessao: d }), null);
    const r = { relatorios: [{ id: 'x', dias: [] }] }; const m = montarMenu(r, { ferramentas: RESUMO, repetido: true }); assert.equal(m.motivo, 'salvar'); assert.equal(m.itens.length, 1); assert.equal(r.relatorios[0].sugerido, true);
    assert.match(menuEmTexto(m), /com frequência.*responda \*1\*/); const e = resolverEscolha(r, { text: '1', dentroDaSessao }); assert.equal(e.chave, 'salvar'); assert.match(e.prompt, /^Sim, salve/);
    assert.equal(montarMenu({ relatorios: [{}] }, { ferramentas: [...RESUMO, { nome: 'sankhya_receita_ler' }], repetido: true }), null);
}
// 5) dica dos formatos: uma vez por pessoa, só em relatório, nunca para quem já pediu arquivo
{
    const d = (st, x) => dicaDeFormatos(st, { ferramentas: RESUMO, texto: '', graficos: true, ...x }); const st = {};
    assert.equal(d(st, { ferramentas: [{ nome: 'mge_crud_find' }] }), ''); assert.equal(d(st, { graficos: false }), ''); assert.equal(d(st, { erro: true }), ''); assert.equal(d(st), DICA_FORMATOS); assert.equal(d(st), '');
    const ja = {}; assert.equal(d(ja, { ferramentas: [{ nome: 'mge_relatorio_gerar' }] }), ''); assert.equal(d(ja), ''); assert.equal(d({ menuFeitas: [] }), '', 'já viu o menu antigo');
}
// 6) voto: vetor aberto pelo próprio Baileys 7.0.0-rc.9; par de endereços errado não abre
{
    const v = { encPayload: 'lNk3Mn38mqa27Pw8TOvPxy9Qik+Y8HrdeYVsMmUakbswNPMqpgtJVV6ngm7Zt80IDwU=', encIv: Buffer.alloc(12, 3), pollId: '3EB0TESTE', segredo: Buffer.alloc(32, 7).toString('base64') };
    const criador = '556299990000@s.whatsapp.net'; const votante = '556291230001@s.whatsapp.net';
    const certo = [createHash('sha256').update('Salvar').digest('hex')];
    assert.deepEqual(abrirVoto({ ...v, criadores: ['1:7@lid', '556299990000:12@s.whatsapp.net'], votantes: ['9@lid', votante] }), certo);
    assert.deepEqual(abrirVoto({ ...v, encIv: { ...Buffer.alloc(12, 3) }, criadores: [criador], votantes: [votante] }), certo, 'bytes como objeto');
    assert.equal(abrirVoto({ ...v, criadores: [criador], votantes: ['556291230002@s.whatsapp.net'] }), null);
    assert.equal(abrirVoto({ ...v, segredo: null, criadores: [criador], votantes: [votante] }), null);
    // chave do voto nos formatos em que a resposta do envio pode vir
    const b = Buffer.alloc(32, 9); const env = (x) => enqueteDe({ key: { id: 'P' }, message: { messageContextInfo: { messageSecret: x } } });
    for (const x of [b.toString('base64'), { type: 'Buffer', data: [...b] }, { ...b }]) assert.deepEqual(env(x), { id: 'P', segredo: b.toString('base64') });
    assert.equal(env(undefined).segredo, null);
}
// 6b) envio falhou ou veio sem a chave: opções em texto
for (const enviarEnquete of [async () => { throw new Error('400'); }, async () => ({ key: { id: 'P' } })]) {
    const saiu = []; const menu = montarMenu({}, { modelo: FORMATOS });
    await enviarComMenu({ menu, texto: 'R', enviar: async (t) => saiu.push(t), enviarTexto: async (t) => saiu.push(t), enviarEnquete });
    assert.equal(saiu[0], 'R'); assert.match(saiu[1], /1\. Gráfico/);
}
// 6c) correção da imagem da Evolution: uma vez só, e para se a base mudar
assert.match(corrigir(`a;${DE}b}`), /c\.enquete=\{criadores/); assert.throws(() => corrigir('outra versão'), /achado 0/); assert.throws(() => corrigir(corrigir(`a;${DE}b}`)), /sem correção/);
// 7) ponta a ponta no número da empresa: menu no texto, número vira pedido, isolamento entre pessoas
{
    const sent = []; const prompts = []; let clock = Date.UTC(2026, 11, 24, 12); let ferramentas = RESUMO; let n = 0; let resposta = 'Vendas: *R$ 10,00*';
    const a = createCompanyAssistant({ instance: 'snkia-n-556299990000', phone: '556299990000', empresas: [{}] }, {
        evolution: { sendText: async (i, to, t) => { sent.push([to, t]); return { key: { id: `R${sent.length}` } }; }, presence: async () => ({}) },
        runClaude: async (args) => { prompts.push(args[1]); return { result: resposta, session_id: 's', ferramentas }; },
        log: () => {}, dataDir: mkdtempSync(path.join(tmpdir(), 'wa-op-')), mcpUrl: 'http://m/mcp', now: () => clock,
        sender: async (q) => ({ state: 'ok', token: `smcp_${q.phone}`, clientId: 'z', graficos: true }) });
    const diz = (de, message) => a.onEvent({ event: 'messages.upsert', data: { key: { id: `I${++n}`, fromMe: false, remoteJid: `${de}@s.whatsapp.net` }, message } });
    const A = '556291230001'; const B = '556291230002';
    await diz(A, { conversation: 'vendas do mês' });
    assert.ok(sent[0][1].endsWith(DICA_FORMATOS)); await diz(A, { conversation: 'e ontem?' }); assert.match(sent[1][1], /R\$ 10,00\*$/, 'dica uma vez só, nenhum menu'); prompts.pop();
    resposta = 'Tenho em três formatos.<opcoes pergunta="Em qual formato?">Gráfico | PDF | Excel</opcoes>'; await diz(A, { conversation: 'me manda o relatório' }); assert.match(sent.at(-1)[1], /1\. Gráfico\n2\. PDF\n3\. Excel/); prompts.splice(1); resposta = 'Pronto.';
    await diz(B, { conversation: '1' }); assert.equal(prompts[1], '1', 'o menu de uma pessoa não vale para outra');
    ferramentas = [{ nome: 'mge_relatorio_gerar', formato: 'pdf' }];
    await diz(A, { conversation: '2' }); assert.equal(prompts[2], 'Escolhi: PDF'); assert.match(sent.at(-1)[1], /Pronto\.$/);
    clock += SESSION_TTL_MS + 1; ferramentas = [];
    await diz(A, { conversation: '1' }); assert.equal(prompts[3], '1', 'depois de 30 min o número é texto comum');
}
// 7b) com enquete: toque vira pedido; desmarcar é ignorado; voto velho, de outra pessoa ou ilegível não consulta
{
    const sent = []; const polls = []; const prompts = []; let n = 0; let relogio = Date.UTC(2026, 11, 24, 12); let comEscolha = true; const eu = '556299990000'; const botLid = '777@lid';
    const a = createCompanyAssistant({ instance: 'snkia-n-556299990000', phone: eu, empresas: [{}] }, {
        evolution: { sendText: async (i, to, t) => { sent.push(t); return { key: { id: `R${sent.length}` } }; }, presence: async () => ({}),
            sendPoll: async (i, to, e) => { const segredo = Buffer.alloc(32, polls.length + 1); polls.push({ ...e, to, id: `P${polls.length + 1}`, segredo }); return { key: { id: polls.at(-1).id }, message: { messageContextInfo: { messageSecret: segredo.toString('base64') } } }; } },
        runClaude: async (args) => { prompts.push(args[1]); return { result: `Vendas: 10${comEscolha ? '<opcoes pergunta="Em qual formato?">Gráfico | PDF | Excel | Todos</opcoes>' : ''}`, session_id: 's', ferramentas: RESUMO }; },
        log: () => {}, dataDir: mkdtempSync(path.join(tmpdir(), 'wa-op-')), mcpUrl: 'http://m/mcp', opcoes: 'enquete', now: () => (relogio += 15000), sender: async (q) => ({ state: 'ok', token: `smcp_${q.phone}`, clientId: 'z', graficos: true }) });
    const A = '556291230001'; const B = '556291230002';
    const ev = (de, message, extra = {}) => a.onEvent({ event: 'messages.upsert', data: { key: { id: `I${++n}`, fromMe: false, remoteJid: `${de}@s.whatsapp.net` }, message, ...extra } });
    const toque = (de, p, opcoes, votante = `${de.slice(-3)}@lid`) => ev(de, { pollUpdateMessage: { pollCreationMessageKey: { id: p.id }, vote: votar({ ...p, criador: botLid, votante, opcoes }) } }, { enquete: { criadores: [`${eu}@s.whatsapp.net`, '777:4@lid'], votantes: [`${de.slice(-3)}@lid`] } });
    await ev(A, { conversation: 'vendas' });
    assert.deepEqual(polls[0].values, ['Gráfico', 'PDF', 'Excel', 'Todos']); assert.equal(polls[0].selectableCount, 1);
    assert.doesNotMatch(sent[0], /Responda com o número/, 'as opções vão só na enquete');
    await toque(A, polls[0], []); assert.equal(prompts.length, 1); assert.equal(sent.length, 1, 'desmarcar não responde');
    await toque(B, polls[0], ['Gráfico']); assert.equal(prompts.length, 1, 'voto de outra pessoa'); assert.ok(sent.at(-1).includes(MENU_VENCIDO));
    await toque(A, polls[0], ['Gráfico'], '000@lid'); assert.match(sent.at(-1), /Não consegui ler o seu toque[\s\S]*4\. Todos/); assert.equal(prompts.length, 1);
    await toque(A, polls[0], ['PDF']); assert.match(prompts[1], /: PDF/);
    // caso real de 24/12: a pessoa toca várias vezes enquanto espera
    const antes = sent.length;
    for (let k = 0; k < 4; k++) await toque(A, polls[0], ['PDF']);
    assert.equal(sent.length, antes, 'repetir a opção já atendida não responde nada'); assert.equal(prompts.length, 2);
    await toque(A, polls[0], ['Gráfico']); assert.match(prompts[2], /: Gráfico/, 'outra opção do mesmo relatório vale');
    // relatório novo: as enquetes antigas vencem, com um aviso só
    await ev(A, { conversation: 'estoque' }); assert.equal(prompts.length, 4); const n2 = sent.length;
    for (let k = 0; k < 4; k++) await toque(A, polls[1], ['Todos']);
    assert.equal(sent.length, n2 + 1); assert.ok(sent.at(-1).includes(MENU_VENCIDO)); assert.equal(prompts.length, 4);
    await ev(A, { conversation: '1' }); assert.match(prompts[4], /: Gráfico/, 'número digitado também vale');
    await toque(A, polls.at(-2), ['Gráfico']); assert.equal(prompts.length, 5, 'toque depois do número: mesma opção');
}
// 8) número pessoal: mesmo menu, sempre em texto
{
    const sent = []; const prompts = []; const me = '5562999990000'; let n = 0;
    const a = createAssistant({ instance: 'snkia-x', ownerNumber: me, token: 'smcp_x' }, {
        evolution: { sendText: async (i, to, t) => { sent.push(t); return { key: { id: `R${sent.length}` } }; }, presence: async () => ({}), sendPoll: async () => { throw new Error('não usar'); } },
        runClaude: async (args) => { prompts.push(args[1]); return { result: 'Total: 1<opcoes pergunta="Qual?">Loja A | Loja B</opcoes>', session_id: 's', ferramentas: RESUMO }; },
        log: () => {}, dataDir: mkdtempSync(path.join(tmpdir(), 'wa-op-')), mcpUrl: 'http://m/mcp', opcoes: 'enquete', sender: async () => ({ state: 'ok', graficos: false }) });
    const diz = (t) => a.onEvent({ event: 'messages.upsert', data: { key: { id: `M${++n}`, fromMe: true, remoteJid: `${me}@s.whatsapp.net` }, message: { conversation: t } } });
    await diz('vendas'); assert.match(sent[0], /1\. Loja A\n2\. Loja B/);
    await diz('1'); assert.equal(prompts[1], 'Escolhi: Loja A');
}
{ const p = systemPrompt({}, undefined, undefined, null, null, false, true); assert.match(p, /Não ofereça outro recorte, gráfico, PDF/); assert.doesNotMatch(p, /aparecem sozinhas|os filtros usados/); }
console.log('whatsapp-opcoes: ok');
