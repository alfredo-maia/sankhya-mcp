// Formatação do texto no WhatsApp: Markdown comum vira a escrita do WhatsApp e mensagem longa é dividida.
import assert from 'node:assert/strict';
import { AVISO_CORTE, MAX_PARTE_CHARS, dividir, mensagens, paraWhatsApp } from '../whatsapp/src/formato.js';

const casos = [
    ['**Total:** R$ 10,00', '*Total:* R$ 10,00'],
    ['*Total:* R$ 10,00 e _nota_', '*Total:* R$ 10,00 e _nota_'],
    ['## Vendas de **novembro**', '*Vendas de novembro*'],
    ['- um\n* dois\n  - três', '• um\n• dois\n  • três'],
    ['* **Ana:** 3', '• *Ana:* 3'],
    ['***forte*** e ~~velho~~ e __b__', '*forte* e ~velho~ e *b*'],
    ['a\n\n---\n\nb', 'a\n\nb'],
    ['| Vendedor | Total |\n|---|---:|\n| **Ana** | R$ 10 |\n| Bia | R$ 5 |\n\nfim', '• *Ana*: R$ 10\n• *Bia*: R$ 5\n\nfim'],
    ['| Vendedor | Notas | Total |\n| --- | --- | --- |\n| Ana | 3 | R$ 10 |', '• *Ana* | Notas: 3 | Total: R$ 10'],
    ['[ajuda](https://x.com/a__b__c)', 'ajuda (https://x.com/a__b__c)'],
    ['https://x.com/entrar?t=__ab**c', 'https://x.com/entrar?t=__ab**c'],
    ['campo AD_X__Y__Z e `a**b**`', 'campo AD_X__Y__Z e `a**b**`'],
    ['2 * 3 * 4 = 24', '2 * 3 * 4 = 24'],
    ['**Total: **5', '*Total:* 5'],
    ['**PIX:** 00020126BR.GOV.BCB.PIX01__a__ **X** LOJA  SA62070503***63041A2B', '*PIX:* 00020126BR.GOV.BCB.PIX01__a__ **X** LOJA  SA62070503***63041A2B'],
    ['A | B sem tabela', 'A | B sem tabela'],
    ['1. *Ana* — R$ 10\n2. *Bia* — R$ 5', '1. *Ana* — R$ 10\n2. *Bia* — R$ 5'],
    ['', ''],
];
for (const [de, para] of casos) {
    assert.equal(paraWhatsApp(de), para, de);
    assert.equal(paraWhatsApp(para), para, `aplicar de novo não muda: ${para}`);
}

// divisão: nada se perde, linha não é cortada, cada parte leva a marca
const linhas = Array.from({ length: 200 }, (_, i) => `• *Cliente ${i}*: R$ ${i},00 em aberto`);
const partes = dividir(linhas.join('\n'));
assert.ok(partes.length > 1 && partes.every((p) => p.length <= MAX_PARTE_CHARS));
assert.deepEqual(partes.join('\n').split('\n'), linhas);
assert.equal(dividir('x'.repeat(8000)).join(''), 'x'.repeat(8000));
const cortada = dividir(Array.from({ length: 3000 }, () => 'palavra longa').join(' '));
assert.equal(cortada.length, 4);
assert.ok(cortada.at(-1).endsWith(AVISO_CORTE));
assert.deepEqual(mensagens('oi', '🤖'), ['🤖 oi']);
assert.deepEqual(mensagens('- a\n- b', '🤖'), ['🤖\n• a\n• b']);
assert.ok(mensagens(linhas.join('\n'), '🤖').every((m) => m.startsWith('🤖')));
console.log('whatsapp-formato: ok');
