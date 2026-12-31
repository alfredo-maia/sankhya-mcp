// Transporte API Gateway (#141), sem rede: callJson/callXml vão para
// api.sankhya.com.br/gateway/v1/<módulo>/service.sbr com Bearer, sem login legado,
// renovam o token e repetem uma vez só quando a chamada não rodou (401 ou status 3).
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'gateway-transport-test-'));
Object.assign(process.env, {
    INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '',
    SANKHYA_TARGET: 'AGENT_ENV', SANKHYA_PROFILE: 'cli-gw-teste',
    // modo gateway: sem usuário e senha do ERP (o processo não pode encerrar por isso)
    SANKHYA_MGE_USER: '', SANKHYA_MGE_PASS: '',
    SANKHYA_BASE_URL: 'https://api.sankhya.com.br',
    SANKHYA_TRANSPORT: 'gateway',
    SANKHYA_GATEWAY_CLIENT_ID: 'cid', SANKHYA_GATEWAY_CLIENT_SECRET: 'csec', SANKHYA_GATEWAY_X_TOKEN: 'xtok',
    SANKHYA_GATEWAY_CONFIG: path.join(dir, 'nao-existe.json'),
    SANKHYA_LOG_PATH: path.join(dir, 'audit.log'), SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'),
});

const { default: axios } = await import('axios');
const { callJson, callXml } = await import('../core/http.js');
const { getSession } = await import('../core/session.js');
const { resetGatewayConfigCache } = await import('../core/gateway.js');

let posts = [];
let auths = 0;
let tokenSeq = 0;
let expiresIn = 300;
let onService = () => ({ data: { status: '1', responseBody: { rows: [[1]] } } });

axios.post = async (url, body, opts = {}) => {
    const u = String(url);
    if (u === 'https://api.sankhya.com.br/authenticate') {
        auths++;
        // credenciais no corpo e X-Token no cabeçalho, como manda a documentação
        assert.match(String(body), /client_id=cid/);
        assert.match(String(body), /client_secret=csec/);
        assert.match(String(body), /grant_type=client_credentials/);
        assert.equal(opts.headers['X-Token'], 'xtok');
        return { data: { access_token: `jwt-${++tokenSeq}`, expires_in: expiresIn } };
    }
    posts.push({ url: u, body, headers: opts.headers });
    return onService(u, body, opts);
};

function reset() { posts = []; auths = 0; tokenSeq = 0; expiresIn = 300; resetGatewayConfigCache(); }

// 1. JSON pelo Gateway: URL, Bearer, sem mgeSession, sem cookie, sem login legado
{
    reset();
    const r = await callJson('DbExplorerSP.executeQuery', { sql: 'SELECT 1 FROM DUAL' });
    assert.equal(r.ok, true);
    assert.equal(posts.length, 1);
    const p = posts[0];
    assert.equal(p.url, 'https://api.sankhya.com.br/gateway/v1/mge/service.sbr?serviceName=DbExplorerSP.executeQuery&outputType=json');
    assert.equal(p.headers.Authorization, 'Bearer jwt-1');
    assert.equal(p.headers.Cookie, undefined);
    assert.doesNotMatch(p.url, /mgeSession|MobileLoginSP/);
    assert.deepEqual(p.body, { serviceName: 'DbExplorerSP.executeQuery', requestBody: { sql: 'SELECT 1 FROM DUAL' } });
    // token reaproveitado enquanto vale
    await callJson('DbExplorerSP.executeQuery', { sql: 'SELECT 2 FROM DUAL' });
    assert.equal(auths, 1, 'um login só enquanto o token vale');
}

// 2. módulo mgecom e resourceID seguem na URL
{
    reset();
    await callJson('CACSP.algo', {}, { module: 'mgecom', resourceID: 'br.com.sankhya.menu.adicional.DMEXE' });
    assert.equal(posts[0].url, 'https://api.sankhya.com.br/gateway/v1/mgecom/service.sbr?serviceName=CACSP.algo&outputType=json&resourceID=br.com.sankhya.menu.adicional.DMEXE');
}

// 3. XML pelo Gateway
{
    reset();
    onService = () => ({ data: '<serviceResponse status="1"><responseBody/></serviceResponse>' });
    const r = await callXml('CRUDServiceProvider.loadRecords', '<serviceRequest/>');
    assert.equal(r.ok, true);
    assert.equal(posts[0].url, 'https://api.sankhya.com.br/gateway/v1/mge/service.sbr?serviceName=CRUDServiceProvider.loadRecords');
    assert.equal(posts[0].headers.Authorization, 'Bearer jwt-1');
    assert.equal(posts[0].headers['Content-Type'], 'text/xml;charset=UTF-8');
    assert.equal(posts[0].body, '<serviceRequest/>');
}

