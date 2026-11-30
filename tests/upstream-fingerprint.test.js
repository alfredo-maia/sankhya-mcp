// Pool de filhos do gateway: editar o cadastro do cliente no portal (usuário,
// senha, URL, ativador...) precisa trocar o filho na próxima sessão. Antes só o
// ativador entrava na impressão, e um usuário corrigido no portal continuava
// logando com o usuário antigo até o gateway reiniciar.
import assert from 'node:assert/strict';
import { upstreamFingerprint, credentialTag, CONNECTION_KEYS } from '../core/upstream-fingerprint.js';

const base = {
    SANKHYA_BASE_URL: 'http://erp.exemplo:8380',
    SANKHYA_MGE_USER: 'alfredo',
    SANKHYA_MGE_PASS: 'senha-a',
    SANKHYA_DB_TYPE: 'oracle',
    SANKHYA_MODULE_ACTIVATION_INLINE: '{"profiles":{}}',
    SANKHYA_COOKIES_PATH: '/tmp/a/cookies-x.json',
    SANKHYA_LOG_PATH: '/tmp/a/audit.log',
    SANKHYA_READONLY_REASON: '',
};
const fp = upstreamFingerprint(base);

// determinística e só hash (nada de senha em claro)
assert.equal(upstreamFingerprint({ ...base }), fp);
assert.match(fp, /^[a-f0-9]{64}$/);
assert.ok(!fp.includes('senha-a'));

// cada campo de conexão troca o filho — inclusive o caso real (usuário corrigido)
assert.notEqual(upstreamFingerprint({ ...base, SANKHYA_MGE_USER: 'SUP' }), fp, 'usuário editado no portal');
assert.notEqual(upstreamFingerprint({ ...base, SANKHYA_MGE_PASS: 'senha-b' }), fp, 'senha');
assert.notEqual(upstreamFingerprint({ ...base, SANKHYA_BASE_URL: 'http://outro:8380' }), fp, 'URL');
assert.notEqual(upstreamFingerprint({ ...base, SANKHYA_MODULE_ACTIVATION_INLINE: '{"x":1}' }), fp, 'ativador (comportamento anterior preservado)');
for (const key of CONNECTION_KEYS) {
    assert.notEqual(upstreamFingerprint({ ...base, [key]: `${base[key] ?? ''}-mudou` }), fp, key);
}

// o que varia por token NÃO troca o filho (evita tokens do mesmo cliente se derrubarem)
assert.equal(upstreamFingerprint({ ...base, SANKHYA_COOKIES_PATH: '/tmp/b/cookies-y.json', SANKHYA_LOG_PATH: '/tmp/b/audit.log' }), fp);
assert.equal(upstreamFingerprint({ ...base, SANKHYA_READONLY_REASON: 'token' }), fp);

// ausente e vazio são a mesma coisa
assert.equal(upstreamFingerprint({ ...base, SANKHYA_RELAY_ACTION_ID: '' }), upstreamFingerprint(base));

// arquivo de sessão separado por credencial
const tag = credentialTag('http://erp:8380', 'alfredo', 'a');
assert.match(tag, /^[a-f0-9]{16}$/);
assert.equal(credentialTag('http://erp:8380', 'alfredo', 'a'), tag);
assert.notEqual(credentialTag('http://erp:8380', 'SUP', 'a'), tag, 'usuário novo = sessão nova');
assert.notEqual(credentialTag('http://erp:8380', 'alfredo', 'b'), tag);
assert.notEqual(credentialTag('http://outro:8380', 'alfredo', 'a'), tag);

console.log('upstream-fingerprint: ok');
