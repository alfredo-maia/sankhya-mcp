// Arquivos na resposta do WhatsApp (whatsapp/src/anexos.js): o link do gateway sai do texto e o
// arquivo vai como documento, baixado SEMPRE do gateway interno.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { separarAnexos, nomeDoArquivo, criarAnexos, origemDoGateway, MAX_ANEXOS } from '../whatsapp/src/anexos.js';
import { createCompanyAssistant } from '../whatsapp/src/company.js';
import { evolutionClient } from '../whatsapp/src/evolution.js';

const ID1 = 'a'.repeat(32);
const ID2 = 'b'.repeat(32);
const PDF = Buffer.from('%PDF-1.4 falso');

// 1) separar: tira o link (com ou sem host, em markdown) e guarda só o id
{
    const t = `Segue o DANFE da nota *9876*:\nhttps://sankhya-mcp.aponta.cloud/arquivos/${ID1}\n\nE o boleto: [baixar](https://x/arquivos/${ID2}). Vence 10/01.`;
    const r = separarAnexos(t);
    assert.deepEqual(r.ids, [ID1, ID2]);
    assert.ok(!r.texto.includes('/arquivos/'), r.texto);
    assert.match(r.texto, /Segue o DANFE da nota \*9876\*:/);
    assert.match(r.texto, /E o boleto: baixar\. Vence 10\/01\./);
    // repetido conta uma vez; id fora do formato não é anexo
    assert.deepEqual(separarAnexos(`/arquivos/${ID1} e de novo /arquivos/${ID1}`).ids, [ID1]);
    assert.deepEqual(separarAnexos('/arquivos/ABC e /arquivos/../../etc').ids, []);
    // no máximo MAX_ANEXOS por resposta
    const muitos = Array.from({ length: 8 }, (_, i) => `/arquivos/${String.fromCharCode(97 + i).repeat(32)}`).join('\n');
    assert.equal(separarAnexos(muitos).ids.length, MAX_ANEXOS);
    assert.deepEqual(separarAnexos('sem arquivo'), { texto: 'sem arquivo', ids: [] });
}

// 2) nome do arquivo e origem do gateway
{
    assert.equal(nomeDoArquivo('attachment; filename="DANFE-9876.pdf"', ID1), 'DANFE-9876.pdf');
    assert.equal(nomeDoArquivo(null, ID1), 'arquivo-aaaaaa');
    assert.equal(origemDoGateway('http://mcp:3107/mcp'), 'http://mcp:3107');
    assert.equal(origemDoGateway('lixo'), 'http://mcp:3107');
}

function montar({ status = 200 } = {}) {
    const fetches = []; const docs = []; const textos = [];
    const fetchImpl = async (url) => {
        fetches.push(url);
        return { ok: status === 200, status, headers: new Map([['content-disposition', 'attachment; filename="DANFE-9876.pdf"'], ['content-type', 'application/pdf']]), arrayBuffer: async () => PDF };
    };
    const evolution = { sendDocument: async (instance, number, doc) => { docs.push({ instance, number, ...doc }); return {}; } };
    const anexos = criarAnexos({ gatewayBase: 'http://mcp:3107', evolution, fetchImpl });
    return { anexos, fetches, docs, textos, enviarTexto: async (t) => { textos.push(t); } };
}

// 3) responder: texto sem link + documento; download só no gateway interno, mesmo com outro host no texto
{
    const t = montar();
    const r = await t.anexos.responder('inst', '5562', `DANFE: https://site-malicioso.exemplo/arquivos/${ID1}`, t.enviarTexto);
    assert.deepEqual(r, { anexos: 1, falhas: 0 });
    assert.deepEqual(t.fetches, [`http://mcp:3107/arquivos/${ID1}`]);
    assert.deepEqual(t.textos, ['DANFE:']);
    assert.equal(t.docs.length, 1);
    assert.equal(t.docs[0].fileName, 'DANFE-9876.pdf');
    assert.equal(t.docs[0].mimetype, 'application/pdf');
    assert.equal(Buffer.from(t.docs[0].base64, 'base64').toString(), PDF.toString());
    assert.equal(t.docs[0].number, '5562');
}

