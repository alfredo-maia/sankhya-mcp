// Lançador de dashboard no menu (tipoLancador DB). ERP simulado; nenhum servidor real é acessado.
// O formato do pedido segue o ConfiguracaoMenuSPBean.incluirAlterarItemMenu da 4.14 (fonte) e da
// 4.36 b145 (decompilado): itemTipo/descricao/nuControlePai no <item>, atributo/tipoLancador no <params>.
process.env.SANKHYA_DB_TYPE = 'oracle';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'menu-dashboard-test-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'SOCIAL',
    SANKHYA_MGE_PASS: 'test-only', SANKHYA_ALLOW_WRITE: 'true', SANKHYA_LOG_PATH: path.join(dir, 'audit.log'),
    SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'), SANKHYA_BASE_URL: 'http://127.0.0.1:9' });

const { default: menu } = await import('../tools/menu.js');
const { READ_TOOLS } = await import('../core/tool-policy.js');
const { GUIAS } = await import('../core/guias.js');
const tool = (n) => menu.find(t => t.definition.name === n);
const NOME = 'mge_menu_criar_lancador_dashboard';

const { default: axios } = await import('axios');
const original = axios.post;
try {
    const t = tool(NOME);
    assert.ok(t, 'ferramenta registrada em tools/menu.js');
    assert.deepEqual(t.definition.inputSchema.required, ['descricao', 'nuDsb', 'nuControlePai']);
    assert.ok(!READ_TOOLS.has(NOME), 'é escrita: não pode aparecer como leitura');
    assert.match(JSON.stringify(GUIAS), new RegExp(NOME), 'guia de telas cita a ferramenta');

    // ---------- dry-run: nada chega ao ERP ----------
    let sent = 0;
    axios.post = async () => { sent++; throw new Error('chamada HTTP inesperada'); };
    const r = await t.handler({ descricao: 'Painel <Vendas> & "Metas"', nuDsb: 1612, nuControlePai: 77 });
    assert.ok(!r.isError, r.content[0].text);
    const j = JSON.parse(r.content[0].text);
    assert.equal(j.dryRun, true);
    assert.deepEqual(j.wouldSend, { item: { itemTipo: 'L', descricao: 'Painel <Vendas> & "Metas"', nuControlePai: 77,
        params: { atributo: '1612', tipoLancador: 'DB' } } });
    assert.equal(sent, 0, 'dry-run não pode chegar ao ERP');

    // ---------- nuDsb inválido: recusa antes de qualquer coisa ----------
    for (const nuDsb of [0, -1, 1.5, '1612', '1612" tipoLancador="TA', undefined]) {
        const e = await t.handler({ descricao: 'x', nuDsb, nuControlePai: 77, confirm: true });
        assert.equal(e.isError, true, `nuDsb=${JSON.stringify(nuDsb)} deveria ser recusado`);
    }
    assert.equal(sent, 0);

    // ---------- envio simulado: XML do incluirAlterarItemMenu com tipo DB ----------
    writeFileSync(process.env.SANKHYA_COOKIES_PATH, JSON.stringify([{ name: 'JSESSIONID', value: 'SESSAOTESTE', path: '/mge' }]));
    const posts = [];
    axios.post = async (url, body) => { posts.push({ url: String(url), body: String(body) });
        return { data: '<serviceResponse serviceName="ConfiguracaoMenuSP.incluirAlterarItemMenu" status="1"><responseBody><item nuControle="9001"/></responseBody></serviceResponse>' }; };
    const real = await t.handler({ descricao: 'Painel <Vendas> & "Metas"', nuDsb: 1612, nuControlePai: 77, confirm: true });
    assert.ok(!real.isError, real.content[0].text);
    assert.equal(posts.length, 1);
    assert.match(posts[0].url, /serviceName=ConfiguracaoMenuSP\.incluirAlterarItemMenu/);
    assert.match(posts[0].url, /\/mge\//);
    assert.match(posts[0].body, /<item itemTipo="L" descricao="Painel &lt;Vendas&gt; &amp; &quot;Metas&quot;" nuControlePai="77"><params atributo="1612" tipoLancador="DB"\/><\/item>/);

    // o lançador de tela adicional continua com TA
    posts.length = 0;
    await tool('mge_menu_criar_lancador_tela_adicional').handler({ descricao: 'T', entityName: 'AD_X', nuControlePai: 77, confirm: true });
    assert.match(posts[0].body, /<params atributo="AD_X" tipoLancador="TA"\/>/);
    console.log('menu-lancador-dashboard: ok');
} finally {
    axios.post = original;
    rmSync(dir, { recursive: true, force: true });
}
