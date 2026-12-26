// A resposta do Gateway chega inteira ou vira erro (#179 e #180).
// Uso: node tests/gateway-resposta.test.js [sinais|cortada]; sem nome, roda os dois.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { paginarLoadRecords } from '../core/gateway-paging.js';

const PEDIDO = '<serviceRequest serviceName="CRUDServiceProvider.loadRecords"><requestBody><dataSet rootEntity="Parceiro"></dataSet></requestBody></serviceRequest>';
const linha = (v) => `<entity><f0>${v}</f0></entity>`;
const pagina = (linhas, mais = false) => `<serviceResponse status="1"><responseBody><entities total="${linhas.length}" hasMoreResult="${mais}">${linhas.join('')}</entities></responseBody></serviceResponse>`;
const ler = (...paginas) => { let n = 0; return paginarLoadRecords(PEDIDO, async () => paginas[n++]); };

const casos = {
    async sinais() {
        const valores = ["a$'b", 'a$&b', 'a$`b', 'a$$b', '$1'];
        const linhas = [...valores.map(linha), ...valores.map((v) => linha(`<![CDATA[${v}</entity>]]>`))];
        const cheia = Array.from({ length: 50 }, (_, i) => linha(`$'${i}`));
        for (const [paginas, esperadas] of [[[pagina(linhas)], linhas], [[pagina(cheia, true), pagina(linhas)], [...cheia, ...linhas]]]) {
            const r = await ler(...paginas);
            assert.equal(r, `<serviceResponse status="1"><responseBody><entities total="${esperadas.length}">${esperadas.join('')}</entities></responseBody></serviceResponse>`);
        }
    },
    // num processo à parte: a leitura antiga trava, e o teste precisa falhar em vez de travar junto
    async cortada() {
        const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'cortada-direto'], { timeout: 10000, encoding: 'utf8' });
        assert.equal(r.error?.code, undefined, `a leitura travou: ${r.error?.code}`);
        assert.equal(r.status, 0, r.stderr);
    },
    async 'cortada-direto'() {
        const longo = 'texto sem fim '.repeat(200);
        const inicio = '<serviceResponse status="1"><responseBody><entities total="2" hasMoreResult="false">';
        const cheia = pagina(Array.from({ length: 50 }, (_, i) => linha(i)), true);
        for (const [nome, cortada] of [
            ['na linha, fora de CDATA', `${inicio + linha(1)}<entity><f0>${longo}`],
            ['entre linhas', inicio + linha(1)],
            ['depois de um campo do cabeçalho', `${inicio}<metadata><fields><field name="CODPARC"/>`],
            ['depois da última linha', `${inicio + linha(1)}</entities></responseBody>`],
            ['antes da primeira linha', inicio],
            ['no cabeçalho', '<serviceResponse status="1"><responseBody><entities total="2'],
            ['na linha, dentro de CDATA', `${inicio + linha(1)}<entity><f0><![CDATA[${longo}</entity>`],
            ['no fechamento da linha', `${inicio}<entity><f0>${longo}</f0></enti`],
        ]) {
            for (const [onde, paginas] of [['1ª página', [cortada]], ['2ª página', [cheia, cortada]]]) {
                const t = performance.now();
                await assert.rejects(ler(...paginas), /resposta incompleta.*[Rr]epita a consulta/, `${nome}, ${onde}`);
                assert.ok(performance.now() - t < 1000, `${nome}, ${onde}: demorou`);
            }
        }
        // o corte em cada posição da resposta, da vazia até faltar o último caractere
        const inteira = pagina([linha('a'), linha('<![CDATA[b</entity>]]>')]).replace('<entities', '<metadata><fields><field name="X"/></fields></metadata><entities');
        for (let k = 0; k < inteira.length; k++) {
            const cortada = inteira.slice(0, k);
            await assert.rejects(ler(cortada), /resposta incompleta/, `1ª página cortada em ${k}: ${cortada.slice(-30)}`);
            await assert.rejects(ler(cheia, cortada), /resposta incompleta/, `2ª página cortada em ${k}: ${cortada.slice(-30)}`);
        }
        assert.match(await ler(cheia, inteira), /<entities total="52">/);
    },
};

const pedido = process.argv[2];
assert.ok(!pedido || Object.hasOwn(casos, pedido), `caso desconhecido: ${pedido}`);
for (const nome of pedido ? [pedido] : ['sinais', 'cortada']) { await casos[nome](); console.log(`gateway-resposta ${nome}: ok`); }
