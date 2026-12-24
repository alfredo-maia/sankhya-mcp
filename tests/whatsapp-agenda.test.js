// Relatórios agendados e alertas. Tenta quebrar: agendar sem confirmação, data impossível, mês curto, envio
// repetido depois de reinício, envio com login vencido ou de outra empresa, alerta falso, pedido vazando no log.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MAX_AGENDAS, agendaPrompt, descreverQuando, extrairAgenda, lerQuando, proximaVez, promptDaAgenda, respostaDoAlerta } from '../whatsapp/src/agenda.js';
import { createCompanyAssistant } from '../whatsapp/src/company.js';

const TZ = 'America/Sao_Paulo'; const MIN = 60_000; const H = 60 * MIN; const DIA = 24 * H;
const sp = (iso) => Date.parse(`${iso}:00-03:00`);
// 1) dias e horas
{
    const prox = (q, de) => new Date(proximaVez(lerQuando(q), sp(de), TZ) ?? NaN).getTime();
    assert.equal(prox({ dias: 'todos', hora: '08:00' }, '2026-12-24T07:59'), sp('2026-12-24T08:00'));
    assert.equal(prox({ dias: 'todos', hora: '8h' }, '2026-12-24T08:00'), sp('2026-12-25T08:00'), 'o instante exato já passou');
    assert.equal(prox({ dias: 'uteis', hora: '8' }, '2026-12-25T09:00'), sp('2026-12-28T08:00'), 'sexta → segunda');
    assert.equal(prox({ dias: 'seg, Qua,sábado', hora: '22:30' }, '2026-12-24T23:00'), sp('2026-12-26T22:30'));
    assert.equal(prox({ dias: 'dia 31', hora: '9:00' }, '2027-02-01T00:00'), sp('2027-02-28T09:00'), 'mês curto: último dia');
    assert.equal(prox({ dias: 'ultimo', hora: '18:00' }, '2026-12-31T18:00'), sp('2027-01-31T18:00'));
    assert.equal(prox({ dias: 'dia 5', hora: '00:00' }, '2026-12-24T10:00'), sp('2027-01-05T00:00'), 'virada do ano e meia-noite');
    assert.equal(prox({ data: '25/12/2026', hora: '10:00' }, '2026-12-24T10:00'), sp('2026-12-25T10:00'));
    assert.ok(Number.isNaN(prox({ data: '23/12/2026', hora: '10:00' }, '2026-12-24T10:00')));
    // fuso com horário de verão: continua 8h locais dos dois lados da mudança
    const q = lerQuando({ dias: 'todos', hora: '08:00' }); const ny = (t) => new Date(t).toLocaleTimeString('pt-BR', { timeZone: 'America/New_York' });
    let t = Date.UTC(2026, 9, 30); for (let i = 0; i < 5; i++) { t = proximaVez(q, t, 'America/New_York'); assert.equal(ny(t), '08:00:00'); }
    for (const x of [{ dias: 'todos', hora: '25:00' }, { dias: 'todos', hora: '8:75' }, { dias: 'todos' }, { dias: 'dia 32', hora: '8:00' }, { dias: 'dia 0', hora: '8:00' }, { dias: 'nunca', hora: '8:00' }, { dias: '', hora: '8:00' }, { data: '31/02/2027', hora: '8:00' }, { data: 'amanhã', hora: '8:00' }]) assert.equal(lerQuando(x), null, JSON.stringify(x));
    const d = (x) => descreverQuando(lerQuando({ hora: '8:00', ...x }));
    assert.deepEqual([d({ dias: 'todos' }), d({ dias: 'uteis' }), d({ dias: 'seg' }), d({ dias: 'sab' }), d({ dias: 'seg,qua,sex' }), d({ dias: 'dia 5' }), d({ dias: 'ultimo' }), d({ data: '25/12/2026' })],
        ['todos os dias às 08:00', 'de segunda a sexta às 08:00', 'toda segunda às 08:00', 'todo sábado às 08:00', 'toda segunda, quarta e sexta às 08:00', 'todo dia 5 do mês às 08:00', 'todo último dia do mês às 08:00', 'em 25/12/2026 às 08:00']);
}
// 2) marcas: somem do texto mesmo quebradas; só uma proposta
{
    const ctx = { agora: sp('2026-12-24T10:00'), tz: TZ };
    const r = extrairAgenda('Certo.\n<agendar dias="todos" hora="08:00" tipo="alerta" repetir="sim">vendas <b>baixas</b></agendar><agendar dias="seg" hora="9:00">outra</agendar><cancelar_agenda id="ab12"/>', ctx);
    assert.equal(r.limpo, 'Certo.'); assert.equal(r.proposta.alerta && r.proposta.repetir, true); assert.ok(!/[<>]/.test(r.proposta.pedido)); assert.deepEqual(r.cancelar, ['ab12']);
    assert.match(extrairAgenda('<agendar dias="x" hora="8:00">a</agendar>', ctx).proposta.erro, /toda segunda/); assert.match(extrairAgenda('<agendar data="01/01/2020" hora="8:00">a</agendar>', ctx).proposta.erro, /já passaram/);
    assert.equal(extrairAgenda('oi <agendar dias="todos">', ctx).limpo, 'oi'); assert.equal(extrairAgenda('vendas', ctx).proposta, null);
    assert.equal(agendaPrompt(null, TZ), ''); assert.match(promptDaAgenda({ quando: lerQuando({ dias: 'todos', hora: '8:00' }), pedido: 'x', alerta: true }), /SOMENTE se/);
    assert.deepEqual(['<nada/>', '<falhou/>', 'Vendas em R$ 10'].map(respostaDoAlerta), ['nada', 'falhou', 'avisar']);
}
// 3) conversa inteira
const FONE = '556291230001'; let seq = 0;
const PROPOSTA = 'Posso mandar.\n<agendar dias="uteis" hora="08:00">vendas de ontem por vendedor SEGREDO</agendar>';
function montar({ dataDir = mkdtempSync(path.join(tmpdir(), 'wa-ag-')), agora = sp('2026-12-24T10:00') } = {}) {
    const t = { agora, sent: [], prompts: [], logs: [], hist: [], responde: () => 'ok', gate: { state: 'ok', token: 'smcp_1', clientId: 'z', empresa: 'Z', maxPerDay: 99, graficos: true, memoria: true }, dataDir };
    t.a = createCompanyAssistant({ instance: 'snkia-n-556299990000', phone: '556299990000', empresas: [{}] }, {
        evolution: { sendText: async (i, to, x) => { t.sent.push(x); return { key: { id: `R${t.sent.length}` } }; }, presence: async () => ({}) }, mcpUrl: 'u', dataDir, now: () => t.agora, agendaMs: 3_600_000, tz: TZ,
        runClaude: async (args) => { t.prompts.push(args); const x = t.responde(args); if (x instanceof Error) throw x; return { result: x, session_id: `S${t.prompts.length}` }; },
        sender: async () => ({ ...t.gate }), memoria: { ler: async () => ({ ativa: false }), registrarTurno: async (h) => { t.hist.push(h); return {}; } }, log: (m, x) => t.logs.push([m, x]) });
    t.diz = async (x) => { t.agora += MIN; await t.a.onEvent({ event: 'messages.upsert', data: { key: { id: `M${++seq}`, fromMe: false, remoteJid: `${FONE}@s.whatsapp.net` }, message: { conversation: x } } }); return t.sent.at(-1); };
    t.passa = async (quando) => { t.agora = quando; const n = t.sent.length; await t.a.verificarAgendas(); return t.sent.slice(n); };
    t.st = () => [...t.a.people.values()][0].state;
    t.agenda = async (p = PROPOSTA) => { t.responde = () => p; await t.diz('me mande'); const c = await t.diz('1'); t.responde = () => 'Vendas: R$ 10'; return c; };
    return t;
}
{
    const t = montar(); t.responde = () => PROPOSTA; const r = await t.diz('todo dia útil às 8h me mande as vendas');
    assert.match(r, /de segunda a sexta às 08:00/); assert.match(r, /1\. Confirmar\n2\. Não agendar/); assert.ok(!r.includes('<agendar')); assert.equal(t.st().agenda, undefined, 'nada sem confirmar');
    assert.match(await t.diz('2'), /não agendei/); assert.equal((t.st().agenda ?? []).length, 0); assert.equal(t.prompts.length, 1);
    assert.match(await t.agenda(), /Agendado\. Primeiro envio: 25\/12 às 08:00/); assert.equal(t.st().agenda.length, 1);
    assert.deepEqual(await t.passa(sp('2026-12-25T07:59')), []);
    const n = t.prompts.length; const [env] = await t.passa(sp('2026-12-25T08:00')); assert.match(env, /Agendado: de segunda a sexta[\s\S]*R\$ 10/); assert.equal(t.prompts.length, n + 1);
    assert.ok(!t.prompts.at(-1).includes('--resume')); assert.match(t.prompts.at(-1)[1], /pela própria pessoa[\s\S]*Pedido: vendas de ontem/); assert.match(t.hist.at(-1).pergunta, /^\[Agendado\]/);
    assert.deepEqual(await t.passa(t.agora + MIN), [], 'não repete'); await t.diz('e por empresa?'); assert.ok(t.prompts.at(-1).includes('--resume'), 'dá para responder ao relatório');
    assert.match(await t.diz('/agenda'), /1\. vendas de ontem[\s\S]*28\/12 às 08:00/); assert.match(await t.diz('/agenda cancelar 9'), /Não achei/); assert.match(await t.diz('/agenda cancelar 1'), /Cancelado/); assert.match(await t.diz('/agenda'), /não tem agendamentos/);
    assert.deepEqual(await t.passa(sp('2026-12-28T08:00')), []); assert.ok(!JSON.stringify(t.logs).includes('SEGREDO'));
}
// 4) conversa em andamento não é trocada; cancelar pela conversa; limite
{
    const t = montar(); await t.agenda(); t.agora = sp('2026-12-25T07:50'); await t.diz('oi'); const s = t.st().sessionId; assert.equal((await t.passa(sp('2026-12-25T08:00'))).length, 1); assert.equal(t.st().sessionId, s);
    const id = t.st().agenda[0].id; t.responde = () => `Feito.<cancelar_agenda id="${id}"/><cancelar_agenda id="zzz"/>`; assert.match(await t.diz('cancele'), /Agendamento cancelado/); assert.equal(t.st().agenda.length, 0);
    for (let i = 0; i < MAX_AGENDAS; i++) await t.agenda(); assert.match(await t.agenda(), /Você já tem 5/); assert.equal(t.st().agenda.length, MAX_AGENDAS); assert.match(await t.diz('/agenda cancelar tudo'), /todos/);
}
// 5) reinício: a agenda sobrevive; atraso curto envia uma vez, atraso longo espera a próxima
{
    const t = montar(); await t.agenda(); t.a.close(); const n = montar({ dataDir: t.dataDir }); assert.equal((await n.passa(sp('2026-12-25T09:30'))).length, 1);
    n.a.close(); const m = montar({ dataDir: t.dataDir }); assert.deepEqual(await m.passa(sp('2026-12-25T09:31')), []); assert.deepEqual(await m.passa(sp('2026-12-28T11:00')), []); assert.equal(m.st().agenda[0].proxima, sp('2026-12-29T08:00'));
}
// 6) login vencido avisa uma vez e não consulta; outra empresa ou número recusado não consulta; entrou de novo, volta
{
    const t = montar(); await t.agenda(); const ok = t.gate; const n = t.prompts.length; t.gate = { state: 'login', url: 'https://x/?entrar=1', empresa: 'Z' };
    const env = await t.passa(sp('2026-12-25T08:00')); assert.match(env[0], /acesso ao Sankhya venceu/); assert.match(env[1], /entrar=1/); assert.deepEqual(await t.passa(sp('2026-12-28T08:00')), []);
    t.gate = { ...ok, clientId: 'outra' }; assert.deepEqual(await t.passa(sp('2026-12-29T08:00')), []); t.gate = { state: 'ignore' }; assert.deepEqual(await t.passa(sp('2026-12-30T08:00')), []); assert.equal(t.prompts.length, n);
    t.gate = ok; assert.equal((await t.passa(sp('2026-12-31T08:00'))).length, 1);
    const o = montar(); o.responde = () => PROPOSTA; await o.diz('me mande'); o.gate = { ...o.gate, clientId: 'outra' }; o.agora += 10 * MIN; assert.doesNotMatch(await o.diz('1'), /^Agendado/); assert.equal((o.st().agenda ?? []).length, 0);
}
// 7) alerta: calado quando não aconteceu; avisa e encerra; com repetir continua; falha é dita
{
    const al = (r) => `Ok.<agendar dias="todos" hora="08:00" tipo="alerta"${r}>vendas do mês passarem de 100 mil</agendar>`; const t = montar(); assert.match(await t.agenda(al('')), /Primeira verificação/);
    t.responde = () => 'Ainda não. <nada/>'; assert.deepEqual(await t.passa(sp('2026-12-25T08:00')), []); t.responde = () => '<falhou/>'; assert.match((await t.passa(sp('2026-12-26T08:00')))[0], /Não consegui consultar/);
    t.responde = () => new Error('fora'); assert.match((await t.passa(sp('2026-12-27T08:00')))[0], /Não consegui consultar/); assert.equal(t.st().agenda.length, 1);
    t.responde = () => 'Passou: R$ 101 mil'; assert.match((await t.passa(sp('2026-12-28T08:00')))[0], /encerrado depois deste aviso[\s\S]*101 mil/); assert.equal(t.st().agenda.length, 0);
    const r = montar(); await r.agenda(al(' repetir="sim"')); r.responde = () => 'Passou'; await r.passa(sp('2026-12-25T08:00')); assert.equal((await r.passa(sp('2026-12-26T08:00'))).length, 1);
    const u = montar(); await u.agenda('Ok.<agendar data="25/12/2026" hora="09:00">x</agendar>'); assert.equal((await u.passa(sp('2026-12-25T09:00'))).length, 1); assert.equal(u.st().agenda.length, 0);
}
console.log('whatsapp-agenda: ok');
