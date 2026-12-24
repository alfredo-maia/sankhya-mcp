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

const INICIO = /[\p{L}_]/u;
const MEIO = /[\p{L}\p{N}\p{M}_$#]/u;
const COLADA = /FROM|JOIN|APPLY|SELECT|WITH|UNION|WHERE|AS$/i;

/**
 * Lê o SQL uma vez, da esquerda para a direita, como o banco lê: dentro de um literal, "--" e "/*" são
 * texto; dentro de um comentário, aspas são texto; "X" e [X] são sempre nome, nunca palavra do SQL, e
 * não grudam no que está ao lado. Onde Oracle e SQL Server leem diferente (q'...', comentário dentro de
 * comentário, número colado em palavra), devolve `duvida` e quem chama recusa.
 * Token de nome: v = partes juntas por ponto, partes, q = tem parte entre aspas ou colchetes.
 */
function ler(sql) {
    const s = String(sql ?? '');
    const tk = [];
    let duvida = null; let i = 0;
    const parar = (motivo) => { duvida ??= motivo; i = s.length; };
    const letra = (k) => String.fromCodePoint(s.codePointAt(k) ?? 32);

    // espaço e comentário a partir de k; devolve a posição do próximo caractere útil
    function pular(k) {
        for (;;) {
            if (k < s.length && /\s/.test(s[k])) { k++; continue; }
            if (s[k] === '-' && s[k + 1] === '-') {
                const f = s.indexOf('\n', k); const fim = f < 0 ? s.length : f + 1;
                if (/\r(?!\n)|[\u2028\u2029\u0085]/.test(s.slice(k, fim))) { duvida ??= 'fim de linha incomum num comentário'; return s.length; }
                k = fim; continue;
            }
            if (s[k] === '/' && s[k + 1] === '*') {
                const f = s.indexOf('*/', k + 2);
                if (f < 0) { duvida ??= 'comentário sem fechar'; return s.length; }
                if (s.slice(k + 2, f).includes('/*')) { duvida ??= 'comentário dentro de comentário'; return s.length; }
                k = f + 2; continue;
            }
            return k;
        }
    }
    // um nome (simples, "..." ou [...]) em k, ou null
    function nome(k) {
        const c = s[k];
        if (c === '"' || c === '[') {
            const f = c === '"' ? '"' : ']';
            let j = k + 1; let v = '';
            for (;;) {
                if (j >= s.length) { duvida ??= 'identificador entre aspas sem fechar'; return null; }
                if (s[j] === f) { if (s[j + 1] === f) { v += f; j += 2; continue; } break; }
                v += s[j++];
            }
            return { v, q: true, fim: j + 1 };
        }
        if (k >= s.length || !INICIO.test(letra(k))) return null;
        let j = k;
        while (j < s.length && MEIO.test(letra(j))) j += letra(j).length;
        return { v: s.slice(k, j), q: false, fim: j };
    }

    while ((i = pular(i)) < s.length) {
        const c = s[i];
        if (c === "'") {
            let j = i + 1;
            while (j < s.length && !(s[j] === "'" && s[j + 1] !== "'")) j += s[j] === "'" ? 2 : 1;
            if (j >= s.length) { parar('texto entre aspas sem fechar'); break; }
            tk.push({ t: 'lit', ini: i, fim: j + 1 }); i = j + 1; continue;
        }
        const num = /^(?:0x[0-9a-f]*|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?[df]?(?![\p{L}\p{N}_$#]))|^(?:\d+(?:\.\d*)?|\.\d+)/iu.exec(s.slice(i, i + 80));
        if (num) {
            const j = i + num[0].length;
            const colado = nome(j);
            if (colado && !colado.q && COLADA.test(colado.v) || /^0x/i.test(num[0]) && colado) { parar('número colado numa palavra'); break; }
            tk.push({ t: 'x', v: num[0], ini: i, fim: j }); i = j; continue;
        }
        const n = nome(i);
        if (duvida) break;
        if (n) {
            // q'x...x' / nq'x...x': o delimitador muda e um ' no meio não fecha o literal
            if (!n.q && /^n?q$/i.test(n.v) && s[n.fim] === "'") { parar("aspas alternativas (q'...) no SQL"); break; }
            const partes = [n]; let fim = n.fim;
            for (;;) {
                const p = pular(fim);
                if (duvida || s[p] !== '.') break;
                const k = pular(p + 1);
                if (s[k] === '.') { partes.push({ v: '', q: false }); fim = p + 1; continue; } // banco..tabela
                const m = nome(k);
                if (!m) break; // T.*
                partes.push(m); fim = m.fim;
            }
            tk.push({ t: 'id', v: partes.map((x) => x.v).join('.'), partes: partes.map((x) => x.v), q: partes.some((x) => x.q), ini: i, fim }); i = fim; continue;
        }
        tk.push({ t: '(),;'.includes(c) ? c : 'x', v: c, ini: i, fim: i + 1 }); i++;
    }
    return { tk, duvida };
}

const ehId = (tok, ...nomes) => tok?.t === 'id' && !tok.q && nomes.includes(tok.v.toUpperCase());
const ehPalavra = (tok, conjunto) => tok?.t === 'id' && !tok.q && conjunto.has(tok.v.toUpperCase());

/**
 * Nomes definidos por WITH nome AS ( ... ), cada um com o trecho em que vale: do nome até o fim do
 * nível de parênteses do WITH. Fora do trecho, o mesmo nome é a tabela de verdade.
 */
function trechosCte(tk) {
    const out = [];
    const abertos = [];
    const nivel = tk.map((tok) => { if (tok.t === '(') { abertos.push(1); return abertos.length - 1; } if (tok.t === ')') { abertos.pop(); return abertos.length; } return abertos.length; });
    for (let i = 1; i + 2 < tk.length; i++) {
        // depois da vírgula, só vale se a anterior também era CTE (WINDOW W AS (...), X AS (...) não é)
        if (tk[i].t !== 'id' || (!ehId(tk[i - 1], 'WITH') && !(tk[i - 1].t === ',' && out.some((c) => c.def === i - 2)))) continue;
        let k = i + 1; // nome (colunas) AS ( ... )
        if (tk[k].t === '(') { while (k < tk.length && tk[k].t !== ')') k++; k++; }
        if (!ehId(tk[k], 'AS') || tk[k + 1]?.t !== '(') continue;
        let fim = i;
        while (fim < tk.length && !(tk[fim].t === ')' && nivel[fim] < nivel[i])) fim++;
        // dentro da própria definição, o nome só é a CTE se ela for recursiva (tem UNION); senão é a tabela
        let def = k + 2; let recursiva = false;
        while (def < tk.length && !(tk[def].t === ')' && nivel[def] === nivel[i])) { if (ehId(tk[def], 'UNION')) recursiva = true; def++; }
        out.push({ nome: tk[i].v.toUpperCase(), ini: recursiva ? i : def, fim, def });
    }
    return out;
}

// palavras que terminam a lista do FROM no mesmo nível de parênteses
const FIM_DO_FROM = ['WHERE', 'GROUP', 'ORDER', 'HAVING', 'UNION', 'SELECT', 'FROM', 'OPTION'];
// estas também podem ser nome de coluna num dos bancos: só terminam a lista com a palavra seguinte
const FIM_COM = { CONNECT: ['BY'], START: ['WITH'], MINUS: ['SELECT', 'WITH'], EXCEPT: ['SELECT', 'WITH', 'ALL'], INTERSECT: ['SELECT', 'WITH', 'ALL'], FOR: ['XML', 'JSON', 'BROWSE', 'UPDATE', 'READ'] };
// depois do nome da tabela, mudam o que ela devolve: a consulta não pode ser reescrita
const ESPECIAIS = ['PARTITION', 'SUBPARTITION', 'SAMPLE', 'TABLESAMPLE', 'PIVOT', 'UNPIVOT', 'VERSIONS', 'MATCH_RECOGNIZE'];
// FROM dentro de EXTRACT/TRIM/SUBSTRING(...) não é lista de tabelas
const FUNCOES_FROM = ['EXTRACT', 'TRIM', 'SUBSTRING', 'OVERLAY', 'POSITION'];

function analisar(sql) {
    const lido = ler(sql);
    const { tk } = lido;
    const ctes = trechosCte(tk);
    const refs = [];
    let duvida = lido.duvida;

    const fecha = (i, hi) => {
        let nivel = 0;
        for (let j = i; j < hi; j++) { if (tk[j].t === '(') nivel++; else if (tk[j].t === ')' && --nivel === 0) return j; }
        return -1;
    };

    const ehNolock = (i) => tk[i]?.t === '(' && ehId(tk[i + 1], 'NOLOCK') && tk[i + 2]?.t === ')';

    // lê um item da lista do FROM a partir de i (até hi); devolve o índice depois dele (e do apelido)
    function item(i, hi) {
        const tok = tk[i];
        if (!tok || i >= hi) { duvida ??= 'FROM sem tabela'; return Math.max(i, hi); }
        let ref = null;
        if (tok.t === '(') {
            const j = fecha(i, hi);
            if (j < 0) { duvida ??= 'parênteses sem fechar'; return hi; }
            // subconsulta em linha, ou junção entre parênteses: FROM (TGFFIN F JOIN TGFPAR P ON ...)
            if (ehId(tk[i + 1], 'SELECT', 'WITH')) varrer(i + 1, j);
            else if (ehId(tk[i + 1], 'VALUES')) varrer(i + 2, j);
            else varrer(lista(i + 1, j), j);
            i = j + 1;
        } else if (tok.t === 'id') {
            const up = tok.v.toUpperCase();
            if (ehPalavra(tok, SUSPEITOS) || (tk[i + 1]?.t === '(' && !ehNolock(i + 1))) { duvida ??= `não dá para conferir "${tok.v}" no FROM`; return i + 1; }
            if (ehPalavra(tok, PALAVRAS)) { duvida ??= 'FROM sem tabela'; return i + 1; }
            const nome = tok.partes.at(-1).toUpperCase();
            const cte = tok.partes.length === 1 && ctes.some((c) => c.nome === nome && i > c.ini && i < c.fim);
            if (nome && nome !== 'DUAL' && !cte) {
                if (/^[A-Z][A-Z0-9_$#]{0,127}$/.test(nome)) refs.push(ref = { nome, ini: tok.ini, fim: tok.fim, apelido: null, dica: null, esquema: tok.partes.slice(0, -1).map((x) => x.toUpperCase()) });
                else duvida ??= `nome de tabela inesperado: ${tok.v}`;
            }
            i++;
            if (ref && tk[i]?.t === 'x' && tk[i].v === '@') ref.remota = true;
            if (ref && (ehId(tk[i], ...ESPECIAIS) || (ehId(tk[i], 'AS') && ehId(tk[i + 1], 'OF')) || (ehId(tk[i], 'FOR') && ehId(tk[i + 1], 'SYSTEM_TIME')))) ref.especial = tk[i].v.toUpperCase();
        } else {
            duvida ??= 'FROM sem tabela reconhecível';
            return i + 1;
        }
        // apelido opcional (AS x | x)
        if (i < hi && ehId(tk[i], 'AS')) i++;
        if (i < hi && tk[i]?.t === 'id' && !ehPalavra(tk[i], PALAVRAS)) { if (ref) ref.apelido = tk[i].v; i++; }
        // dica de tabela do SQL Server: WITH (NOLOCK)
        if (i < hi && ehId(tk[i], 'WITH') && tk[i + 1]?.t === '(') {
            const j = fecha(i + 1, hi);
            if (j > 0) { if (ref) ref.dica = { ini: tk[i].ini, fim: tk[j].fim }; i = j + 1; }
        }
        // forma antiga, sem WITH: TGFVAR VAR (nolock)
        if (i + 2 < hi && ehNolock(i)) {
            if (ref) ref.dica = { ini: tk[i].ini, fim: tk[i + 2].fim };
            i += 3;
        }
        return i;
    }

    // lista do FROM: no mesmo nível, vírgula, JOIN e APPLY começam outra tabela, também depois de um ON
    function lista(i, hi) {
        i = item(i, hi);
        while (i < hi) {
            const tok = tk[i];
            if (tok.t === ';' || ehId(tok, ...FIM_DO_FROM)) return i;
            if (ehPalavra(tok, new Set(Object.keys(FIM_COM)))) {
                const w = tok.v.toUpperCase();
                if (ehId(tk[i + 1], ...FIM_COM[w]) || (/^(MINUS|EXCEPT|INTERSECT)$/.test(w) && tk[i + 1]?.t === '(')) return i;
                if (w === 'FOR') { duvida ??= 'FOR no meio do FROM'; return hi; }
            }
            if (tok.t === ',' || ehId(tok, 'JOIN', 'APPLY')) i = item(i + 1, hi);
            else i = passo(i, hi);
        }
        return i;
    }

    // um token fora da posição de tabela: entra nos parênteses e confere funções suspeitas
    function passo(i, hi) {
        const tok = tk[i];
        if (tok.t === '(') {
            const j = fecha(i, hi);
            if (j < 0) { duvida ??= 'parênteses sem fechar'; varrer(i + 1, hi); return hi; }
            varrer(i + 1, j, ehId(tk[i - 1], ...FUNCOES_FROM) && !ehId(tk[i + 1], 'SELECT', 'WITH'));
            return j + 1;
        }
        if (ehPalavra(tok, SUSPEITOS) && tk[i + 1]?.t === '(') duvida ??= `não dá para conferir "${tok.v}(...)"`;
        return i + 1;
    }

    function varrer(lo, hi, emFuncao = false) {
        for (let i = lo; i < hi;) {
            if (!emFuncao && ehId(tk[i], 'FROM')) i = lista(i + 1, hi);
            else if (ehId(tk[i], 'JOIN', 'APPLY')) i = item(i + 1, hi);
            else i = passo(i, hi);
        }
    }
    varrer(0, tk.length);
    return { tk, refs, ctes, duvida };
}

/**
 * @returns {{tabelas:string[], duvida:string|null}} tabelas em MAIÚSCULAS (sem esquema), sem DUAL e sem CTE.
 */
export function tabelasDoSql(sql) {
    const { refs, duvida } = analisar(sql);
    return { tabelas: [...new Set(refs.map((r) => r.nome))].sort(), duvida };
}

/**
 * O mesmo leitor, com a posição de cada tabela no texto original, para reescrever a consulta.
 * @returns {{refs:{nome:string, ini:number, fim:number, apelido:string|null, dica:{ini:number,fim:number}|null, remota?:boolean, especial?:string, esquema:string[]}[],
 *   tokens:{t:string, v?:string, ini:number, fim:number}[], ctes:string[], duvida:string|null}}
 */
export function referenciasDoSql(sql) {
    const { tk, refs, ctes, duvida } = analisar(sql);
    return { refs, tokens: tk, ctes: ctes.map((c) => c.nome), duvida };
}
