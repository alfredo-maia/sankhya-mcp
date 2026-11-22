// Sem ERP: o documento do ativador vem do inline do portal
// (SANKHYA_MODULE_ACTIVATION_INLINE) e tem precedência sobre o arquivo.
process.env.SANKHYA_DB_TYPE = 'oracle';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'activation-inline-'));
Object.assign(process.env, {
    INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '',
    SANKHYA_TARGET: 'AGENT_ENV', SANKHYA_PROFILE: 'cli-1',
    SANKHYA_MGE_PASS: 'test-only', SANKHYA_ALLOW_WRITE: 'true',
    SANKHYA_BASE_URL: 'http://erp.test/mge/',
    SANKHYA_LOG_PATH: path.join(dir, 'audit.log'), SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'),
    // nenhum arquivo: só o inline
    SANKHYA_MODULE_ACTIVATION_INLINE: JSON.stringify({ profiles: { 'cli-1': {
        enabled: false, baseUrl: 'http://erp.test', actionId: 1109, activatorModuleId: 264,
        masterEntity: 'DMEXE', cluster: true, expectedNodes: [], activationAttempts: 2 } } }),
});

const { activatorStatus } = await import('../core/module-activation.js');

const st = await activatorStatus();
assert.equal(st.perfil, 'cli-1');
assert.equal(st.entrada, 'profiles.cli-1');
assert.equal(st.cadastroEncontrado, true);
assert.equal(st.actionId, 1109);
assert.equal(st.activatorModuleId, 264);
assert.equal(st.habilitado, false);
// enabled=off + nós vazios -> só REGISTER (cadastro válido para registro, não ativado)
assert.equal(st.cadastroValidoParaRegistro, true);
assert.equal(st.configurado, false);

console.log('activation-inline: OK');
