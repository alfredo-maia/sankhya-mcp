// Resposta em áudio. Tenta quebrar: áudio sem pedir, marca aparecendo, link ou formatação lidos em voz alta,
// falha do áudio atrapalhando o texto, arquivo temporário esquecido, texto da resposta no log.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MAX_FALA, criarVoz, extrairVoz, porExtenso, textoFalado, vozPrompt } from '../whatsapp/src/voz.js';
import { evolutionClient } from '../whatsapp/src/evolution.js';
import { createCompanyAssistant } from '../whatsapp/src/company.js';

// 1) o que é falado
assert.equal(textoFalado('📊 *Vendas de novembro*\n\n1. *Ana Souza* — R$ 67.597,00\n• *Total:* R$ 743.034,50\n\n_Empresa 1_\nhttps://x.com/arquivos/abc'), 'Vendas de novembro.\nAna Souza, 67597 reais.\nTotal: 743034 reais e 50 centavos.\nEmpresa 1.');
{
    const g = textoFalado(`Resumo.\n${Array.from({ length: 80 }, (_, i) => `${i + 1}. Cliente ${i} — R$ ${i},00`).join('\n')}`); assert.ok(g.length <= MAX_FALA + 30); assert.match(g, /, \d+ rea(?:l|is)\.\nO restante está no texto\.$/, 'nunca corta um valor no meio');
    assert.match(textoFalado('palavra '.repeat(300)), /palavra…\nO restante/); assert.equal(textoFalado('---\n👍'), ''); assert.equal(textoFalado('- -5% no mês'), 'menos 5% no mês.', 'o sinal fica');
}
assert.deepEqual(extrairVoz('Oi\n<falar/>'), { limpo: 'Oi', pediu: true }); assert.deepEqual(extrairVoz('Oi '), { limpo: 'Oi ', pediu: false }); assert.equal(vozPrompt(false), ''); assert.match(vozPrompt(true), /<falar\/>/);
for (const [a, b] of [['R$ 1,00', '1 real'], ['R$ 0,50', '50 centavos'], ['R$ 1.234.567,89', '1234567 reais e 89 centavos'], ['-R$ 10,01', 'menos 10 reais e 1 centavo'], ['R$ 2.000.000,00', '2000000 de reais'], ['R$ 1,5 milhão', '1 vírgula 5 milhão de reais'], ['R$ 100 mil', '100 mil reais'], ['R$ 0,00', '0 reais'],
    ['01/12/2026 a 24/12', 'primeiro de dezembro de 2026 a 24 de dezembro'], ['11/2026', 'novembro de 2026'], ['45/99', '45/99'], ['1.500 notas, 31,5%', '1500 notas, 31,5%'], ['nota 123456', 'nota 123456'], ['de R$ 5, depois', 'de 5 reais, depois']]) assert.equal(porExtenso(a), b, a);
// 2) geração: um por vez, temporário apagado, falha contida
{
    const dirs = []; const env = []; const logs = []; let vivos = 0; let max = 0; let quebra = false;
    const run = async (bin, args) => { const arq = args.at(-1); dirs.push(path.dirname(arq)); max = Math.max(max, ++vivos); await new Promise((r) => setTimeout(r, 5)); vivos--; if (quebra) throw new Error('tempo esgotado'); writeFileSync(arq, 'OggS'); };
    const v = criarVoz({ evolution: { sendAudio: async (...a) => env.push(a) }, modelo: '/m.onnx', run, log: (m, x) => logs.push([m, x]) });
    assert.deepEqual(await Promise.all([v.falar('i', '55', 'SEGREDO 1'), v.falar('i', '56', 'dois')]), [true, true]); assert.equal(max, 1); assert.deepEqual(env.map((e) => e[1]), ['55', '56']); assert.equal(Buffer.from(env[0][2], 'base64').toString(), 'OggS');
    quebra = true; assert.equal(await v.falar('i', '55', 'x'), false); quebra = false; assert.equal(await v.falar('i', '55', 'x'), true, 'a fila segue depois da falha'); assert.equal(await v.falar('i', '55', '👍'), false);
    assert.ok(dirs.every((d) => !existsSync(d))); assert.ok(!JSON.stringify(logs).includes('SEGREDO'));
    let req; await evolutionClient({ baseUrl: 'http://e', apiKey: 'k', fetchImpl: async (u, o) => { req = [u, JSON.parse(o.body)]; return { ok: true, text: async () => '{}' }; } }).sendAudio('i', '55', 'QQ=='); assert.deepEqual(req, ['http://e/message/sendWhatsAppAudio/i', { number: '55', audio: 'QQ==', encoding: false }]);
}
// 3) na conversa
let seq = 0;
function montar(comVoz = true, falar = async () => true) {
    const t = { agora: Date.UTC(2026, 11, 1, 12), sent: [], falas: [], args: [], responde: 'Total R$ 10' };
    t.a = createCompanyAssistant({ instance: 'snkia-n-556299990000', phone: '556299990000', empresas: [{}] }, {
        evolution: { sendText: async (i, to, x) => { t.sent.push(x); return { key: { id: `R${t.sent.length}` } }; }, presence: async () => ({}) }, mcpUrl: 'u', now: () => t.agora, dataDir: mkdtempSync(path.join(tmpdir(), 'wa-voz-')), log: () => {},
        voz: comVoz ? { falar: async (i, to, x) => { t.falas.push([to, x, t.sent.length]); return falar(); } } : null, runClaude: async (a) => { t.args.push(a.join(' ')); return typeof t.responde === 'string' ? { result: t.responde, session_id: 's' } : t.responde; },
        sender: async () => ({ state: 'ok', token: 'smcp_1', clientId: 'z', maxPerDay: 99 }), memoria: { ler: async () => ({ ativa: false }) } });
    t.diz = async (x) => { t.agora += 60000; await t.a.onEvent({ event: 'messages.upsert', data: { key: { id: `M${++seq}`, fromMe: false, remoteJid: '556291230001@s.whatsapp.net' }, message: { conversation: x } } }); return t.sent.at(-1); };
    return t;
}
{
    const t = montar(); await t.diz('vendas'); assert.equal(t.falas.length, 0, 'sem pedir, só texto'); assert.match(t.args[0], /<falar\/>/);
    t.responde = 'Total R$ 10\n<falar/>'; const r = await t.diz('me responde em áudio'); assert.ok(!r.includes('falar')); assert.deepEqual(t.falas, [['556291230001', 'Total R$ 10', 2]]);
    t.responde = 'Ok'; await t.diz('e hoje?'); assert.equal(t.falas.length, 1, 'o pedido vale para aquela resposta');
    assert.match(await t.diz('/voz'), /desligada/); assert.match(await t.diz('/voz ligar'), /Pronto/); assert.equal(t.falas.length, 1); await t.diz('vendas'); assert.equal(t.falas.length, 2); assert.match(await t.diz('/áudio desligar'), /só em texto/); await t.diz('vendas'); assert.equal(t.falas.length, 2);
    await t.diz('/voz ligar'); t.responde = { is_error: true, result: 'limite' }; await t.diz('x'); assert.equal(t.falas.length, 2, 'erro não é falado');
    const s = montar(false); s.responde = 'Oi <falar/>'; assert.ok(!(await s.diz('oi')).includes('falar')); assert.match(await s.diz('/voz ligar'), /não está disponível/); assert.ok(!s.args[0].includes('/voz ligar'));
}
console.log('whatsapp-voz: ok');
