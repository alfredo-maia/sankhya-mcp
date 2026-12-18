// Tabelas que um SELECT lê (para a trava de permissões do SQL livre, core/perm-guard.js).
//
// Não é um parser SQL completo: procura cada FROM e JOIN (em qualquer nível, inclusive dentro de
// subconsultas) e lê a lista de tabelas que vem depois. Quando aparece algo que não dá para
// conferir com segurança (função de tabela, LATERAL, OPENQUERY...), devolve `duvida` e quem chama
// RECUSA: na dúvida, não libera.
//
// Limitação conhecida: uma função PL/SQL chamada no SELECT pode ler outras tabelas por dentro;
// isso não é visível no texto do SQL.

const PALAVRAS = new Set([
    'WHERE', 'GROUP', 'ORDER', 'HAVING', 'UNION', 'INTERSECT', 'MINUS', 'EXCEPT', 'CONNECT', 'START', 'JOIN', 'INNER',
    'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS', 'ON', 'USING', 'FETCH', 'OFFSET', 'FOR', 'WITH', 'NATURAL', 'PIVOT',
    'UNPIVOT', 'MODEL', 'SAMPLE', 'PARTITION', 'WINDOW', 'LIMIT', 'SELECT', 'FROM', 'AS', 'OPTION', 'APPLY',
]);
const SUSPEITOS = new Set(['TABLE', 'LATERAL', 'OPENQUERY', 'OPENROWSET', 'OPENDATASOURCE', 'XMLTABLE', 'JSON_TABLE']);

