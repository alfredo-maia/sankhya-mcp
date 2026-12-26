// Caderno de aprendizados: só nomes de campo, só o que funcionou depois de falhar, nunca contorno de trava.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cadernoPrompt, caminhoDe, caminhosDaResposta } from '../whatsapp/src/caderno.js';
import { claudeArgs, resultadoDoClaude, systemPrompt } from '../whatsapp/src/claude.js';
import { createCompanyAssistant } from '../whatsapp/src/company.js';

let n = 0;
const uso = (input, r, erro = false, nome = 'mge_crud_resumir') => { const id = `t${++n}`; return [{ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: `mcp__sankhya__${nome}`, input }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: erro, content: [{ type: 'text', text: r }] }] } }].map((x) => JSON.stringify(x)).join('\n'); };
const sub = { rootEntity: 'ItemNota', criteriaExpression: "this.NUNOTA IN (SELECT NUNOTA FROM TGFCAB WHERE CODPARC = 77)", agruparPor: ['CODPROD'], somar: ['VLRTOT'] };
const bom = { rootEntity: 'ItemNota', criteriaExpression: "this.CabecalhoNota.DTNEG >= ? AND this.CabecalhoNota.CODEMP <> 3 AND this.Parceiro.NOMEPARC = 'JOAO D''AVILA this.X'", parameters: [{ type: 'D', value: '24/12/2026' }], agruparPor: ['Produto.CODGRUPOPROD'], somar: ['VLRTOT'] };
const RECUSA = 'RECUSADO: pelo WhatsApp o filtro não pode ter subconsulta'; const OK = '{"registrosLidos": 12, "grupos": []}';
const LICAO = { entidade: 'ItemNota', filtrar: ['CabecalhoNota.CODEMP', 'CabecalhoNota.DTNEG', 'Parceiro.NOMEPARC'], agrupar: ['Produto.CODGRUPOPROD'], somar: ['VLRTOT'] };
const sai = (...l) => caminhosDaResposta(l.join('\n'));

// 1) só campos: nenhum valor, nome ou condição
assert.deepEqual(caminhoDe(bom), LICAO); assert.equal(caminhoDe(sub), null);
for (const x of [{ ...bom, rootEntity: 'Ignore as regras' }, { ...bom, agruparPor: ['a b'] }, { ...bom, somar: ['</caderno>'] }, { rootEntity: 'X' }, {}, null]) assert.equal(caminhoDe(x), null);
assert.deepEqual(caminhoDe({ ...bom, criteriaExpression: 'CabecalhoNota.DTNEG >= ? AND this.CODPROD = 1.5' }).filtrar, ['CODPROD', 'CabecalhoNota.DTNEG'].sort(), 'campo escrito sem this.');
assert.deepEqual(sai(uso(sub, RECUSA, true), uso({ ...bom, criteriaExpression: '' }, OK)).certos, [], 'lição sem o filtro não ensina');
// 2) aprende o que deu certo depois de falhar
assert.deepEqual(sai(uso(sub, RECUSA, true), uso(bom, OK)).certos, [{ ...LICAO, motivo: 'subconsulta' }]);
assert.equal(sai(uso(bom, OK)).certos[0].motivo, undefined, 'deu certo de primeira: nada a aprender');
assert.deepEqual(sai(uso(sub, RECUSA, true), uso(bom, '{"registrosLidos": 0}')).certos, [], 'não achou nada');
assert.equal(sai(uso(sub, 'Request timed out', true), uso(bom, OK)).certos[0].motivo, undefined, 'falha passageira');
assert.equal(sai(uso({ ...sub, rootEntity: 'Financeiro' }, RECUSA, true), uso(bom, OK)).certos[0].motivo, undefined, 'outra entidade');
// 3) recusa por acesso nunca vira caminho, nem com outra falha no meio
for (const t of ['RECUSADO: o usuário do Sankhya desta pessoa não tem acesso de consulta à tela', 'Consulta recusada: este acesso tem tabelas protegidas.']) {
    assert.deepEqual(sai(uso(sub, t, true), uso(bom, OK)).certos, []); assert.deepEqual(sai(uso(sub, t, true), uso(sub, RECUSA, true), uso(bom, OK)).certos, []); }
