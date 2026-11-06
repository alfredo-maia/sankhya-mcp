import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
process.env.INFISICAL_CLIENT_ID = ''; process.env.INFISICAL_CLIENT_SECRET = '';
process.env.SANKHYA_TARGET = 'SOCIAL'; process.env.SANKHYA_MGE_PASS = 'test-only';
const { falhaDeLogin } = await import('../core/login-block.js');
const texto = (t, isError) => ({ ...(isError ? { isError: true } : {}), content: [{ type: 'text', text: t }] });
// Menu da MOTA (06/11/2026): sucesso com "bloqueado": "false" em cada item não é falha de login.
const menu = JSON.stringify({ status: '1', responseBody: { menus: { menuAtivo: { item: [{ descricao: 'Armazéns Gerais', nuControle: '8083', bloqueado: 'false' }] } } } });
assert.equal(falhaDeLogin(texto(menu)), false);
assert.equal(falhaDeLogin(texto('Usuário bloqueado por excesso de tentativas')), false, 'sem isError não trava');
assert.equal(falhaDeLogin(texto('Erro: CORE_E05421 Usuário/Senha inválido', true)), true);
assert.equal(falhaDeLogin(texto('Falha no login Sankhya (usuário LUCAS)', true)), true);
assert.equal(falhaDeLogin(texto('Usuário LUCAS bloqueado', true)), true);
assert.equal(falhaDeLogin(texto('Erro: registro bloqueado para edição', true)), false, '"bloqueado" solto não é login');
assert.match(readFileSync(new URL('../http-server.js', import.meta.url), 'utf8'), /if \(falhaDeLogin\(result\)\) loginBlocked/);

const { pastasDoMenu } = await import('../tools/construtor-telas-crud.js');
const arvore = [{ descricao: 'Financeiro', nuControle: '10', item: [{ descricao: 'Cadastros', nuControle: '11' }, { descricao: 'PIX', nuControle: '12', adicional: 'S', item: { descricao: 'Configuração', nuControle: '13' } }] }];
assert.deepEqual(pastasDoMenu(arvore), ['10 | Financeiro', '11 | Financeiro > Cadastros', '12 | Financeiro > PIX (adicional)', '13 | Financeiro > PIX > Configuração']);
assert.deepEqual(pastasDoMenu(arvore, 'configuracao'), ['13 | Financeiro > PIX > Configuração'], 'filtro ignora acento');
console.log('login-block: OK');
