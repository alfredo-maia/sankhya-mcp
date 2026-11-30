// FORBIDDEN ao executar botão de ação: anexa o diagnóstico (Autorização de
// Customizações) sem esconder a resposta original; o resto passa intacto.
import assert from 'node:assert/strict';
import { statusMessageOf, isForbidden, withForbiddenDiagnostic } from '../core/action-button-diagnostic.js';

// JSON real da Social homologação (executeJava do 1084/1088 com linha DMEXE com DML)
const forbiddenJson = { serviceName: 'ActionButtonsSP.executeJava', status: '0', pendingPrinting: 'false',
    transactionId: 'BC0D03791D9959E3A08154735B2BBB46', statusMessage: 'FORBIDDEN' };
assert.equal(isForbidden(forbiddenJson), true);
const out = withForbiddenDiagnostic(forbiddenJson, { comLinhas: true });
assert.equal(out.statusMessage, 'FORBIDDEN', 'resposta original preservada');
assert.equal(out.transactionId, forbiddenJson.transactionId);
assert.match(out.diagnostico.causa, /Autorização de Customizações/);
assert.match(out.diagnostico.detalhe, /DML/);
assert.ok(out.diagnostico.oQueFazer.some(s => /Não repita/.test(s)));
assert.ok(out.diagnostico.oQueFazer.some(s => /outra linha sem DML/.test(s)));

// sem linhas: não sugere trocar de linha
const semLinha = withForbiddenDiagnostic(forbiddenJson, { comLinhas: false });
assert.match(semLinha.diagnostico.detalhe, /Nenhuma linha/);
assert.ok(!semLinha.diagnostico.oQueFazer.some(s => /outra linha/.test(s)));

// statusMessage como objeto { $ } e em base64
assert.equal(isForbidden({ status: '0', statusMessage: { $: 'FORBIDDEN' } }), true);
assert.equal(isForbidden({ status: '0', statusMessage: Buffer.from('FORBIDDEN').toString('base64') }), true);

// XML cru do callXml (executeSTP), com e sem base64
const xmlB64 = `<?xml version="1.0"?><serviceResponse serviceName="ActionButtonsSP.executeSTP" status="0"><statusMessage><![CDATA[${Buffer.from('FORBIDDEN').toString('base64')}]]></statusMessage></serviceResponse>`;
assert.equal(statusMessageOf(xmlB64), 'FORBIDDEN');
const xmlOut = withForbiddenDiagnostic(xmlB64, { comLinhas: true });
assert.equal(xmlOut.respostaOriginal, xmlB64, 'XML original preservado');
assert.ok(xmlOut.diagnostico);
assert.equal(isForbidden('<serviceResponse status="0"><statusMessage>FORBIDDEN</statusMessage></serviceResponse>'), true);

// outras respostas passam intactas (mesma referência)
const ok = { status: '1', statusMessage: 'L:1 C:1' };
assert.equal(withForbiddenDiagnostic(ok, { comLinhas: true }), ok);
const outroErro = { status: '0', statusMessage: '<b>Regra Personalizada:</b><br>"dwfFacade" is not defined.' };
assert.equal(withForbiddenDiagnostic(outroErro), outroErro);
const npe = { status: '0', statusMessage: 'java.lang.NullPointerException' };
assert.equal(withForbiddenDiagnostic(npe), npe);
assert.equal(isForbidden({ status: '0', statusMessage: 'Acesso FORBIDDEN parcial' }), false, 'só a mensagem exata');
assert.equal(isForbidden(undefined), false);
assert.equal(isForbidden(''), false);
// texto comum que por acaso é base64 válido não vira outra coisa
assert.equal(statusMessageOf({ statusMessage: 'Erro interno.' }), 'Erro interno.');

console.log('action-button-diagnostic: ok');