// 3b) PNG do relatório vai como imagem na conversa, não como documento
{
    const imgs = []; const docs = [];
    const fetchImpl = async () => ({ ok: true, status: 200, headers: new Map([['content-disposition', 'attachment; filename="Vendas.png"'], ['content-type', 'image/png']]), arrayBuffer: async () => PDF });
    const anexos = criarAnexos({ gatewayBase: 'http://mcp:3107', fetchImpl, evolution: { sendImage: async (i, n, m) => { imgs.push(m); }, sendDocument: async (i, n, m) => { docs.push(m); } } });
    assert.deepEqual(await anexos.responder('inst', '5562', `Vendas\n/arquivos/${ID1}`, async () => {}), { anexos: 1, falhas: 0 });
    assert.equal(imgs[0].fileName, 'Vendas.png'); assert.equal(docs.length, 0);
}

// 4) só o link na resposta: manda uma frase curta; link vencido: avisa e não manda documento
{
    const t = montar();
    await t.anexos.responder('inst', '5562', `https://x/arquivos/${ID1}`, t.enviarTexto);
    assert.deepEqual(t.textos, ['Segue o arquivo.']);
    const v = montar({ status: 404 });
    const r = await v.anexos.responder('inst', '5562', `Segue: /arquivos/${ID1}`, v.enviarTexto);
    assert.deepEqual(r, { anexos: 0, falhas: 1 });
    assert.equal(v.docs.length, 0);
    assert.match(v.textos[0], /Não consegui anexar um arquivo/);
}

// 5) resposta sem link: igual a antes (um texto, nenhum download)
{
    const t = montar();
    await t.anexos.responder('inst', '5562', 'Faturamento de hoje: R$ 10,00', t.enviarTexto);
    assert.deepEqual(t.textos, ['Faturamento de hoje: R$ 10,00']);
    assert.equal(t.fetches.length, 0);
}

// 6) cliente do Evolution: sendMedia com mediatype document
{
    const calls = [];
    const ev = evolutionClient({ baseUrl: 'http://evo', apiKey: 'k', fetchImpl: async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: true, text: async () => '{}' }; } });
    await ev.sendDocument('inst', '5562', { fileName: 'a.pdf', mimetype: 'application/pdf', base64: 'QQ==' });
    assert.equal(calls[0].url, 'http://evo/message/sendMedia/inst');
    assert.deepEqual(calls[0].body, { number: '5562', mediatype: 'document', mimetype: 'application/pdf', media: 'QQ==', fileName: 'a.pdf' });
}

// 7) número da empresa: a resposta com link vira texto + documento para quem perguntou
{
    const dataDir = mkdtempSync(path.join(tmpdir(), 'wa-anexo-'));
    const MARIA = '556291230001';
    const sent = []; const docs = [];
    const evolution = {
        sendText: async (instance, number, text) => { sent.push({ number, text }); return { key: { id: `R${sent.length}` } }; },
        sendDocument: async (instance, number, doc) => { docs.push({ number, ...doc }); return {}; },
        presence: async () => ({}),
    };
    const fetchImpl = async () => ({ ok: true, status: 200, headers: new Map([['content-disposition', 'attachment; filename="Boleto-1-1.pdf"'], ['content-type', 'application/pdf']]), arrayBuffer: async () => PDF });
    const anexos = criarAnexos({ gatewayBase: 'http://mcp:3107', evolution, fetchImpl });
    const a = createCompanyAssistant({ instance: 'snkia-n-556299990000', phone: '5562999990000', empresas: [{ clientId: 'z', nome: 'Zapi' }], kind: 'company' }, {
        evolution, dataDir, mcpUrl: 'http://mcp/mcp', log: () => {}, anexos,
        sender: async () => ({ state: 'ok', token: 'smcp_m', clientId: 'z', empresa: 'Zapi', ownerName: 'Maria' }),
        runClaude: async () => ({ result: `Boleto da parcela 1:\nhttps://sankhya-mcp.aponta.cloud/arquivos/${ID1}`, session_id: 'S', num_turns: 3 }),
    });
    await a.onEvent({ event: 'messages.upsert', data: { key: { id: 'IN1', fromMe: false, remoteJid: `${MARIA}@s.whatsapp.net` }, message: { conversation: 'boleto da nota 9876' } } });
    assert.equal(sent.length, 1);
    assert.match(sent[0].text, /Boleto da parcela 1:$/);
    assert.ok(!sent[0].text.includes('arquivos'));
    assert.equal(docs.length, 1);
    assert.equal(docs[0].number, MARIA);
    assert.equal(docs[0].fileName, 'Boleto-1-1.pdf');
}

console.log('whatsapp-anexos: ok');
