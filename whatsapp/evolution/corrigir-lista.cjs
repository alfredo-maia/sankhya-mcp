// Traz para a Evolution 2.3.7 as correções da lista nativa que só saíram na 2.4 (pré-lançamento):
//  - PR #2461: a lista ia como PRODUCT_LIST e era clonada por JSON, o que quebrava a codificação
//    ("this.isZero is not a function"). Aqui já nasce SINGLE_SELECT, então o clone nem acontece.
//  - envio direto por relayMessage, como na 2.4, e não pelo caminho de "encaminhar".
// Cada trecho precisa existir uma única vez: se a imagem base mudar, o build para aqui.
const fs = require('node:fs');

const TROCAS = [
    ['.sections,listType:2}', '.sections,listType:1}'],
    ['t.viewOnceMessage){let u=(0,R.generateWAMessageFromContent)(e,t,', 't.viewOnceMessage||t.listMessage){let u=(0,R.generateWAMessageFromContent)(e,t,'],
];

function corrigir(codigo) {
    let s = codigo;
    for (const [de, para] of TROCAS) {
        const n = s.split(de).length - 1;
        if (n !== 1) throw new Error(`trecho esperado 1 vez, achado ${n}: ${de}`);
        s = s.replace(de, () => para);
    }
    return s;
}
module.exports = { corrigir, TROCAS };

if (require.main === module) {
    const arq = process.argv[2];
    fs.writeFileSync(arq, corrigir(fs.readFileSync(arq, 'utf8')));
    console.log('lista nativa corrigida');
}
