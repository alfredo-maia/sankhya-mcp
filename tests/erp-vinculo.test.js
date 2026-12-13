// Recusa por falta de vínculo no MCP normal: o gateway pede ao portal o CODUSU (já confirmado) ou o
// link de confirmação (core/erp-vinculo.js).
import assert from 'node:assert/strict';
import { criarVinculo, textoComLink } from '../core/erp-vinculo.js';

const resposta = (status, corpo) => ({ ok: status === 200, status, json: async () => corpo });
const URL_OK = 'https://snkia.exemplo/?entrar=AbCdEfGhIjKlMnOpQrStUvWx';

// 1) credencial da própria sessão vai ao portal (token de agente ou OAuth) com a empresa ativa
{
    const chamadas = [];
    const v = criarVinculo({ chamar: async (p, body) => { chamadas.push({ p, body }); return resposta(200, { codUsu: 51 }); } });
    assert.deepEqual(await v({ kind: 'agent', token: 'smcp_x' }, 'c1'), { codUsu: 51 });
    assert.deepEqual(await v({ kind: 'oauth', token: 'oa_y' }, 'c1'), { codUsu: 51 });
    assert.deepEqual(chamadas, [
        { p: '/internal/sankhya-vinculo', body: { agentToken: 'smcp_x', clientId: 'c1' } },
        { p: '/internal/sankhya-vinculo', body: { oauthToken: 'oa_y', clientId: 'c1' } },
    ]);
}

// 2) sem token ou sem empresa: nem chama o portal
{
    let n = 0;
    const v = criarVinculo({ chamar: async () => { n++; return resposta(200, { codUsu: 1 }); } });
    assert.equal(await v(null, 'c1'), null);
    assert.equal(await v({ kind: 'agent' }, 'c1'), null);
    assert.equal(await v({ kind: 'agent', token: 't' }, '-'), null);
    assert.equal(await v({ kind: 'agent', token: 't' }, null), null);
    assert.equal(n, 0);
}

// 3) link: só https com ?entrar=<id>; qualquer outra coisa (ou erro do portal) = recusa de sempre
{
    const com = (corpo, status = 200) => criarVinculo({ chamar: async () => resposta(status, corpo) })({ kind: 'agent', token: 't' }, 'c1');
    assert.deepEqual(await com({ url: URL_OK, empresa: 'Social (homologacao)', minutos: 60 }), { url: URL_OK, empresa: 'Social (homologacao)', minutos: 60 });
    for (const url of ['http://snkia.exemplo/?entrar=AbCdEfGhIjKlMnOpQrStUvWx', 'javascript:alert(1)', 'https://x/?entrar=curto', `${URL_OK} injeção`, 'https://evil/x']) {
        assert.equal(await com({ url }), null, url);
    }
    assert.equal(await com({ codUsu: 5 }, 403), null);
    assert.equal(await com({}), null);
    assert.equal(await criarVinculo({ chamar: async () => { throw new Error('portal fora'); } })({ kind: 'agent', token: 't' }, 'c1'), null);
}

// 4) texto: link e empresa; a senha é da pessoa, na página
{
    const t = textoComLink({ url: URL_OK, empresa: 'Social (homologacao)', minutos: 60 });
    assert.match(t, /^RECUSADO: o seu usuário do Sankhya ainda não foi confirmado na empresa Social \(homologacao\)\./);
    assert.ok(t.includes(URL_OK));
    assert.match(t, /uso único, vale 60 min/);
    assert.match(t, /nunca peça nem digite a senha por ela/);
    assert.match(t, /não precisa reconectar/);
}

console.log('erp-vinculo: ok');
