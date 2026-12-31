// JSON inteiro no meio de um texto (mensagem de erro, log): lê como JSON. O cortado fica para as expressões.

/** Conteúdo de um texto JSON a partir de i, até as aspas que o fecham: {\\"name\\":\\"SENHA\\"} */
const ESCAPADO = /(?:[^"\\]|\\[^])*/y;

/** @param mascarar (documento) => documento sem os valores protegidos */
export function mascararJsonNoTexto(s, mascarar, fundo = 0) {
    const out = []; let ate = 0; let tentativas = 0;
    for (let i = s.search(/[{[]/); i >= 0 && i < s.length && tentativas < 50; i += 1) {
        if (s[i] !== '{' && s[i] !== '[') continue;
        if (s.startsWith('<![CDATA[', i - 2)) { i += 6; continue; } // <![CDATA[7]]> não é a lista [7]
        // JSON convertido em texto: abre e lê de novo, quantas vezes tiver sido convertido
        ESCAPADO.lastIndex = i; const corpo = fundo < 5 ? ESCAPADO.exec(s)[0] : '';
        if (corpo.includes('\\"')) {
            tentativas += 1;
            try {
                const dentro = JSON.parse(`"${corpo.replace(/[\n\r\t]/g, (c) => ({ '\n': '\\n', '\r': '\\r', '\t': '\\t' })[c])}"`); const m = mascararJsonNoTexto(dentro, mascarar, fundo + 1);
                if (m !== dentro) { out.push(s.slice(ate, i), JSON.stringify(m).slice(1, -1)); ate = i + corpo.length; }
                i += corpo.length - 1; continue;
            } catch { /* não é texto JSON: segue como JSON comum */ }
        }
        let nivel = 0; let texto = false; let f = i;
        for (; f < s.length; f += 1) {
            const c = s[f];
            if (texto) { if (c === '\\') f += 1; else if (c === '"') texto = false; } else if (c === '"') texto = true;
            else if (c === '{' || c === '[') nivel += 1;
            else if ((c === '}' || c === ']') && --nivel === 0) break;
        }
        tentativas += f < s.length ? 1 : 10; // sem fechamento, leu até o fim: poucas chances
        try {
            const v = JSON.parse(s.slice(i, f + 1)); const m = JSON.stringify(mascarar(v));
            if (m !== JSON.stringify(v)) { out.push(s.slice(ate, i), m); ate = f + 1; }
            i = f;
        } catch { /* não é JSON: tenta no próximo colchete */ }
    }
    return ate ? out.join('') + s.slice(ate) : s;
}
