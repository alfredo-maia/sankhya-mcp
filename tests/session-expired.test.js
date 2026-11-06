import assert from 'node:assert/strict';
process.env.INFISICAL_CLIENT_ID = ''; process.env.INFISICAL_CLIENT_SECRET = '';
process.env.SANKHYA_TARGET = 'SOCIAL'; process.env.SANKHYA_MGE_PASS = 'test-only';
const { looksLikeSessionExpired } = await import('../core/session.js');
// Resposta real da homologação SOCIAL (06/11/2026): base64 de "Não autorizado." com \n no fim.
const real = '<?xml version="1.0" encoding="UTF-8"?>\n<serviceResponse serviceName="TelasAdicionais.exportarEntidade" status="3" pendingPrinting="false" transactionId="X"><statusMessage><![CDATA[TuNvIGF1dG9yaXphZG8u\n]]></statusMessage></serviceResponse>';
assert.equal(looksLikeSessionExpired(real), true, 'base64 com quebra de linha');
assert.equal(looksLikeSessionExpired(real.replace('TuNvIGF1dG9yaXphZG8u\n', 'TuNvIGF1dG9yaXphZG8u')), true, 'base64 sem quebra');
assert.equal(looksLikeSessionExpired(real.replace('TuNvIGF1dG9yaXphZG8u\n', 'Não autorizado.')), true, 'texto puro');
assert.equal(looksLikeSessionExpired(real.replace('status="3"', 'status="1"')), false, 'sucesso');
assert.equal(looksLikeSessionExpired(real.replace('TuNvIGF1dG9yaXphZG8u\n', Buffer.from('Campo inválido').toString('base64') + '\n')), false, 'outro erro');
console.log('session-expired: OK');
