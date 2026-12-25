// Paginação do loadRecords no modo API Gateway (#143), sem rede.
import assert from 'node:assert/strict';
import { precisaPaginar, paginarLoadRecords } from '../core/gateway-paging.js';

const pedido = (extra = '') => `<serviceRequest serviceName="CRUDServiceProvider.loadRecords"><requestBody><dataSet rootEntity="Parceiro" includePresentationFields="N"${extra}><entity path=""><fieldset list="CODPARC"/></entity><criteria><expression>1=1</expression></criteria></dataSet></requestBody></serviceRequest>`;
const pagina = (ids, n, mais) => `<?xml version="1.0"?><serviceResponse serviceName="CRUDServiceProvider.loadRecords" status="1"><responseBody><entities total="${ids.length}" hasMoreResult="${mais}" offsetPage="${n}" offset="${n * 50}"><metadata><fields><field name="CODPARC" /></fields></metadata>${ids.map((i) => `<entity><f0>${i}</f0></entity>`).join('')}</entities></responseBody></serviceResponse>`;

// fonte simulada: `total` linhas em páginas de 50
function fonte(total) {
    const pedidos = [];
    const fetch = async (xml) => {
        pedidos.push(xml);
        const n = Number(/offsetPage="(\d+)"/.exec(xml)[1]);
        const ini = n * 50, fim = Math.min(total, ini + 50);
        const ids = Array.from({ length: Math.max(0, fim - ini) }, (_, i) => ini + i + 1);
        return pagina(ids, n, fim < total);
    };
    return { fetch, pedidos };
}
const linhas = (xml) => [...xml.matchAll(/<f0>(\d+)<\/f0>/g)].map((m) => Number(m[1]));

// quem precisa: só loadRecords sem offsetPage no dataSet
assert.equal(precisaPaginar('CRUDServiceProvider.loadRecords', pedido()), true);
assert.equal(precisaPaginar('CRUDServiceProvider.loadRecords', pedido(' offsetPage="2"')), false, 'paginação pedida pela ferramenta passa direto');
assert.equal(precisaPaginar('DbExplorerSP.executeQuery', pedido()), false);

// 1. junta as páginas (368 linhas = 7×50 + 18), cabeçalho como o do legado
{
    const f = fonte(368);
    const out = await paginarLoadRecords(pedido(), f.fetch);
    assert.equal(f.pedidos.length, 8);
    assert.match(f.pedidos[0], /<dataSet offsetPage="0" rootEntity="Parceiro"/);
    assert.match(f.pedidos[7], /offsetPage="7"/);
    const ids = linhas(out);
    assert.equal(ids.length, 368);
    assert.equal(new Set(ids).size, 368);
    assert.match(out, /<entities total="368"><metadata>/);
    assert.doesNotMatch(out, /hasMoreResult|offsetPage|limitedResultSize/);
    assert.equal(out.match(/<metadata>/g).length, 1);
}

// 2. teto do legado: 500 linhas e limitedResultSize quando há mais
{
    const f = fonte(1200);
    const out = await paginarLoadRecords(pedido(), f.fetch);
    assert.equal(linhas(out).length, 500);
    assert.equal(f.pedidos.length, 10);
    assert.match(out, /<entities total="500" limitedResultSize="500">/);
}

// 3. exatamente 500 linhas: sem aviso de corte
{
    const out = await paginarLoadRecords(pedido(), fonte(500).fetch);
    assert.match(out, /<entities total="500">/);
}

// 4. useDefaultRowsLimit="false" sobe o teto para 2.000; <limit> do pedido vale e sai do XML
{
    const f = fonte(2600);
    const out = await paginarLoadRecords(pedido(' useDefaultRowsLimit="false"'), f.fetch);
    assert.equal(linhas(out).length, 2000);
    assert.match(out, /limitedResultSize="2000"/);
    const g = fonte(300);
    const lim = pedido().replace('</dataSet>', '<limit>70</limit></dataSet>');
    const out2 = await paginarLoadRecords(lim, g.fetch);
    assert.equal(linhas(out2).length, 70);
    assert.equal(g.pedidos.length, 2);
    assert.doesNotMatch(g.pedidos[0], /<limit>/);
    assert.match(out2, /limitedResultSize="70"/);
}

