// Pop-up de confirmação de Botão de Ação: o agente precisa "clicar Sim".
// Resposta REAL da Social homologação (botão 1090, Transferência de Locais, 2026-11-30):
// o ERP cancela com clientEvent br.com.sankhya.actionbutton.clientconfirm e espera o reenvio
// com __ESCOLHA_SIMNAO__/__CONFIRMACAO__ na sequence (ServerSideAction/ActionButtonsSPBean 4.14).
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { confirmationParams, pendingConfirmation, withConfirmationPrompt, CLIENT_CONFIRM_EVENT } from '../core/action-button-confirm.js';

const javaCall = { actionID: '1090', masterEntityName: 'CabecalhoNota', rows: { row: { field: { $: '28', fieldName: 'NUNOTA' } } },
    params: { param: [{ $: '12378', type: 'I', paramName: 'P_CODPROD' }] } };
const real = { serviceName: 'ActionButtonsSP.executeJava', status: '0', pendingPrinting: 'false', transactionId: '6202C711297E2C15D232A834CD0A1EE7',
    statusMessage: "Erro interno: O serviço 'ActionButtonsSP.executeJava' foi cancelado e há ClientEvents não registrados nesta aplicação:\nbr.com.sankhya.actionbutton.clientconfirm\n",
    clientEvents: [{ id: CLIENT_CONFIRM_EVENT, event: { sequence: '0', showNoOption: 'S', javaCall,
        title: { $: 'Transferência de Locais - Produto 12378 - ZM571' },
        message: { $: 'Olá <b>SUP</b>\n\nSerá realizada a Transferência de Locais para o produto abaixo:\n\n<b>Produto: </b>12378 - ZM571\n' } } }] };

// 1) detecta o pop-up e limpa o HTML
const p = pendingConfirmation(real);
assert.deepEqual({ ...p, mensagem: undefined }, { sequencia: 0, permiteNao: true, titulo: 'Transferência de Locais - Produto 12378 - ZM571', mensagem: undefined });
assert.match(p.mensagem, /^Olá SUP\n\nSerá realizada a Transferência de Locais/);
assert.doesNotMatch(p.mensagem, /<b>/);

// 2) resposta ao agente: instruções + respostas prontas, sem o "Erro interno" enganoso
const out = withConfirmationPrompt(real);
assert.deepEqual(out.confirmacaoPendente.respostasConfirmacao, [{ sequencia: 0, resposta: 'S', simNao: true }]);
assert.match(out.confirmacaoPendente.comoResponder, /MESMOS argumentos/);
assert.match(out.confirmacaoPendente.comoResponder, /"N" para responder Não/);
assert.equal(out.statusMessage, undefined);
assert.equal(out.transactionId, real.transactionId);

// 3) segunda pergunta em série: acumula a anterior e adiciona a nova
const second = structuredClone(real); second.clientEvents[0].event.sequence = '1'; second.clientEvents[0].event.showNoOption = 'N';
const out2 = withConfirmationPrompt(second, [{ sequencia: 0, resposta: 'S', simNao: true }]);
assert.deepEqual(out2.confirmacaoPendente.respostasConfirmacao, [{ sequencia: 0, resposta: 'S', simNao: true }, { sequencia: 1, resposta: 'S', simNao: false }]);
assert.match(out2.confirmacaoPendente.comoResponder, /não tem Não/);

// 4) sem pop-up: resposta intacta (mesmo objeto)
const ok = { status: '1', statusMessage: 'Transferência concluída' };
assert.equal(withConfirmationPrompt(ok), ok);
assert.equal(pendingConfirmation({ status: '0', statusMessage: 'FORBIDDEN' }), null);
// clientEvents no formato { clientEvent: ... }
assert.equal(pendingConfirmation({ clientEvents: { clientEvent: { id: CLIENT_CONFIRM_EVENT, event: { sequence: '2', showNoOption: 'N' } } } }).sequencia, 2);

// 5) parâmetros nativos (o que a tela do ERP reenvia)
assert.deepEqual(confirmationParams([{ sequencia: 0, resposta: 's', simNao: true }]),
    [{ type: 'S', paramName: '__ESCOLHA_SIMNAO__', sequence: '0', $: 'S' }]);
assert.deepEqual(confirmationParams([{ sequencia: 3, resposta: 'S', simNao: false }]),
    [{ type: 'S', paramName: '__CONFIRMACAO__', sequence: '3', $: 'S' }]);
