import assert from 'node:assert/strict';
import { activationSelection, resolveActivationConfig, resolveRegistrationConfig, resolveInvalidationConfig, nodeTargets, activationStatus } from '../core/activation-config.js';

const entry = (baseUrl, actionId, cluster, expectedNodes) => ({ enabled: true, baseUrl, actionId,
    activatorModuleId: actionId + 100, masterEntity: 'DMEXE', cluster, expectedNodes });
const social = entry('https://social.example.invalid/mge/', 11, true, ['S1', 'S2']);
const rm = entry('https://rm.example.invalid', 22, false, ['R1']);
const document = { profiles: { 'social-prod': social, 'rm-prod': rm, 'social-hom': { ...social, enabled: false } },
    clients: { SOCIAL: social, RM: rm, AGENT_ENV: social } };
const context = (profile, baseUrl) => ({ target: 'AGENT_ENV', profile, baseUrl, root: '/tmp/activation-config-test' });
const s = context('social-prod', 'https://social.example.invalid');
const r = context('rm-prod', 'https://rm.example.invalid/mge/');
assert.equal(resolveActivationConfig(document, s).actionId, 11);
assert.equal(resolveActivationConfig(document, r).actionId, 22);
assert.deepEqual(resolveActivationConfig(document, s).expectedNodes, ['S1', 'S2']);
assert.deepEqual(resolveActivationConfig(document, r).expectedNodes, ['R1']);
assert.equal(resolveActivationConfig(document, s).profile, 'social-prod');
assert.equal(resolveActivationConfig(document, r).profile, 'rm-prod');
assert.throws(() => resolveActivationConfig(document, { ...s, baseUrl: r.baseUrl }), /URL.*difere/);
assert.equal(resolveActivationConfig(document, { ...s, profile: 'social-hom' }), null);
assert.equal(resolveActivationConfig(document, { ...s, profile: 'sem-cadastro' }), null, 'não usa clients.AGENT_ENV como fallback');
assert.equal(resolveActivationConfig(document, { ...s, profile: 'toString' }), null, 'não seleciona propriedades herdadas');
assert.throws(() => activationSelection(document, { target: 'AGENT_ENV' }), /Perfil.*ausente/);
assert.equal(resolveActivationConfig(document, { target: 'SOCIAL', profile: null, baseUrl: s.baseUrl, root: s.root }).actionId, 11);
assert.equal(resolveActivationConfig(document, { target: 'RM', profile: null, baseUrl: r.baseUrl, root: r.root }).actionId, 22);
assert.equal(resolveActivationConfig(null, s), null);
const missing = activationStatus(null, s);
assert.equal(missing.configurado, false);
assert.equal(missing.cadastroEncontrado, false);
assert.equal(missing.entrada, 'profiles.social-prod');
assert.equal(missing.instalacaoNoErpVerificada, false);
const disabled = activationStatus(document, { ...s, profile: 'social-hom' });
assert.equal(disabled.cadastroEncontrado, true);
assert.equal(disabled.habilitado, false);
assert.equal(disabled.actionId, 11);
assert.equal(activationStatus(document, r).configurado, true);
const bootstrap = { profiles: { 'social-prod': { ...social, enabled: false, expectedNodes: [] } } };
assert.equal(resolveActivationConfig(bootstrap, s), null);
assert.equal(resolveRegistrationConfig(bootstrap, s).registrationOnly, true);
assert.deepEqual(resolveRegistrationConfig(bootstrap, s).expectedNodes, []);
assert.equal(activationStatus(bootstrap, s).cadastroValidoParaRegistro, true);
assert.equal(activationStatus(bootstrap, s).configurado, false);
assert.throws(() => resolveRegistrationConfig(bootstrap, { ...s, baseUrl: r.baseUrl }), /URL.*difere/);
assert.equal(resolveRegistrationConfig(bootstrap, { ...s, profile: 'outro' }), null);
assert.throws(() => resolveRegistrationConfig({ profiles: { 'social-prod': { ...social, actionId: 0 } } }, s), /actionId/);
for (const [change, message] of [
    [{ expectedNodes: ['S1'] }, /nós esperados/],
    [{ expectedNodes: ['S1', 'S1'] }, /nós esperados/],
    [{ expectedNodes: ['S1', ' S2'] }, /nós esperados/],
    [{ actionId: 0 }, /actionId/],
    [{ resourceId: '' }, /resourceId/],
    [{ enabled: 'false' }, /enabled/],
    [{ baseUrl: 'https://user:password@social.example.invalid' }, /URL.*inválida/],
    [{ baseUrl: 'https://social.example.invalid?client=other' }, /URL.*inválida/],
]) {
    assert.throws(() => resolveActivationConfig({ profiles: { 'social-prod': { ...social, ...change } } }, s), message);
}
assert.throws(() => resolveActivationConfig({ profiles: { 'rm-prod': { ...rm, expectedNodes: ['R1', 'R2'] } } }, r), /nós esperados/);
// Habilitado sem nós (cadastro refeito antes do REGISTER): erro e status apontam o REGISTER.
const pending = { profiles: { 'social-prod': { ...social, expectedNodes: [] } } };
assert.throws(() => resolveActivationConfig(pending, s), /nós esperados.*mge_modulo_registrar_ativador/s);
const pendingStatus = activationStatus(pending, s);
assert.equal(pendingStatus.configurado, false);
assert.equal(pendingStatus.habilitado, true);
assert.equal(pendingStatus.cadastroValidoParaRegistro, true);
assert.match(pendingStatus.erroConfiguracao, /lista vazia/);
assert.match(pendingStatus.orientacao, /mge_modulo_registrar_ativador/);
const partialStatus = activationStatus({ profiles: { 'social-prod': { ...social, expectedNodes: ['S1'] } } }, s);
assert.match(partialStatus.erroConfiguracao, /ao menos dois em cluster/);
assert.match(partialStatus.orientacao, /mge_modulo_registrar_ativador/);
// INVALIDATE: broadcast de clearCache não depende da lista de nós, mas exige habilitado.
assert.equal(resolveInvalidationConfig(document, s).invalidateOnly, true);
assert.deepEqual(resolveInvalidationConfig(document, s).expectedNodes, ['S1', 'S2']);
// Aceita habilitado com expectedNodes vazio (Social antes do REGISTER), onde o ACTIVATE é bloqueado.
assert.equal(resolveInvalidationConfig(pending, s).invalidateOnly, true);
assert.deepEqual(resolveInvalidationConfig(pending, s).expectedNodes, []);
assert.throws(() => resolveActivationConfig(pending, s), /nós esperados/s, 'ACTIVATE continua bloqueado sem nós');
// Desabilitado e cadastro ausente retornam null (não dá para invalidar sem habilitar).
assert.equal(resolveInvalidationConfig(document, { ...s, profile: 'social-hom' }), null);
assert.equal(resolveInvalidationConfig(document, { ...s, profile: 'sem-cadastro' }), null);
assert.equal(resolveInvalidationConfig(bootstrap, s), null, 'cadastro desabilitado não habilita invalidação');
// Binding e cluster inválidos ainda barram.
assert.throws(() => resolveInvalidationConfig(document, { ...s, baseUrl: r.baseUrl }), /URL.*difere/);
assert.throws(() => resolveInvalidationConfig({ profiles: { 'social-prod': { ...social, cluster: 'sim' } } }, s), /cluster/);
// clusterInvalidation: 'internal' faz o upload gerenciado usar o fan-out interno (sem VPN).
assert.equal(resolveActivationConfig({ profiles: { 'social-prod': { ...social, clusterInvalidation: 'internal' } } }, s).clusterInvalidation, 'internal');
assert.throws(() => resolveActivationConfig({ profiles: { 'social-prod': { ...social, clusterInvalidation: 'nope' } } }, s), /clusterInvalidation/);
// nodeTargets: derivação dos IPs/hosts para a invalidação nó-a-nó.
assert.deepEqual(nodeTargets({ baseUrl: 'http://pub.example:8180', expectedNodes: ['10.0.0.1', '10.0.0.2'] }),
    [{ node: '10.0.0.1', url: 'http://10.0.0.1:8180' }, { node: '10.0.0.2', url: 'http://10.0.0.2:8180' }]);