// 4. 401 do Gateway: token novo e repete uma vez só
{
    reset();
    let n = 0;
    onService = () => { n++; const e = new Error('401'); e.response = { status: 401 }; throw e; };
    await assert.rejects(() => callJson('DbExplorerSP.executeQuery', { sql: 'x' }), /401/);
    assert.equal(n, 2, 'uma repetição depois do 401');
    assert.equal(auths, 2, 'a repetição usa token novo');
    assert.equal(posts[1].headers.Authorization, 'Bearer jwt-2');
}

// 4b. gravação: só repete quando a recusa é do próprio Gateway ou do Sankhya
for (const [resposta, vezes] of [
    [{ http: 401 }, 1], [{ http: 401, data: '<html>proibido</html>' }, 1], [{ http: 401, data: { error: { codigo: 'GTW3403', descricao: 'Token expirado' } } }, 2],
    [{ http: 401, data: { error: { descricao: 'Token expirado' } } }, 1], [{ http: 401, data: { error: { codigo: '401', descricao: 'Unauthorized' } } }, 1], [{ http: 401, data: '<erro><descricao>Token expirado</descricao></erro>' }, 1], [{ http: 401, data: '<erro><codigo>GTW3403</codigo></erro>' }, 2],
    [{ data: { status: 3, statusMessage: 'desconhecida' } }, 1], [{ data: { status: '3' } }, 1], [{ data: '<html>login</html>' }, 1], [{ data: { status: '3', statusMessage: 'Não autorizado.' } }, 2],
]) {
    reset();
    let n = 0;
    onService = (url) => {
        if (++n > 1) return { data: { status: '1', responseBody: {} } };
        if (!resposta.http) return { data: resposta.data };
        throw Object.assign(new Error(`HTTP ${resposta.http}`), { config: { url }, request: {}, response: { status: resposta.http, data: resposta.data } });
    };
    const r = await callJson('CACSP.incluirNota', {}).catch((e) => e);
    assert.deepEqual([resposta, n, r.ok === true], [resposta, vezes, vezes === 2]);
    // recusada ou não, a próxima chamada sai com token novo
    await callJson('DbExplorerSP.executeQuery', { sql: 'x' });
    assert.equal(posts.at(-1).headers.Authorization, 'Bearer jwt-2', JSON.stringify(resposta));
    if (resposta.http || typeof resposta.data === 'string') assert.equal(/pode ter sido conclu/.test(r.message ?? ''), vezes === 1);
}

// 5. status 3 (recusado antes de rodar): token novo e repete uma vez
{
    reset();
    let n = 0;
    onService = () => (++n === 1 ? { data: { status: '3', statusMessage: 'Não autorizado.' } } : { data: { status: '1', responseBody: {} } });
    const r = await callJson('ActionButtonsSP.executeJava', {}, { retrySession: 'status3' });
    assert.equal(r.ok, true);
    assert.equal(n, 2);
    assert.equal(auths, 2);
}

// 6. erro da própria ação (status 0) nunca repete; retrySession false não repete no status 3
{
    reset();
    let n = 0;
    onService = () => { n++; return { data: { status: '0', statusMessage: 'Usuário não autorizado a executar a ação' } }; };
    const r = await callJson('ActionButtonsSP.executeJava', {}, { retrySession: 'status3' });
    assert.equal(r.ok, false);
    assert.equal(n, 1, 'erro da ação não repete');
    n = 0;
    onService = () => { n++; return { data: { status: '3' } }; };
    await callJson('X.y', {}, { retrySession: false });
    assert.equal(n, 1, 'retrySession false não repete');
}

// 7. erro HTTP que não é 401 não repete
{
    reset();
    let n = 0;
    onService = () => { n++; const e = new Error('500'); e.response = { status: 500 }; throw e; };
    await assert.rejects(() => callJson('X.y', {}), /500/);
    assert.equal(n, 1);
}