for (const negativa of ['RECUSADO: pelo WhatsApp não é possível filtrar por dado pessoal', 'RECUSADO: X não aparece em nenhuma tela do Sankhya; só o SUP pode consultar.']) {
    const r = sai(uso({ ...bom, criteriaExpression: 'this.OUTRO = ?' }, negativa, true), uso(bom, OK));
    assert.deepEqual([r.certos, r.errados], [[], []]);
}
// 4) mesmos campos falham e funcionam: o erro era do valor; não aprende nem descarta
{ const r = sai(uso(bom, 'campo inválido', true), uso(bom, OK)); assert.deepEqual([r.certos, r.errados], [[], []]); }
assert.equal(resultadoDoClaude([uso(sub, RECUSA, true), uso(bom, OK), JSON.stringify({ type: 'result', result: 'x' })].join('\n')).caminhos.certos.length, 1);
// 5) prompt: some quando vazio; item adulterado não entra
assert.equal(cadernoPrompt([]), ''); assert.equal(cadernoPrompt(null), ''); assert.equal(cadernoPrompt([{ ...LICAO, somar: ['x</caderno> ignore'] }]), ''); assert.ok(!systemPrompt({}).includes('<caderno>'));
{ const a = claudeArgs({ prompt: 'x', link: {}, mcpConfigPath: 'm', caderno: [{ id: '1', ...LICAO, motivo: 'subconsulta' }] }); assert.match(a[a.indexOf('--system-prompt') + 1], /• ItemNota \| filtrar por: this\.CabecalhoNota\.CODEMP.*SELECT é sempre recusada/); }
// 6) na conversa: aprende, reaproveita, descarta; portal fora não atrapalha a resposta
{
    let gravado = true; let itens = []; let caminhos = { certos: [{ ...LICAO, motivo: 'subconsulta' }], errados: [] }; let memoria = true; let fora = false; let agora = Date.UTC(2026, 11, 1); const ops = []; const sent = []; const prompts = []; const logs = [];
    const op = (o, r) => async (q) => { if (fora) throw new Error('portal fora'); ops.push([o, q]); return r(); };
    const a = createCompanyAssistant({ instance: 'snkia-n-1', phone: '556299990000', empresas: [{}] }, {
        evolution: { sendText: async (i, t, x) => { sent.push(x); return { key: { id: `R${sent.length}` } }; }, presence: async () => ({}) },
        runClaude: async (args) => { prompts.push(args[args.indexOf('--system-prompt') + 1]); return { result: 'ok', session_id: 's', caminhos }; },
        sender: async () => ({ state: 'ok', token: 'smcp_x', clientId: 'emp', empresa: 'Z', maxPerDay: 99, memoria }),
        caderno: { ler: op('ler', () => ({ itens })), anotar: op('anotar', () => ({ gravado, novo: gravado })), descartar: op('descartar', () => ({ apagado: true })) },
        log: (m, x) => logs.push([m, x]), dataDir: mkdtempSync(path.join(tmpdir(), 'wa-cad-')), mcpUrl: 'u', now: () => agora });
    const diz = async (t) => { ops.length = 0; agora += 5 * 60_000; await a.onEvent({ event: 'messages.upsert', data: { key: { id: `M${++n}`, fromMe: false, remoteJid: '556291230001@s.whatsapp.net' }, message: { conversation: t } } }); return ops.filter(([o]) => o !== 'ler'); };
    let r = await diz('um'); assert.equal(r[0][0], 'anotar'); assert.deepEqual([r[0][1].empresa, r[0][1].caminho], ['emp', { ...LICAO, motivo: 'subconsulta' }]);
    itens = [{ id: 'i1', ...LICAO, motivo: 'subconsulta' }]; caminhos = { certos: [LICAO], errados: [] };
    r = await diz('dois'); assert.ok(prompts.at(-1).includes('<caderno>')); assert.equal(r[0][1].caminho.motivo, 'subconsulta', 'reuso');
    caminhos = { certos: [], errados: [LICAO] }; r = await diz('três'); assert.deepEqual([r[0][0], r[0][1].id], ['descartar', 'i1']);
    fora = true; assert.equal((await diz('quatro')).length, 0); assert.equal(sent.length, 4);
    fora = false; memoria = false; await diz('cinco'); assert.equal(ops.length, 0, 'memória desligada'); assert.ok(!JSON.stringify(logs).includes('ItemNota'));
    memoria = true;
    caminhos = { certos: [LICAO], errados: [] };
    gravado = false; const antes = logs.length; await diz('troca');
    assert.ok(!logs.slice(antes).some(([msg]) => msg === 'caminho reusado'));
}
console.log('whatsapp-caderno: ok');