assert.deepEqual(confirmationParams(undefined), []);
assert.throws(() => confirmationParams([{ sequencia: 0, resposta: 'N', simNao: false }]), /só tem "Sim"/);
assert.throws(() => confirmationParams([{ sequencia: 0, resposta: 'talvez', simNao: true }]), /"S" ou "N"/);
assert.throws(() => confirmationParams([{ sequencia: -1, resposta: 'S', simNao: true }]), /inteiro >= 0/);
assert.throws(() => confirmationParams([{ sequencia: 0, resposta: 'S' }]), /simNao é obrigatório/);
assert.throws(() => confirmationParams([{ sequencia: 0, resposta: 'S', simNao: true }, { sequencia: 0, resposta: 'S', simNao: true }]), /repetida/);
assert.throws(() => confirmationParams({ sequencia: 0 }), /lista/);

// 6) a ferramenta em dry-run monta o javaCall com a resposta junto dos parâmetros do botão
const dir = mkdtempSync(path.join(tmpdir(), 'btn-confirm-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'AGENT_ENV', SANKHYA_PROFILE: 'perfil-a',
    SANKHYA_MGE_PASS: 'test-only', SANKHYA_ALLOW_WRITE: 'true', SANKHYA_BASE_URL: 'http://127.0.0.1:9',
    SANKHYA_LOG_PATH: path.join(dir, 'audit.log'), SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json') });
const { default: tools } = await import('../tools/botoes.js');
const tool = tools.find(t => t.definition.name === 'mge_executar_botao_acao');
assert.ok(tool.definition.inputSchema.properties.respostasConfirmacao);
const dry = await tool.handler({ actionID: '1090', tipo: 'RJ', masterEntityName: 'CabecalhoNota', linhasSelecionadas: [{ NUNOTA: 28 }],
    parametros: { P_CODPROD: 12378, OBS: 'x' }, respostasConfirmacao: [{ sequencia: 0, resposta: 'S', simNao: true }] });
const dryText = dry.content.map(c => c.text).join('\n');
const body = JSON.parse(dryText.slice(dryText.indexOf('{')));
const params = JSON.stringify(body).match(/"param":(\[[^\]]*\])/)[1];
assert.deepEqual(JSON.parse(params), [
    { type: 'I', paramName: 'P_CODPROD', $: '12378' }, { type: 'S', paramName: 'OBS', $: 'x' },
    { type: 'S', paramName: '__ESCOLHA_SIMNAO__', sequence: '0', $: 'S' }]);
// resposta inválida para antes de qualquer chamada
await assert.rejects(tool.handler({ actionID: '1', tipo: 'RJ', masterEntityName: 'X', linhasSelecionadas: [], respostasConfirmacao: [{ sequencia: 0, resposta: 'X', simNao: true }], confirm: true }), /"S" ou "N"/);

// 7) mesmo mecanismo em Script (runScript) e Procedure (stpCall): provado ao vivo na Social homologação
//    (botões 1092 SC e 1094 SP, duas perguntas em série, Sim/Não chegando à rotina).
for (const [tipo, el, extra] of [['SC', 'runScript', {}], ['SP', 'stpCall', { procName: 'STP_X' }]]) {
    const r = await tool.handler({ actionID: '1', tipo, masterEntityName: 'AD_X', linhasSelecionadas: [{ CODIGO: 1 }], ...extra,
        respostasConfirmacao: [{ sequencia: 0, resposta: 'N', simNao: true }, { sequencia: 1, resposta: 'S', simNao: false }] });
    const t = r.content.map(c => c.text).join('\n'); const b = JSON.parse(t.slice(t.indexOf('{')));
    const call = JSON.stringify(b).includes(`"${el}"`) ? JSON.parse(JSON.stringify(b).match(new RegExp(`"param":(\\[[^\\]]*\\])`))[1]) : null;
    assert.deepEqual(call, [{ type: 'S', paramName: '__ESCOLHA_SIMNAO__', sequence: '0', $: 'N' }, { type: 'S', paramName: '__CONFIRMACAO__', sequence: '1', $: 'S' }], tipo);
}

// 8) o guia que o agente consulta antes de mexer com botões ensina o pop-up e os formatos que executam
{
    const { GUIAS: guias } = await import('../core/guias.js');
    const txt = JSON.stringify(guias);
    for (const re of [/confirmacaoPendente/, /respostasConfirmacao/, /ACT_ESCOLHER_SIMNAO/, /Nunca passe a resposta dentro de parametros/,
        /runScript entityName=/, /dbCall name=\\"PROC\\" rootEntity=/]) assert.match(txt, re);
}

console.log('action-button-confirm: ok');