// 7b. recusa da camada do Gateway (GTW...) chega com código e descrição
{
    reset();
    onService = () => { const e = new Error('Request failed with status code 400'); e.response = { status: 400, data: { fieldSet: null, error: { codigo: 'GTW2509', descricao: 'O atributo offsetPage é obrigatório para este tipo de consulta.' } } }; throw e; };
    const r = await callJson('CRUDServiceProvider.loadRecords', {});
    assert.equal(r.ok, false);
    assert.match(r.error, /API Gateway recusou a chamada \(GTW2509\): O atributo offsetPage/);
    onService = () => { const e = new Error('Request failed with status code 400'); e.response = { status: 400, data: '<ErpResponseBodyDTO><error><codigo>GTW2509</codigo><descricao>offsetPage obrigatório</descricao></error></ErpResponseBodyDTO>' }; throw e; };
    await assert.rejects(() => callXml('CRUDServiceProvider.loadRecords', '<x/>'), /GTW2509\): offsetPage obrigatório/);
    assert.equal(posts.length, 2, 'recusa do Gateway não repete');
}

// 8. token renovado antes de vencer (validade curta < margem de 15 s)
{
    reset();
    expiresIn = 10;
    onService = () => ({ data: { status: '1' } });
    await callJson('X.y', {});
    await callJson('X.y', {});
    assert.equal(auths, 2, 'token perto de vencer é renovado');
    assert.equal(posts[1].headers.Authorization, 'Bearer jwt-2');
}

// 9. chamadas paralelas compartilham uma autenticação
{
    reset();
    onService = () => ({ data: { status: '1' } });
    await Promise.all([callJson('A.a', {}), callJson('B.b', {}), callJson('C.c', {})]);
    assert.equal(auths, 1);
}

// 10. operações que dependem de JSESSIONID recusam com motivo claro
await assert.rejects(() => getSession(), /modo API Gateway/);

// 11. login legado manual e log do servidor recusam antes de qualquer chamada
{
    reset();
    const { default: generic } = await import('../tools/generic.js');
    const login = generic.find((t) => t.definition.name === 'mge_mobile_login');
    const r = await login.handler({ nomusu: 'SUP', interno: 'segredo' });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /modo API Gateway/);
    assert.equal(posts.length, 0, 'usuário e senha não saem do processo');
}

// 12. loadRecords sem offsetPage: o MCP pagina pelo Gateway e devolve tudo junto (#143)
{
    reset();
    onService = (u, body) => {
        const n = Number(/offsetPage="(\d+)"/.exec(String(body))?.[1]);
        const ids = n === 0 ? Array.from({ length: 50 }, (_, i) => i + 1) : [51, 52];
        return { data: `<serviceResponse status="1"><responseBody><entities total="${ids.length}" hasMoreResult="${n === 0}" offsetPage="${n}"><metadata/>${ids.map((i) => `<entity><f0>${i}</f0></entity>`).join('')}</entities></responseBody></serviceResponse>` };
    };
    const r = await callXml('CRUDServiceProvider.loadRecords', '<serviceRequest><requestBody><dataSet rootEntity="Parceiro"><criteria><expression>1=1</expression></criteria></dataSet></requestBody></serviceRequest>');
    assert.equal(posts.length, 2);
    assert.match(String(posts[0].body), /<dataSet offsetPage="0" rootEntity="Parceiro">/);
    assert.match(r.data, /<entities total="52">/);
    assert.equal((r.data.match(/<entity>/g) || []).length, 52);
}

// 13. ferramentas de leitura que dependem de sessão recusam antes de chamar o ERP
{
    reset();
    const { default: telas } = await import('../tools/construtor-telas.js');
    const exportar = telas.find((t) => t.definition.name === 'mge_tela_exportar_entidade');
    await assert.rejects(() => exportar.handler({ nuInstancia: 2 }), /modo API Gateway/);
    const { default: logs } = await import('../tools/servidor-log.js');
    const log = logs.find((t) => t.definition.name === 'mge_servidor_log');
    const r = await log.handler({ contem: 'Exception' });
    assert.match(JSON.stringify(r), /modo API Gateway/);
    assert.equal(posts.length, 0, 'nada foi enviado ao ERP');

    const { default: modulos } = await import('../tools/modulos.js');
    const jar = await modulos.find((t) => t.definition.name === 'mge_modulo_baixar_jar').handler({ codModulo: 1, codJar: 1 });
    // desde o #159 lê por SQL em vez de recusar; sem registro válido em TSIJAR, não entrega nada (jar-download-gateway.test.js)
    assert.equal(jar.isError, true);
    assert.match(JSON.stringify(jar), /registro em TSIJAR/);
    assert.ok(posts.every((p) => !/MobileLoginSP|mgeSession/.test(JSON.stringify(p))), 'nunca usa o login legado');
}

console.log('gateway-transport: OK');
