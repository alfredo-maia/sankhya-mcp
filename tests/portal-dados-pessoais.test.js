// Lógica da aba "Dados pessoais" do portal (o Node 24 lê o TypeScript direto).
import assert from 'node:assert/strict';
import { filtro, linhas, percentual } from '../portal/web/src/dados-pessoais.ts';
import { dadosLigados, segurancaDoCadastro, segurancaParaSalvar } from '../portal/web/src/seguranca.ts';

// salvar sem mexer mantém as outras opções; ligar e desligar mudam só a medição
const cadastro = { security: { sessionHours: 12, oauthOnly: true, erpPermissions: false, centralCertificacao: 'observar' } };
const form = segurancaDoCadastro(cadastro);
assert.equal(form.secDados, false);
assert.deepEqual(segurancaParaSalvar(form), { ...cadastro.security, dadosPessoais: 'desligada' });
const ligado = segurancaParaSalvar({ ...form, secDados: true });
assert.deepEqual(ligado, { ...cadastro.security, dadosPessoais: 'observar' });
assert.equal(segurancaDoCadastro({ security: ligado }).secDados, true);
assert.equal(segurancaParaSalvar({ ...segurancaDoCadastro({ security: ligado }), secDados: false }).dadosPessoais, 'desligada', 'desligar vai explícito');
for (const vazio of [null, undefined, {}, { security: null }]) {
    assert.equal(dadosLigados(vazio), false);
    assert.deepEqual(segurancaParaSalvar(segurancaDoCadastro(vazio)), { sessionHours: null, oauthOnly: false, erpPermissions: true, centralCertificacao: 'desligada', dadosPessoais: 'desligada' });
}

// sensível primeiro, depois do maior para o menor; zero não aparece e categoria nova não some
const r = { sensiveis: { SAUDE: 2, SINDICATO: 5 }, comuns: { NOME: 10, EMAIL: 0, CPF_CNPJ: 30, NOVA: 1 } };
assert.deepEqual(linhas(r).map((x) => [x.nome, x.sensivel, x.total]), [['Sindicato', true, 5], ['Saúde', true, 2], ['CPF ou CNPJ', false, 30], ['Nome', false, 10], ['NOVA', false, 1]]);

// o arredondamento não esconde um caso
assert.deepEqual([[0, 0], [0, 50], [1, 1000], [1, 2], [999, 1000], [7, 7]].map(([a, b]) => percentual(a, b)), ['0%', '0%', 'menos de 1%', '50%', '99%', '100%']);
assert.deepEqual(filtro('e1', '7', Date.parse('2026-12-26T12:00:00Z')), { empresa: 'e1', de: '2026-12-19T12:00:00.000Z' });
console.log('portal-dados-pessoais: ok');
