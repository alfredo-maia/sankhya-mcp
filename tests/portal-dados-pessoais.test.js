// Lógica da aba "Dados pessoais" do portal (o Node 24 lê o TypeScript direto).
import assert from 'node:assert/strict';
import { avisoProtecao, avisos, dicaMedicao, filtro, linhas, percentual, semMedicao } from '../portal/web/src/dados-pessoais.ts';
import { dadosLigados, segurancaDoCadastro, segurancaParaSalvar } from '../portal/web/src/seguranca.ts';

// salvar sem mexer mantém as outras opções; ligar e desligar mudam só a medição
const cadastro = { security: { sessionHours: 12, oauthOnly: true, erpPermissions: false, centralCertificacao: 'observar' } };
const semProtecao = { mascararDados: false, bloquearSensiveis: false, protegerSegredos: true };
const form = segurancaDoCadastro(cadastro);
assert.equal(form.secDados, false);
assert.deepEqual(segurancaParaSalvar(form), { ...cadastro.security, dadosPessoais: 'desligada', ...semProtecao });
const ligado = segurancaParaSalvar({ ...form, secDados: true });
assert.deepEqual(ligado, { ...cadastro.security, dadosPessoais: 'observar', ...semProtecao });
assert.equal(segurancaDoCadastro({ security: ligado }).secDados, true);
assert.equal(segurancaParaSalvar({ ...segurancaDoCadastro({ security: ligado }), secDados: false }).dadosPessoais, 'desligada', 'desligar vai explícito');
for (const vazio of [null, undefined, {}, { security: null }]) {
    assert.equal(dadosLigados(vazio), false);
    assert.deepEqual(segurancaParaSalvar(segurancaDoCadastro(vazio)), { sessionHours: null, oauthOnly: false, erpPermissions: true, centralCertificacao: 'desligada', dadosPessoais: 'desligada', ...semProtecao });
}

// sensível primeiro, depois do maior para o menor; zero não aparece e categoria nova não some
const r = { sensiveis: { SAUDE: 2, SINDICATO: 5 }, comuns: { NOME: 10, EMAIL: 0, CPF_CNPJ: 30, NOVA: 1 } };
assert.deepEqual(linhas(r).map((x) => [x.nome, x.sensivel, x.total]), [['Sindicato', true, 5], ['Saúde', true, 2], ['CPF ou CNPJ', false, 30], ['Nome', false, 10], ['NOVA', false, 1]]);

// o arredondamento não esconde um caso
assert.deepEqual([[0, 0], [0, 50], [1, 1000], [1, 2], [999, 1000], [7, 7]].map(([a, b]) => percentual(a, b)), ['0%', '0%', 'menos de 1%', '50%', '99%', '100%']);
assert.deepEqual(filtro('e1', '7', Date.parse('2026-12-26T12:00:00Z')), { empresa: 'e1', de: '2026-12-19T12:00:00.000Z' });

// período cortado: avisa sempre e não afirma que nada foi medido, mesmo sem nenhuma medição entre as mais recentes
const cortado = { empresas: [], chamadasLidas: 999, haMais: true }; const inteiro = { empresas: [], chamadasLidas: 3, haMais: false };
assert.match(avisos(cortado, undefined)[0], /só as 999 mais recentes/); assert.deepEqual(avisos(inteiro, undefined), []);
for (const ligada of [true, false]) { assert.match(semMedicao(cortado, ligada), /Pode haver medições mais antigas/); assert.doesNotMatch(semMedicao(cortado, ligada), /Nenhuma consulta medida|Ligue/); }
assert.equal(semMedicao(inteiro, true), 'Nenhuma consulta medida neste período.'); assert.match(semMedicao(inteiro, false), /Ligue a medição/);
assert.equal(avisos(cortado, { ...r, chamadasParciais: 2 }).length, 2); assert.match(avisos(inteiro, { ...r, chamadasParciais: 1 })[0], /^Uma consulta/);
// a mudança só vale para conexões novas, e a tela diz isso
for (const [a, b] of [[true, true], [true, false], [false, true], [false, false]]) assert.match(dicaMedicao(a, b), /reconecta|próxima conexão/);
// proteção: cada botão muda só a própria opção, volta do cadastro e desligar vai explícito
for (const [campo, opcao] of [['secMascarar', 'mascararDados'], ['secBloquear', 'bloquearSensiveis']]) {
    const salvo = segurancaParaSalvar({ ...form, [campo]: true });
    assert.deepEqual(salvo, { ...segurancaParaSalvar(form), [opcao]: true });
    assert.equal(segurancaDoCadastro({ security: salvo })[campo], true);
    assert.equal(segurancaParaSalvar({ ...segurancaDoCadastro({ security: salvo }), [campo]: false })[opcao], false);
}
// senhas: nasce ligada, desligar vai explícito e volta do cadastro
assert.equal(form.secSegredos, true);
const semSenhas = segurancaParaSalvar({ ...form, secSegredos: false });
assert.deepEqual(semSenhas, { ...segurancaParaSalvar(form), protegerSegredos: false });
assert.equal(segurancaDoCadastro({ security: semSenhas }).secSegredos, false);
for (const mudou of [true, false]) assert.match(avisoProtecao(mudou), /reconecta/);
console.log('portal-dados-pessoais: ok');
