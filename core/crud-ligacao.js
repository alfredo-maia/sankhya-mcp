// Filtro por campo de ligação no critério do crud (mge_crud_resumir e mge_crud_load_records).
//
// O <criteria><expression> do CRUDServiceProvider.loadRecords é SQL sobre a tabela da entidade raiz
// ("this" vira o apelido dela) e NÃO resolve caminhos de ligação: na Zapi (18/12/2026)
// "Parceiro.TIPPESSOA = 'J'" e "this.Parceiro.TIPPESSOA = 'J'" (até com a ligação no fieldset) deram
// ORA-00904 "CABECALHONOTA"."PARCEIRO"."TIPPESSOA"; já "this.CODPARC IN (SELECT CODPARC FROM TGFPAR
// WHERE TIPPESSOA = 'J')" funcionou. Aqui o MCP traduz o predicado simples sobre a ligação para essa
// subconsulta, pela chave da ligação no dicionário (TDDLIG/TDDLGC):
//   Parceiro.TIPPESSOA = 'J'        → this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE TIPPESSOA = 'J')
//   chave composta                  → (this.K1, this.K2) IN (SELECT D1, D2 FROM TAB WHERE ...)
//   Parceiro.Cidade.NOMECID = ?     → this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE CODCID IN (SELECT CODCID FROM TSICID WHERE NOMECID = ?))
// Atenção: a subconsulta só acha as linhas que TÊM a ligação. "Parceiro.EMAIL IS NULL" vira
// this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE EMAIL IS NULL) e deixa de fora a nota com CODPARC
// vazio ou sem parceiro no cadastro (num LEFT JOIN ela entraria); o mesmo vale para NOT IN, <>, NOT LIKE.
// A descrição do criteriaExpression avisa; quem quer essas linhas soma "OR this.CODPARC IS NULL".
// O que não for predicado simples (função, expressão, comparação com outro campo, NOT antes...) é
// recusado ANTES de chamar o Sankhya, com a subconsulta pronta para a pessoa completar.
// A trava de permissões (core/perm-guard.js) lê os argumentos originais: a ligação citada continua
// sendo conferida como antes (Parceiro → TGFPAR).