// sem porta na baseUrl → URL do nó sem porta.
assert.deepEqual(nodeTargets({ baseUrl: 'https://pub.example', expectedNodes: ['10.0.0.1'] }),
    [{ node: '10.0.0.1', url: 'https://10.0.0.1' }]);
// nodeUrls explícito tem precedência e normaliza a barra final.
assert.deepEqual(nodeTargets({ baseUrl: 'http://pub.example:8180', expectedNodes: ['x'], nodeUrls: ['http://a:9/', 'https://b:8443'] }),
    [{ node: 'a', url: 'http://a:9' }, { node: 'b', url: 'https://b:8443' }]);
// nodeUrls inválido é barrado na validação da configuração.
assert.throws(() => resolveActivationConfig({ profiles: { 'social-prod': { ...social, nodeUrls: ['não-é-url'] } } }, s), /nodeUrls/);
assert.throws(() => resolveActivationConfig({ profiles: { 'social-prod': { ...social, nodeUrls: [] } } }, s), /nodeUrls/);
assert.deepEqual(resolveActivationConfig({ profiles: { 'social-prod': { ...social, nodeUrls: ['http://10.0.0.1:8180', 'http://10.0.0.2:8180'] } } }, s).nodeUrls,
    ['http://10.0.0.1:8180', 'http://10.0.0.2:8180']);
console.log('OK: seleção por perfil + URL, cluster/nó único, configuração desabilitada e compatibilidade de targets diretos.');
