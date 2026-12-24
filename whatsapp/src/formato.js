// Texto da resposta no formato do WhatsApp. O prompt já pede esse formato, mas o modelo às vezes
// escreve Markdown comum (**negrito**, # título, tabela), que apareceria cru no celular. Mesma ideia
// do format_message e do splitLongMessage do Hermes (NousResearch/hermes-agent, MIT), com uma
// diferença: aqui *texto* já é negrito do WhatsApp (é o que o prompt pede) e fica como está.

export const MAX_PARTE_CHARS = 3500;
export const MAX_PARTES = 4;
export const AVISO_CORTE = '_A resposta ficou longa e foi cortada aqui. Peça um filtro menor ou o resumo._';

const SEPARADOR = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const semMarca = (t) => t.replace(/\*+/g, '').trim();
const celulas = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(semMarca);

/** Tabela Markdown vira lista: "• *Ana*: R$ 10" (2 colunas) ou "• *Ana* | Notas: 3 | Total: R$ 10". */
function tabelasEmLista(texto) {
    const linhas = texto.split('\n');
    const out = [];
    for (let i = 0; i < linhas.length; i++) {
        const cab = linhas[i];
        if (!cab.includes('|') || !linhas[i + 1]?.includes('|') || !SEPARADOR.test(linhas[i + 1])) { out.push(cab); continue; }
        const titulos = celulas(cab);
        i += 2;
        for (; i < linhas.length && linhas[i].includes('|'); i++) {
            const [nome, ...resto] = celulas(linhas[i]);
            const valores = resto.map((v, k) => ({ t: titulos[k + 1] ?? '', v })).filter((x) => x.v);
            const corpo = titulos.length === 2 ? valores.map((x) => x.v).join(' ') : valores.map((x) => (x.t ? `${x.t}: ${x.v}` : x.v)).join(' | ');
            if (!nome && !corpo) continue;
            out.push(`• ${nome ? `*${nome}*` : ''}${nome && corpo ? (titulos.length === 2 ? ': ' : ' | ') : ''}${corpo}`);
        }
        i--;
    }
    return out.join('\n');
}

/** Converte Markdown comum para a escrita do WhatsApp. Endereços e código não são alterados. */
export function paraWhatsApp(texto) {
    const guardados = [];
    const guardar = (t) => `\u0000${guardados.push(t) - 1}\u0000`;
    let t = String(texto ?? '').replace(/\u0000/g, '').replace(/\r\n?/g, '\n')
        .replace(/```[a-z]*\n?([\s\S]*?)```/gi, (_, c) => guardar(`\`\`\`${c.trim()}\`\`\``))
        .replace(/`[^`\n]+`/g, guardar)
        // PIX copia e cola: um caractere a menos invalida o pagamento (o código costuma ter "***")
        .replace(/000201\S*br\.gov\.bcb\.pix[^\n]*6304[0-9A-F]{4}/gi, guardar)
        .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, nome, url) => (nome === url ? guardar(url) : `${nome} (${guardar(url)})`))
        .replace(/https?:\/\/[^\s<>()*]+/g, guardar);
    t = tabelasEmLista(t)
        .replace(/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/gm, '')
        .replace(/^[ \t]*#{1,6}[ \t]+(.+?)[ \t]*#*$/gm, (_, h) => `*${semMarca(h)}*`)
        .replace(/^([ \t]*)[-*+][ \t]+(?=\S)/gm, '$1• ')
        .replace(/\*\*\*([^*\n]+)\*\*\*/g, '*$1*')
        // o WhatsApp só reconhece o negrito sem espaço por dentro: "**Total: **5" vira "*Total:* 5"
        .replace(/\*\*([^*\n]*[^*\s])([ \t]*)\*\*/g, '*$1*$2')
        .replace(/(?<![\w])__([^_\n]+)__(?![\w])/g, '*$1*')
        .replace(/~~([^~\n]+)~~/g, '~$1~')
        .replace(/[ \t]+$/gm, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    return t.replace(/\u0000(\d+)\u0000/g, (_, i) => guardados[Number(i)]);
}

/** Divide em partes sem cortar linha nem palavra; além de MAX_PARTES, avisa que cortou. */
export function dividir(texto, max = MAX_PARTE_CHARS, maxPartes = MAX_PARTES) {
    let resto = String(texto ?? '').trim();
    const partes = [];
    while (resto.length > max) {
        let em = resto.lastIndexOf('\n\n', max);
        if (em < max / 2) em = resto.lastIndexOf('\n', max);
        if (em < max / 2) em = resto.lastIndexOf(' ', max);
        if (em < 1) em = max;
        partes.push(resto.slice(0, em).trimEnd());
        resto = resto.slice(em).trimStart();
    }
    if (resto || !partes.length) partes.push(resto);
    if (partes.length <= maxPartes) return partes;
    const corte = partes.slice(0, maxPartes);
    corte[maxPartes - 1] += `\n\n${AVISO_CORTE}`;
    return corte;
}

/** Mensagens prontas para enviar, cada uma com a marca do assistente (evita responder a si mesmo). */
export function mensagens(texto, marca) {
    return dividir(paraWhatsApp(texto)).map((p) => `${marca}${/^[•>]/.test(p) ? '\n' : ' '}${p}`);
}