const IDENT = /[A-Za-z0-9_$#]/;
const CAMINHO = /^[A-Za-z_][A-Za-z0-9_$#]*(?:\.[A-Za-z_][A-Za-z0-9_$#]*)+/;
const TABELA = /^[A-Z][A-Z0-9_$#]{0,29}$/;
const COLUNA = /^[A-Z][A-Z0-9_$#]{0,29}$/;

/** Fim do literal/identificador entre aspas que começa em i (com '' ou "" escapado). */
export function fimAspas(s, i) {
    const c = s[i];
    let j = i + 1;
    while (j < s.length) { if (s[j] === c) { if (s[j + 1] === c) { j += 2; continue; } return j; } j++; }
    return s.length - 1;
}

/** Índice do ")" que fecha o "(" em i, respeitando aspas e comentários; -1 se não fecha. */
export function fechaParenteses(s, i) {
    let nivel = 0;
    for (let j = i; j < s.length; j++) {
        const d = s[j];
        if (d === "'" || d === '"') { j = fimAspas(s, j); continue; }
        if (d === '-' && s[j + 1] === '-') { const k = s.indexOf('\n', j); if (k < 0) return -1; j = k; continue; }
        if (d === '/' && s[j + 1] === '*') { const k = s.indexOf('*/', j + 2); if (k < 0) return -1; j = k + 1; continue; }
        if (d === '(') nivel++;
        else if (d === ')' && --nivel === 0) return j;
    }
    return -1;
}

// Lado direito do predicado: operador e valor(es). Valor = ?, número ou literal.
const V = String.raw`(?:\?|-?\d+(?:\.\d+)?|'(?:[^']|'')*')`;
const PREDICADO = new RegExp(String.raw`^\s*(?:` + [
    String.raw`(?:=|<>|!=|<=|>=|<|>)\s*${V}`,
    String.raw`(?:NOT\s+)?IN\s*\(\s*${V}(?:\s*,\s*${V})*\s*\)`,
    String.raw`(?:NOT\s+)?LIKE\s+(?:\?|'(?:[^']|'')*')(?:\s+ESCAPE\s+'(?:[^']|'')*')?`,
    String.raw`(?:NOT\s+)?BETWEEN\s+${V}\s+AND\s+${V}`,
    String.raw`IS\s+(?:NOT\s+)?NULL`,
].join('|') + ')', 'i');
/** Depois do predicado: fim, ")" ou AND/OR (comentários no meio são pulados por semComentarios). */
const FIM = /^\s*(?:$|\)|(?:AND|OR)\b)/i;
/** Tira os comentários do começo do texto (o que vem depois deles é que decide o FIM). */
function semComentarios(t) {
    let r = t;
    for (;;) {
        const m = /^\s*(?:--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)/.exec(r);
        if (!m || !m[0].length) return r;
        r = r.slice(m[0].length);
    }
}
/** Palavra ou sinal que pode vir logo antes do caminho: início (''), "(" ou AND/OR. */
const INICIO = /^(?:|\(|AND|OR)$/i;

/**
 * Acha os predicados sobre caminho de ligação fora de literais, aspas duplas e subconsultas.
 * Ligação = this.Lig[.Sub].CAMPO ou Lig[.Sub].CAMPO com o 1º segmento em CamelCase (nome todo em
 * maiúsculas é apelido/tabela, Pkg.Funcao( é chamada).
 * @returns {Array<{ini:number, fim:number, ligacoes:string[], campo:string, resto:string|null, trecho:string}>}
 *   resto = operador e valor (null = predicado que não dá para traduzir com segurança)
 */
export function predicadosDeLigacao(expr) {
    const s = String(expr ?? '');
    const out = [];
    // NOT (Ligacao.CAMPO ...): a subconsulta negada traria também as linhas sem a ligação. "grupos" guarda,
    // para cada "(" aberto, se ele está dentro de uma negação; "anterior" ignora espaços e comentários.
    const grupos = [];
    let anterior = '';
    let i = 0;
    while (i < s.length) {
        const c = s[i];
        if (c === "'" || c === '"') { i = fimAspas(s, i) + 1; anterior = c; continue; }
        if (c === '-' && s[i + 1] === '-') { const k = s.indexOf('\n', i); i = k < 0 ? s.length : k + 1; continue; }
        if (c === '/' && s[i + 1] === '*') { const k = s.indexOf('*/', i + 2); i = k < 0 ? s.length : k + 2; continue; }
        if (c === '(' && /^\(\s*select\b/i.test(s.slice(i, i + 30))) {
            // subconsulta escrita pela pessoa: fica como está (as tabelas dela passam pela trava)
            const j = fechaParenteses(s, i);
            i = j < 0 ? s.length : j + 1; anterior = ')'; continue;
        }
        if (c === '(') grupos.push(grupos.at(-1) || /^NOT$/i.test(anterior));
        else if (c === ')') grupos.pop();
        const antes = i > 0 ? s[i - 1] : '';
        if (/[A-Za-z_]/.test(c) && !IDENT.test(antes) && antes !== '.') {
            const m = CAMINHO.exec(s.slice(i));
            if (m) {
                const partes = m[0].split('.');
                const comThis = partes[0].toLowerCase() === 'this';
                const depois = s.slice(i + m[0].length);
                const ehLigacao = !/^\s*\(/.test(depois) && (comThis
                    ? partes.length >= 3
                    : /[a-z]/.test(partes[0]) && /^[A-Z]/.test(partes[0]));
                if (ehLigacao) {
                    const caminho = comThis ? partes.slice(1) : partes;
                    const campo = caminho.pop();
                    const p = PREDICADO.exec(depois);
                    const okAntes = INICIO.test(anterior) && !grupos.at(-1);
                    const okDepois = p && FIM.test(semComentarios(depois.slice(p[0].length)));
                    const fim = i + m[0].length + (okDepois ? p[0].length : 0);
                    out.push({
                        ini: i, fim, ligacoes: caminho, campo: campo.toUpperCase(),
                        resto: okAntes && okDepois ? p[0].trim() : null,
                        trecho: s.slice(i, okDepois ? fim : Math.min(s.length, i + m[0].length + 40)).trim(),
                    });
                }
                i += m[0].length; anterior = m[0]; continue;
            }
        }
        if (IDENT.test(c)) { let j = i; while (j < s.length && IDENT.test(s[j])) j++; anterior = s.slice(i, j); i = j; continue; }
        if (/\S/.test(c)) anterior = c;
        i++;
    }
    return out;
}

/**
 * Monta a subconsulta de uma cadeia de ligações já resolvida.
 * @param {Array<{tabela:string, pares:Array<{orig:string, dest:string}>}>} niveis do 1º (raiz) ao último
 * @param {string} condicao condição sobre a tabela do último nível
 * @returns {string}
 */
function montar(niveis, condicao) {
    let cond = condicao;
    for (let k = niveis.length - 1; k >= 0; k--) {
        const { tabela, pares } = niveis[k];
        const pre = k === 0 ? 'this.' : '';
        // chave composta: IN de várias colunas, com o "this" fora da subconsulta (o formato comprovado
        // na Zapi); EXISTS correlacionado dependeria do Sankhya trocar o "this" dentro da subconsulta
        const orig = pares.length === 1 ? `${pre}${pares[0].orig}` : `(${pares.map((p) => `${pre}${p.orig}`).join(', ')})`;
        cond = `${orig} IN (SELECT ${pares.map((p) => p.dest).join(', ')} FROM ${tabela} WHERE ${cond})`;
    }
    return cond;
}

const FORMAS = "CAMPO = valor (=, <>, <, <=, >, >=), IN (...), NOT IN (...), LIKE '...', BETWEEN a AND b, IS [NOT] NULL, com valor ?, número ou texto entre aspas";

/**
 * Traduz os predicados sobre ligação do critério para subconsultas pela chave da ligação.
 * @param {string} expr criteriaExpression
 * @param {string} raiz entidade raiz
 * @param {(origem:string, ligacao:string)=>Promise<null|{tabela:string, pares:Array<{orig:string,dest:string}>, campos:string[]}>} resolver
 *        ligação a partir da entidade origem (dicionário); campos = colunas da tabela destino
 * @returns {Promise<{expressao:string, traduzidas:Array<{de:string, para:string}>}|{erro:string}>}
 */
export async function traduzirLigacoes(expr, raiz, resolver) {
    const s = String(expr ?? '');
    const achados = predicadosDeLigacao(s);
    if (!achados.length) return { expressao: s, traduzidas: [] };
    const traduzidas = [];
    let out = ''; let pos = 0;
    for (const a of achados) {
        const nome = [...a.ligacoes, a.campo].join('.');
        const niveis = [];
        let origem = raiz;
        for (const lig of a.ligacoes) {
            let r;
            try { r = await resolver(origem, lig); } catch { r = undefined; }
            if (r === undefined) return { erro: `Não foi possível ler agora a ligação ${lig} de ${origem} no dicionário do Sankhya para traduzir ${nome}. Tente de novo ou escreva a subconsulta: this.CAMPO_DA_CHAVE IN (SELECT CHAVE FROM TABELA WHERE ${a.campo} ...).` };
            if (!r || !TABELA.test(r.tabela) || !r.pares?.length || r.pares.some((p) => !COLUNA.test(p.orig) || !COLUNA.test(p.dest))) {
                return { erro: `${origem} não tem a ligação ${lig} no dicionário do Sankhya (o nome da ligação é o da entidade destino, com maiúsculas e minúsculas, ex.: Parceiro). Confira com mge_tela_listar_ligacoes ou filtre por subconsulta: this.CAMPO_DA_CHAVE IN (SELECT CHAVE FROM TABELA WHERE ${a.campo} ...).` };
            }
            niveis.push(r);
            origem = lig;
        }
        // ligação com condição extra no dicionário (TDDLIG.EXPRESSAO): a subconsulta só pela chave
        // ampliaria o filtro; a pessoa escreve a subconsulta com a condição
        const comCondicao = a.ligacoes.findIndex((_, k) => niveis[k].condicao);
        if (comCondicao >= 0) {
            const modelo = montar(niveis, `<condição com ${a.campo}>`);
            return { erro: `A ligação ${a.ligacoes[comCondicao]} tem condição própria no dicionário do Sankhya (${String(niveis[comCondicao].condicao).slice(0, 200)}); o MCP não traduz "${a.trecho}" para não ampliar o filtro. Escreva como subconsulta, com essa condição sobre ${niveis[comCondicao].tabela}: ${modelo}` };
        }
        const ultimo = niveis[niveis.length - 1];
        const modelo = montar(niveis, `<condição com ${a.campo}>`);
        if (!(ultimo.campos ?? []).map((c) => String(c).toUpperCase()).includes(a.campo)) {
            return { erro: `${a.campo} não é campo de ${a.ligacoes[a.ligacoes.length - 1]} (${ultimo.tabela}) no dicionário do Sankhya; confira o nome com mge_dd_listar_campos.` };
        }
        if (a.resto === null) {
            return { erro: `O filtro "${a.trecho}" usa a ligação ${a.ligacoes.join('.')} de um jeito que o MCP não traduz com segurança. O critério do loadRecords é SQL sobre a tabela da entidade e não entende Ligacao.CAMPO; o MCP só traduz predicado simples (${FORMAS}), ligado aos outros por AND/OR. Escreva como subconsulta: ${modelo}` };
        }
        const para = montar(niveis, `${a.campo} ${a.resto}`);
        out += s.slice(pos, a.ini) + para;
        pos = a.fim;
        traduzidas.push({ de: s.slice(a.ini, a.fim).trim(), para });
    }
    return { expressao: out + s.slice(pos), traduzidas };
}