// 5. nenhuma linha
{
    const out = await paginarLoadRecords(pedido(), fonte(0).fetch);
    assert.match(out, /<entities total="0"><metadata>/);
    assert.equal(linhas(out).length, 0);
}

// 6. erro do Sankhya numa página volta como veio
{
    const erro = '<serviceResponse serviceName="CRUDServiceProvider.loadRecords" status="0"><statusMessage>falhou</statusMessage></serviceResponse>';
    let n = 0;
    const out = await paginarLoadRecords(pedido(), async () => (n++ === 0 ? pagina([1, 2], 0, true) : erro));
    assert.equal(out, erro);
}

// 7. página vazia dizendo que há mais: para (sem laço sem fim)
{
    let n = 0;
    const out = await paginarLoadRecords(pedido(), async () => (n++ === 0 ? pagina([1, 2], 0, true) : pagina([], 1, true)));
    assert.equal(n, 2);
    assert.equal(linhas(out).length, 2);
}

// 8. Gateway que repete sempre a mesma página: para no teto de páginas
{
    let n = 0;
    await paginarLoadRecords(pedido(), async () => { n++; return pagina(Array.from({ length: 50 }, (_, i) => i + 1), 0, true); });
    assert.ok(n <= 11, `parou em ${n} chamadas`);
}

// 9. <limit> enorme fica no teto de 2.000
{
    const f = fonte(5000);
    const out = await paginarLoadRecords(pedido().replace('</dataSet>', '<limit>100000</limit></dataSet>'), f.fetch);
    assert.equal(linhas(out).length, 2000);
    assert.ok(f.pedidos.length <= 41);
}

// 10. CDATA com "</entity>" dentro do valor não corta a linha
{
    const p0 = '<serviceResponse status="1"><responseBody><entities total="2" hasMoreResult="false" offsetPage="0"><metadata/><entity><f0><![CDATA[a</entity>b]]></f0></entity><entity><f0>2</f0></entity></entities></responseBody></serviceResponse>';
    const out = await paginarLoadRecords(pedido(), async () => p0);
    assert.match(out, /<entities total="2"><metadata\/><entity><f0><!\[CDATA\[a<\/entity>b\]\]><\/f0><\/entity><entity><f0>2<\/f0><\/entity><\/entities>/);
}

// 11. "$'" e "$&" nos dados são texto: chegam intactos e o XML continua com um fechamento só
for (const valor of ["em 'R$'", 'R$&', 'R$$', 'R$`']) {
    const cheia = pagina(Array.from({ length: 50 }, (_, i) => i + 1), 0, true).replace('<f0>7</f0>', () => `<f0><![CDATA[${valor}]]></f0>`);
    let n = 0;
    const out = await paginarLoadRecords(pedido(), async () => (n++ === 0 ? cheia : pagina([51], 1, false)));
    assert.ok(out.includes(`<![CDATA[${valor}]]>`), valor);
    assert.equal(out.match(/<\/entities>/g).length, 1, valor);
}

// 12. resposta cortada no meio de uma linha: erro claro e imediato, sem travar o processo
for (const corte of ['<entity><f0>' + 'a'.repeat(100000), '<entity><f0><![CDATA[' + 'a'.repeat(100000)]) {
    const inicio = Date.now();
    await assert.rejects(paginarLoadRecords(pedido(), async () => `<serviceResponse status="1"><entities hasMoreResult="false">${corte}`), /incompleta/);
    assert.ok(Date.now() - inicio < 1000);
}

console.log('gateway-paging: OK');