const IDENT = /[A-Za-z0-9_$#]/;

/**
 * Tira comentários e literais (o conteúdo de '...' não é tabela), numa passada só da esquerda para a
 * direita, como o Oracle lê: dentro de um literal, "--" e "/*" são texto; dentro de um comentário,
 * aspas são texto. Ler comentários antes dos literais deixava um literal '--' esconder o resto do SQL.
 * Aspas alternativas do Oracle (q'[...]', nq'{...}') e literal, identificador ou comentário sem
 * fechar viram `duvida` (quem chama recusa).
 * @returns {{texto:string, duvida:string|null}}
 */
function limpar(sql) {
    const s = String(sql ?? '');
    let out = ''; let i = 0;
    while (i < s.length) {
        const c = s[i];
        if (c === "'") {
            // q'x...x' / nq'x...x': o delimitador muda e um ' no meio não fecha o literal
            const a = s[i - 1]; const b = s[i - 2];
            if ((a === 'q' || a === 'Q') && (!b || !IDENT.test(b) || ((b === 'n' || b === 'N') && !IDENT.test(s[i - 3] ?? '')))) {
                return { texto: out, duvida: "aspas alternativas (q'...') no SQL" };
            }
            let j = i + 1;
            for (;;) {
                if (j >= s.length) return { texto: out, duvida: 'texto entre aspas sem fechar' };
                if (s[j] === "'") { if (s[j + 1] === "'") { j += 2; continue; } break; }
                j++;
            }
            out += "''"; i = j + 1; continue;
        }
        if (c === '"' || c === '[') {
            // identificador entre aspas ou colchetes vira nome comum ("SANKHYA"."TSIUSU", [dbo].[TSIUSU])
            const fim = s.indexOf(c === '"' ? '"' : ']', i + 1);
            if (fim < 0) return { texto: out, duvida: 'identificador entre aspas sem fechar' };
            const v = s.slice(i + 1, fim);
            out += /^[A-Za-z_][A-Za-z0-9_$#]*$/.test(v) ? v : ' ?? ';
            i = fim + 1; continue;
        }
        if (c === '-' && s[i + 1] === '-') { const k = s.indexOf('\n', i); out += ' '; i = k < 0 ? s.length : k + 1; continue; }
        if (c === '/' && s[i + 1] === '*') {
            const k = s.indexOf('*/', i + 2);
            if (k < 0) return { texto: out, duvida: 'comentário sem fechar' };
            out += ' '; i = k + 2; continue;
        }
        out += c; i++;
    }
    return { texto: out, duvida: null };
}

function tokens(sql) {
    const out = [];
    const re = /"([^"]+)"|\[([^\]]+)\]|([A-Za-z_][A-Za-z0-9_$#]*(?:\.[A-Za-z_"[][A-Za-z0-9_$#"\]]*)*)|(\()|(\))|(,)|(;)|(\S)/g;
    let m;
    while ((m = re.exec(sql))) {
        if (m[1] !== undefined || m[2] !== undefined) out.push({ t: 'id', v: (m[1] ?? m[2]) });
        else if (m[3] !== undefined) out.push({ t: 'id', v: m[3].replace(/["[\]]/g, '') });
        else if (m[4]) out.push({ t: '(' });
        else if (m[5]) out.push({ t: ')' });
        else if (m[6]) out.push({ t: ',' });
        else if (m[7]) out.push({ t: ';' });
        else out.push({ t: 'x', v: m[8] });
    }
    return out;
}

/** Nomes definidos por WITH nome AS ( ... ): não são tabelas. */
function nomesCte(tk) {
    const out = new Set();
    for (let i = 0; i + 2 < tk.length; i++) {
        if (tk[i].t === 'id' && tk[i + 1].t === 'id' && tk[i + 1].v.toUpperCase() === 'AS' && tk[i + 2].t === '(') {
            const antes = tk[i - 1];
            if (antes && ((antes.t === 'id' && antes.v.toUpperCase() === 'WITH') || antes.t === ',')) out.add(tk[i].v.toUpperCase());
        }
    }
    return out;
}

/**
 * @returns {{tabelas:string[], duvida:string|null}} tabelas em MAIÚSCULAS (sem esquema), sem DUAL e sem CTE.
 */
export function tabelasDoSql(sql) {
    const limpo = limpar(sql);
    const tk = tokens(limpo.texto);
    const ctes = nomesCte(tk);
    const tabelas = new Set();
    let duvida = limpo.duvida;

    // lê um item da lista do FROM a partir de i (até hi); devolve o índice depois dele (e do apelido)
    const item = (i, hi) => {
        const tok = tk[i];
        if (!tok || i >= hi) { duvida ??= 'FROM sem tabela'; return i; }
        if (tok.t === '(') {
            // subconsulta/visão em linha: confere o que está dentro e segue depois do ")"
            let nivel = 0; let j = i;
            for (; j < hi; j++) { if (tk[j].t === '(') nivel++; else if (tk[j].t === ')' && --nivel === 0) break; }
            if (j >= hi) { duvida ??= 'parênteses sem fechar'; return hi; }
            varrer(i + 1, j);
            i = j + 1;
        } else if (tok.t === 'id') {
            const up = tok.v.toUpperCase();
            if (SUSPEITOS.has(up) || tk[i + 1]?.t === '(') { duvida ??= `não dá para conferir "${tok.v}" no FROM`; return i + 1; }
            if (PALAVRAS.has(up)) { duvida ??= 'FROM sem tabela'; return i; }
            const nome = up.split('.').pop();
            if (nome && nome !== 'DUAL' && !ctes.has(nome)) {
                if (/^[A-Z][A-Z0-9_$#]{0,127}$/.test(nome)) tabelas.add(nome);
                else duvida ??= `nome de tabela inesperado: ${tok.v}`;
            }
            i++;
        } else {
            duvida ??= 'FROM sem tabela reconhecível';
            return i + 1;
        }
        // apelido opcional (AS x | x)
        if (tk[i]?.t === 'id' && tk[i].v.toUpperCase() === 'AS') i++;
        if (i < hi && tk[i]?.t === 'id' && !PALAVRAS.has(tk[i].v.toUpperCase())) i++;
        return i;
    };

    // FROM dentro de EXTRACT/TRIM/SUBSTRING(...) não é lista de tabelas
    const FUNCOES_FROM = new Set(['EXTRACT', 'TRIM', 'SUBSTRING', 'OVERLAY', 'POSITION']);
    function dentroDeFuncao(i) {
        let nivel = 0;
        for (let j = i - 1; j >= 0; j--) {
            if (tk[j].t === ')') nivel++;
            else if (tk[j].t === '(') {
                if (nivel === 0) return tk[j - 1]?.t === 'id' && FUNCOES_FROM.has(tk[j - 1].v.toUpperCase());
                nivel--;
            }
        }
        return false;
    }

    function varrer(lo, hi) {
        for (let i = lo; i < hi; i++) {
            const tok = tk[i];
            if (tok.t !== 'id') continue;
            const up = tok.v.toUpperCase();
            if (SUSPEITOS.has(up) && tk[i + 1]?.t === '(') duvida ??= `não dá para conferir "${tok.v}(...)"`;
            if (up === 'FROM' && dentroDeFuncao(i)) continue; // EXTRACT(YEAR FROM DTNEG), TRIM(x FROM y)
            if (up === 'FROM') {
                let j = item(i + 1, hi);
                while (j < hi && tk[j]?.t === ',') j = item(j + 1, hi);
                i = j - 1;
            } else if (up === 'JOIN' || up === 'APPLY') {
                i = item(i + 1, hi) - 1;
            }
        }
    }
    varrer(0, tk.length);
    return { tabelas: [...tabelas].sort(), duvida };
}
