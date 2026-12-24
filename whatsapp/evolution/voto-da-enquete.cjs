// Acrescenta ao evento do voto (pollUpdateMessage) os endereços de quem criou a enquete e de quem
// votou. A Evolution troca o LID pelo número antes de emitir o evento, e sem gravar mensagens ela
// não abre o voto; com os endereços, o nosso serviço abre (whatsapp/src/opcoes.js).
// O trecho precisa existir uma única vez: se a imagem base mudar, o build para aqui.
const fs = require('node:fs');

const DE = 'let c=this.prepareMessage(n);if(c.messageType==="pollUpdateMessage"){';
const PARA = `${DE}c.enquete={criadores:[this.instance.wuid,this.client.user?.lid].filter(Boolean),`
    + 'votantes:[n.key.remoteJid,n.key.remoteJidAlt,n.key.participant,n.key.participantAlt].filter(Boolean)};';

function corrigir(codigo) {
    const n = codigo.split(DE).length - 1;
    if (n !== 1 || codigo.includes('c.enquete=')) throw new Error(`trecho do voto: esperado 1 vez e sem correção, achado ${n}`);
    return codigo.replace(DE, () => PARA);
}
module.exports = { corrigir, DE, PARA };

if (require.main === module) {
    const arq = process.argv[2];
    fs.writeFileSync(arq, corrigir(fs.readFileSync(arq, 'utf8')));
    console.log('evento do voto com os endereços');
}
