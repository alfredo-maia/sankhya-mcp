// Proteção de dados por empresa (docs/lgpd.md): máscara de dado pessoal e bloqueio de dado sensível para
// qualquer agente. O WhatsApp mascara sempre; nos demais, vale features.security.mascararDados e
// features.security.bloquearSensiveis. Senha, token e chave (core/segredos.js) são escondidos, salvo quando a
// empresa desliga com features.security.protegerSegredos = false; no WhatsApp, sempre.
// Quem tem a permissão da pessoa (core/permissao-dados.js) recebe o dado pessoal, também no WhatsApp.
//
// A resposta é tratada pelo NOME do campo. Por isso o SQL que troca o nome (TELEFONE AS X) é recusado
// antes de sair: o valor voltaria sem ser reconhecido.

import { separarNomes } from './xml-mascara.js';
import { BLOQUEADO, MASK, isPersonalField, isSensitiveField, maskResult, maskSegredos, regraDe, maskErro } from './lgpd-mask.js';
import { marcarLiberada } from './lgpd-registro.js';
import { MINIMO_PESSOAS, citaFolha, semTotaisDeFolha } from './folha.js';
import { TABELA_COM_SEGREDO, apelidoEsconde, ehTextoDeParametro, isSecretField, leParametros } from './segredos.js';
import { escondeDaPessoa, somaDoQueEsconde } from './permissao-dados.js';
import { READ_TOOLS } from './tool-policy.js';

// Dicionário, telas, código-fonte e ajuda: não devolvem cadastro de pessoa, e trocar trecho de código o
// quebraria. Ferramenta nova fica fora desta lista, ou seja, protegida.
const SEM_CADASTRO = /^(?:mge_(?:dd|tela|menu|modulo|aag)_|mge_guia$|sankhya_ajuda_)/;
const PALAVRA = /[A-Za-z_][\w$#]*/g;
const SO_TEXTO = /^(?:titulo|subtitulo|filtros|rotulo\w*|cliente|value|valor|parameter)$/; // texto do relatório, roteamento e valor procurado
// {NOMEPARC: 'SINDICATO RURAL'}: a chave é o campo e o texto é valor. Chave de SQL ou expressão não entra aqui.
const CHAVE_DE_CAMPO = /^(?!.*(?:SQL|EXPR|CRITER|FILTR|WHERE|QUERY|CAMPO|FIELD|LIST))[A-Z][A-Z0-9_]*$/;

/** O que vale agora nesta sessão. */
export function protecaoDe(ctx) {
    const s = ctx.currentFeatures?.()?.security;
    const canal = ctx.maskOn?.() === true;
    // só o `false` do portal desliga; sem empresa, sem a opção ou com outro valor, protege
    return { canal, mascarar: (canal || s?.mascararDados === true) && escondeDaPessoa(ctx.pessoaPode?.()), pode: escondeDaPessoa(ctx.pessoaPode?.()) !== true, bloquear: s?.bloquearSensiveis === true, segredos: canal || s?.protegerSegredos !== false };
}

const desescapar = (t) => t.replace(/&(?:lt|gt|quot|apos|#\d{1,7}|#x[\da-f]{1,6});/gi, (m) => {
    const fixo = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" }[m.toLowerCase()];
    const n = fixo ? 0 : /^&#x/i.test(m) ? parseInt(m.slice(3), 16) : Number(m.slice(2, -1));
    return fixo ?? (n <= 0x10ffff ? String.fromCodePoint(n) : m);
}).replace(/&amp;/gi, '&');

/** Payload do serviço genérico aberto: JSON vira objeto; XML vira a lista de textos e de marcas. */
function abrir(payload) {
    if (payload && typeof payload === 'object') return payload;
    const p = String(payload ?? '');
    try { return JSON.parse(p); } catch { /* XML */ }
    let s = ''; let i = 0;
    for (;;) { // CDATA vira texto comum
        const a = p.indexOf('<![CDATA[', i); const f = a < 0 ? -1 : p.indexOf(']]>', a);
        if (f < 0) { s += p.slice(i); break; }
        s += p.slice(i, a) + p.slice(a + 9, f).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); i = f + 3;
    }
    const marcas = []; let campo = '';
    const partes = s.split(/(<[/?!]?[A-Za-z_][^<>]*>)/);
    partes.forEach((t, i) => {
        if (i % 2) { marcas.push(desescapar(t.slice(1, -1).replace(/["'=/]/g, ' '))); campo = /^<([\w$.]+)/.exec(t)?.[1] ?? ''; }
        else if (t.trim()) marcas.push(CHAVE_DE_CAMPO.test(campo) || campo === 'parameter' ? { $valor: desescapar(t) } : desescapar(t));
    });
    return marcas;
}

const argumentos = (name, args) => (name === 'mge_generic_raw_service' ? { ...args, payload: abrir(args?.payload) } : args);

const pareceSql = (t) => /\bselect\b/i.test(t) && /\bfrom\b/i.test(t);

/** Todos os textos e chaves; com `soNomes`, sem os que são valor de campo. */
function textos(v, soNomes, chave = '', out = []) {
    if (typeof v === 'string') { if (!soNomes || !CHAVE_DE_CAMPO.test(chave) || pareceSql(v)) out.push(v); }
    else if (Array.isArray(v)) v.forEach((x) => textos(x, soNomes, chave, out));
    else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) {
            if (soNomes && (SO_TEXTO.test(k) || k === '$valor')) { out.push(...textos(x).filter(pareceSql)); continue; }
            out.push(k); textos(x, soNomes, k === '$' ? chave : k, out);
        }
    }
    return out;
}

const FECHA = { '[': ']', '(': ')', '{': '}', '<': '>' };
/**
 * SQL sem textos entre aspas simples; nome entre aspas duplas ou colchetes vira nome simples. Lê da
 * esquerda para a direita, como o banco: ' -- ' dentro de um texto não é comentário.
 */
function limpar(sql, comComentarios = false) {
    let out = ''; let i = 0;
    const ate = (fim, de) => { const f = sql.indexOf(fim, de); return f < 0 ? sql.length : f; };
    while (i < sql.length) {
        const c = sql[i]; const par = sql.substr(i, 2);
        if (par === '--' || par === '/*') {
            const f = ate(par === '--' ? '\n' : '*/', i + 2);
            out += comComentarios ? ` ${sql.slice(i + 2, f)} ` : ' '; i = f + (par === '--' ? 0 : 2);
        } else if (/^n?q'/i.test(sql.substr(i, 3)) && !/[\w$#]/.test(sql[i - 1] ?? '')) {
            const a = sql.indexOf("'", i) + 1; const d = sql[a] ?? '';
            out += "''"; i = ate(`${FECHA[d] ?? d}'`, a + 1) + 2;
        } else if (c === "'") {
            const f = sql.indexOf("'", i + 1);
            if (f < 0) { out += ' '; i++; } else { out += "''"; i = f + 1; } // aspa sobrando: confere o resto
        } else if (c === '"' || c === '[') {
            const f = ate(c === '"' ? '"' : ']', i + 1);
            const nome = sql.slice(i + 1, f); // com espaço ou acento, a máscara não reconheceria: vira X0
            out += (sql[i - 1] === '.' ? '' : ' ') + (comComentarios || /^[\w$#]+$/.test(nome) ? nome : 'X0') + (sql[f + 1] === '.' ? '' : ' '); i = f + 1;
        } else { out += c; i++; }
    }
    return out;
}

/** Pedaços de `s` no nível de fora dos parênteses, cortados por `sep` (regex com a flag y). */
function cortar(s, sep) {
    const out = []; let nivel = 0; let ini = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(') nivel++;
        else if (s[i] === ')') nivel--;
        else if (nivel === 0) {
            sep.lastIndex = i;
            const m = sep.exec(s);
            if (m) { out.push(s.slice(ini, i)); i += m[0].length - 1; ini = i + 1; }
        }
    }
    out.push(s.slice(ini));
    return out;
}

const fimDoParentese = (s, i) => { let nivel = 0; for (; i < s.length; i++) { if (s[i] === '(') nivel++; else if (s[i] === ')' && --nivel === 0) return i; } return s.length; };

/** Troca cada subconsulta de `s` por `fn(resultado da análise)`. */
function subconsultas(s, alvo, prof, fn) {
    let out = '';
    for (let i = 0; i < s.length; i++) {
        if (s[i] !== '(' || !/^\(\s*(?:\(\s*)*(?:SELECT|WITH)\b/i.test(s.slice(i, i + 200))) { out += s[i]; continue; }
        const f = fimDoParentese(s, i);
        out += `(${fn(analisar(s.slice(i + 1, f), alvo, prof + 1))})`;
        i = f;
    }
    return out;
}

/** Tira o que usa o campo sem devolver o valor: COUNT(...), OVER (...), EXISTS (...) e IS NULL. */
function semUsoInterno(s) {
    const re = /\b(?:COUNT|OVER|EXISTS)\s*\(/iy; let out = '';
    for (let i = 0; i < s.length; i++) {
        re.lastIndex = i; const m = re.exec(s);
        if (m) { out += ' 0 '; i = fimDoParentese(s, i + m[0].length - 1); } else out += s[i];
    }
    return out.replace(/(?<![\w$#.])[\w$#.]{1,200}\s{1,50}IS\s{1,50}(?:NOT\s{1,50})?NULL\b/gi, '0=0');
}

/** Nome com que a coluna sai: apelido, ou o próprio campo quando é só ele. */
function nomeDeSaida(item) {
    const t = item.trim();
    const so = /^(?:[\w$#]+\s*\.\s*)*([\w$#]+)$/.exec(t);
    if (so) return so[1];
    const ap = /([\w$#)'])(\s*)(\bAS\s+)?([A-Za-z_][\w$#]*)$/i.exec(t.slice(-300));
    return ap && (ap[2] || ap[3] || /[)']/.test(ap[1])) && !/^(?:END|NULL)$/i.test(ap[4]) ? ap[4] : null;
}

// O que a análise do SQL procura. `nome`: um campo do tipo; `saida`: apelido que ainda seria escondido;
// `tabela`: só o SELECT * de uma dessas tabelas pode trazer o campo (sem ela, qualquer *).
const pessoal = (quais) => { const eh = (n) => isPersonalField(n, false, quais); return { eh, saida: eh, nome: quais === 'folha' ? 'SALARIO' : 'CGC_CPF' }; };
const tem = (s, alvo) => (s.match(PALAVRA) ?? []).some((w) => alvo.eh(w));
// apelido com lista de colunas: (SELECT ...) T(A, B). Palavras que podem vir antes de parêntese não são apelido.
const COM_COLUNAS = /(?:\)|[\w$#]\s)\s{0,50}(?:AS\s{1,50})?(?!(?:ON|USING|AND|OR|NOT|IN|JOIN|APPLY|WHERE|AS|WITH|FROM|BY|LIKE|BETWEEN)\b)[A-Za-z_][\w$#]{0,127}\s{0,50}\(\s*[\w$#]+(?:\s*,\s*[\w$#]+)*\s*\)/i;

/**
 * {pessoais: posição e nome das colunas pessoais, nomes, estrela: tem SELECT *, escapa: devolve dado
 * pessoal com nome que a máscara não reconhece}.
 */
function analisar(sql, alvo, prof = 0) {
    const r = { nomes: [], pessoais: [], estrela: false, escapa: false };
    if (prof > 20) return { ...r, escapa: true };
    let s = sql.trim();
    while (s.startsWith('(') && fimDoParentese(s, 0) === s.length - 1) s = s.slice(1, -1).trim();
    if (/^WITH\b/i.test(s)) {
        const [cabeca] = cortar(s, /\bSELECT\b/iy);
        // um nome do WITH por vez: SELECT * FROM A só traz o campo se o A trouxer
        for (const parte of alvo.tabela ? cortar(cabeca, /,/y) : [cabeca]) {
            let abre = false;
            subconsultas(parte, alvo, prof, (x) => { r.escapa ||= x.escapa; abre ||= x.estrela || x.pessoais.length > 0; return 'X'; });
            if (!abre) continue;
            if (/[\w$#]\s*\([^()]*\)\s*AS\s*\(/i.test(parte)) r.escapa = true;
            const nome = /^\s*(?:WITH\s+)?(?:RECURSIVE\s+)?([\w$#]{1,128})/i.exec(parte)?.[1];
            if (alvo.tabela && nome) alvo = { ...alvo, abertos: new Set([...(alvo.abertos ?? []), nome.toUpperCase()]) };
        }
        s = s.slice(cabeca.length);
    }
    const blocos = cortar(s, /\b(?:UNION(?:\s+ALL)?|INTERSECT|MINUS|EXCEPT)\b/iy).map((b) => bloco(b, alvo, prof));
    r.nomes = blocos[0].nomes; r.pessoais = blocos[0].pessoais;
    r.estrela = blocos.some((b) => b.estrela);
    // união: o nome da coluna vem do primeiro SELECT; com * não dá para saber a posição
    r.escapa ||= blocos.some((b) => b.escapa) || (blocos.length > 1 && (r.estrela || blocos.some((b) => b.pessoais.some((i) => !alvo.saida(r.nomes[i])))));
    return r;
}

function bloco(b, alvo, prof) {
    const r = { nomes: [], pessoais: [], estrela: false, escapa: false };
    const m = /^\s*SELECT\b/i.exec(b);
    if (!m) return /^\s*\(/.test(b) ? analisar(b.trim().slice(0, fimDoParentese(b.trim(), 0) + 1), alvo, prof + 1) : r;
    const [lista, ...resto] = cortar(b.slice(m[0].length), /\bFROM\b/iy);
    const itens = cortar(lista.replace(/^\s*(?:DISTINCT|UNIQUE|ALL)\b/i, '').replace(/^\s*TOP\s*\(?\s*\d+\s*\)?/i, ''), /,/y);
    let emFuncao = false; const donos = []; // de quem é cada *: A.* é A
    itens.forEach((bruto, i) => {
        if (/^\s*(?:[\w$#]+\s*\.\s*)*\*\s*$/.test(bruto)) { r.estrela = true; donos.push(/([\w$#]+)\s*\.\s*\*/.exec(bruto)?.[1]); r.nomes.push(null); return; }
        const item = subconsultas(semUsoInterno(bruto), alvo, prof, (x) => { r.escapa ||= x.escapa; return x.pessoais.length || x.estrela ? alvo.nome : 'X'; });
        // JSON_VALUE(JSON_OBJECT(*), '$.INTERNO'): só JSON_OBJECT(*) sozinho mantém o nome do campo
        if (alvo.tabela && /\(\s*(?:[\w$#]{1,128}\s*\.\s*)?\*\s*\)/.test(item) && !/^\s*JSON_OBJECT\s*\([^()]*\)\s*(?:AS\s+)?[\w$#]*\s*$/i.test(item)) emFuncao = true;
        const nome = nomeDeSaida(item);
        r.nomes.push(nome);
        if (!tem(item, alvo)) return;
        r.pessoais.push(i);
        if (!alvo.saida(nome) && !(alvo.eh(nome) && /^[\w$#.\s]*$/.test(item) && !/[\w$#]\s+[\w$#]/.test(item.trim()))) r.escapa = true;
    });
    const [de] = cortar(resto.join(' FROM '), /\b(?:WHERE|GROUP\s+BY|ORDER\s+BY|HAVING|CONNECT\s+BY)\b/iy);
    let abre = false;
    const fonte = subconsultas(de, alvo, prof, (x) => { r.escapa ||= x.escapa; abre ||= x.estrela || x.pessoais.length > 0; return 'X'; });
    // A.* de uma subconsulta já conferida não traz as colunas da tabela ao lado
    const deSub = new Set([...fonte.matchAll(/\(X\)\s*(?:AS\s+)?([\w$#]+)/gi)].map((x) => x[1].toUpperCase()));
    const nomes = new Set(r.estrela && alvo.tabela ? (fonte.toUpperCase().match(PALAVRA) ?? []) : []);
    if (emFuncao && (abre || alvo.tabela.test(fonte))) r.escapa = true;
    // U.* com U de fora (APPLY, LATERAL) pode ser qualquer tabela
    if (r.estrela && alvo.tabela) r.estrela = abre || donos.some((d) => d && !nomes.has(d.toUpperCase())) || (alvo.tabela.test(fonte) && !donos.every((d) => d && deSub.has(d.toUpperCase()))) || (!!alvo.abertos && [...nomes].some((w) => alvo.abertos.has(w)));
    if ((abre || tem(fonte, alvo)) && COM_COLUNAS.test(fonte)) r.escapa = true;
    return r;
}

// Dica de leitura do SQL Server, TGFPAR P (NOLOCK): não é lista de colunas.
const DICA = /\(\s*(?:NOLOCK|READUNCOMMITTED|READPAST|UPDLOCK|ROWLOCK|HOLDLOCK|TABLOCK)(?:\s*,\s*(?:NOLOCK|READUNCOMMITTED|READPAST|UPDLOCK|ROWLOCK|HOLDLOCK|TABLOCK))*\s*\)/gi;

// Transformam coluna em outra coluna: com campo pessoal por perto, não dá para seguir o nome.
const REMODELA = /\b(?:UNPIVOT|PIVOT|MODEL|MATCH_RECOGNIZE|VALUES|TABLE|JSON_TABLE|STRING_SPLIT|OPENJSON)\b/i;

/** O SQL devolve dado pessoal com um nome que a máscara não reconheceria? */
export function sqlRenomeiaPessoal(texto, daFolha = false, quais = true) {
    let s = limpar(String(texto ?? '')).replace(DICA, ' ');
    const totais = s.length > 100_000 ? null : semTotaisDeFolha(s, (n) => isPersonalField(n, daFolha, quais));
    // VLRMOV na folha é salário: recebe um nome que a análise reconhece como pessoal
    if (totais !== null) s = totais;
    else if (daFolha) s = s.replace(PALAVRA, (w) => (isPersonalField(w, daFolha, quais) && !isPersonalField(w, false, quais) ? `${w}_SAL` : w));
    const i = s.search(/\b(?:WITH|SELECT)\b/i);
    if (i < 0) return false;
    if (s.length > 100_000 || REMODELA.test(s)) return tem(s, pessoal(quais)); // grande demais para analisar
    return analisar(s.slice(i).replace(/;\s*$/, ''), pessoal(quais)).escapa;
}

/** O SQL devolve senha, token ou chave com outro nome? `parametros`: o TEXTO da TSIPAR também conta. */
export function sqlRenomeiaSegredo(texto, parametros = null) {
    const s = limpar(String(texto ?? '')).replace(DICA, ' ');
    const alvo = { eh: (n) => isSecretField(n) || (parametros?.seguro === false && ehTextoDeParametro(n)), nome: 'SENHA', tabela: TABELA_COM_SEGREDO };
    alvo.saida = (n) => apelidoEsconde(n) || (parametros?.seguro === false && ehTextoDeParametro(n));
    const cita = tem(s, alvo);
    if (!cita && !alvo.tabela.test(s)) return false;
    const i = s.search(/\b(?:WITH|SELECT)\b/i);
    if (i < 0) return false;
    // grande demais para analisar: sem citar o campo, só * com união, WITH ou colunas renomeadas o traria
    if (s.length > 100_000) return cita || (s.includes('*') && /\b(?:UNION|WITH|MINUS|INTERSECT|EXCEPT)\b|\)\s{0,20}[\w$#]{1,128}\s{0,20}\(/i.test(s));
    if (/\b(?:JSON_TABLE|OPENJSON)\b/i.test(s) && /\bJSON_OBJECT\b|\bFOR\s{1,20}JSON\b/i.test(s)) return true;
    if (cita && REMODELA.test(s)) return true; // PIVOT e parecidos só trocam o nome de coluna citada
    return analisar(s.slice(i).replace(/;\s*$/, ''), alvo).escapa;
}

// Executam um SQL escrito dentro de um texto, que não dá para conferir.
const SQL_EM_TEXTO = /\b(?:DBMS_XMLGEN|DBMS_XMLQUERY|DBMS_SQL|XMLQUERY|XMLTABLE|DBURITYPE|SYS_DBURIGEN|OPENQUERY|OPENROWSET|OPENDATASOURCE)\b/i;

// Os que valem em toda empresa: XMLTABLE e XMLQUERY só leem XML, salvo quando buscam tabela.
const EXECUTA_TEXTO = /\b(?:DBMS_XMLGEN|DBMS_XMLQUERY|DBMS_SQL|DBURITYPE|SYS_DBURIGEN|OPENQUERY|OPENROWSET|OPENDATASOURCE)\b|oradb:|ora:view|fn:collection/i;
// montado em partes, ou vindo de coluna: GETXML(Q)
const MONTA_TEXTO = /DBMS_XML(?:GEN|QUERY)\s{0,20}\.\s{0,20}\w{1,60}\s{0,20}\(\s{0,20}(?!n?q?'|\s)|\|\||\b(?:CONCAT|N?CHR|REPLACE|TRANSLATE|REVERSE|UNISTR|UTL_\w+)\s{0,20}\(/i;

/** Textos com SQL nesta chamada. */
function sqls(name, args) {
    if (name === 'mge_dbexplorer_query') return [String(args?.sql ?? '')];
    if (name !== 'mge_generic_raw_service') return [];
    return textos(args.payload).filter((t) => /\bselect\b/i.test(t));
}

/**
 * Quais colunas da resposta são dado pessoal com apelido (TELEFONE CONTATO). Troca os nomes por um que a análise
 * reconhece e devolve um de cada vez: se o SQL volta a esconder o dado, é ele. Na dúvida, conta todas.
 */
function apelidosPessoais(name, args, colunas) {
    const daFolha = citaFolha(textos(args, true)); const consultas = sqls(name, args);
    const candidatas = colunas.filter((c) => !isPersonalField(c, daFolha));
    const escapa = (trocadas) => {
        const nomes = trocadas.map((c) => c.replace(/[^\w ]/g, '\\$&')).sort((a, b) => b.length - a.length).join('|');
        const re = nomes ? new RegExp(`(?<![\\w$#])(?:${nomes})(?![\\w$#])`, 'gi') : null;
        return consultas.some((t) => sqlRenomeiaPessoal(re ? t.replace(re, 'TELEFONE') : t, daFolha));
    };
    const achadas = candidatas.length > 80 || escapa(candidatas) ? [] : candidatas.filter((c) => escapa(candidatas.filter((x) => x !== c)));
    const s = new Set(achadas.length ? achadas : candidatas);
    return (c) => s.has(c);
}

/** A resposta traz valores da folha por funcionário? Total por grupo, já conferido, não. */
function respostaDaFolha(name, args) {
    const daFolha = citaFolha(textos(args, true));
    // relatório: só interessa o que ele soma; contar pessoas não é valor da folha
    if (name === 'mge_relatorio_gerar') return [args?.somar ?? []].flat().some((c) => isPersonalField(c, daFolha)) && 'relatorio';
    if (!daFolha || name !== 'mge_dbexplorer_query') return daFolha;
    const s = limpar(String(args?.sql ?? '')).replace(DICA, ' ');
    return (s.length > 100_000 || semTotaisDeFolha(s, (n) => isPersonalField(n, daFolha)) === null) && daFolha;
}

/** SELECT * em tabela com senha: a senha vem sem ser citada. Só COUNT(*) não traz coluna. */
const sqlTrazTudo = (payload) => textos(payload).some((t) => /\bselect\b/i.test(t) && t.includes('*') && TABELA_COM_SEGREDO.test(t) && limpar(t).replace(/\bcount\s{0,9}\(\s{0,9}\*\s{0,9}\)/gi, '').includes('*'));

/**
 * Listas de campos pedidas ao serviço genérico, para a resposta que só traz a posição. Pedido que cita um segredo
 * fora de uma lista reconhecida volta []: a posição dele é desconhecida, e nenhuma linha sem nome passa.
 */
function listasPedidas(payload, prot, parametros) {
    const { campo } = regraDe(prot, null, false, parametros);
    const out = [];
    (function andar(v) {
        if (!v || typeof v !== 'object') return;
        for (const [k, x] of Object.entries(v)) {
            const lista = /^(?:fields?|fieldset|list|campos?|colunas?|columns?)$/i.test(k) && (typeof x === 'string' ? x : x?.$ ?? x?.name);
            if (typeof lista === 'string') out.push(separarNomes(lista));
            if (/^(?:fields?|campos?|colunas?|columns?)$/i.test(k) && Array.isArray(x)) out.push(x.map((f) => String(f?.name ?? f?.fieldName ?? f?.$ ?? f ?? '')));
            andar(x);
        }
    }(payload));
    // um nome só pode ser o de um filtro: conta apenas se for protegido
    const listas = out.filter((l) => l.length > 1 || l.some((n) => campo(n)));
    if (prot.segredos) {
        const segredo = regraDe({}, null, false, parametros).campo;
        const nas = new Set(listas.flat().map((n) => n.split('.').pop().toUpperCase()));
        const citados = new Set(textos(payload, true).flatMap((x) => x.match(PALAVRA) ?? []));
        if (sqlTrazTudo(payload) || [...citados].some((n) => segredo(n) && !nas.has(n.split('.').pop().toUpperCase()))) return Object.assign([], { segredo: true });
    }
    return prot.mascarar || prot.bloquear || listas.some((l) => l.some((n) => campo(n))) ? listas : null;
}

// [protegido] aparece até no meio de um texto; [bloqueado] só substitui o valor inteiro
const temMarca = (t) => t.includes(MASK) || t.trim() === BLOQUEADO || t.includes(`'${BLOQUEADO}'`) || t.includes(`"${BLOQUEADO}"`) || t.includes(`>${BLOQUEADO}<`) || /q'.\[bloqueado\].'/i.test(t);

/** Senha, token e chave: vale em toda empresa que não desligou. */
function recusaDeSegredo(name, args) {
    const termina = 'Senha, token e chave são escondidos da IA nesta empresa.';
    if (name === 'mge_relatorio_gerar') { // o resumo do relatório traz o valor com outro nome
        const texto = leParametros(name, textos(args), limpar, args)?.seguro === false;
        const campo = [args?.agruparPor, args?.somar, args?.empilharPor, args?.evolucaoPor].flat().flatMap((c) => String(c ?? '').split(',')).find((c) => isSecretField(c) || (texto && ehTextoDeParametro(c.trim())));
        return campo ? `RECUSADO: ${campo.trim()} guarda ou pode guardar senha, token ou chave. ${termina}` : null;
    }
    const lista = sqls(name, args); const parametros = lista.length ? leParametros(name, lista, limpar) : null;
    if (lista.some((t) => EXECUTA_TEXTO.test(t) && (MONTA_TEXTO.test(t) || TABELA_COM_SEGREDO.test(t) || tem(t, { eh: isSecretField })))) {
        return `RECUSADO: este SQL executa outro SQL dentro de um texto, que cita uma tabela com senhas ou é montado em partes. ${termina} Escreva a consulta diretamente.`;
    }
    if (!lista.some((t) => sqlRenomeiaSegredo(t, parametros))) return null;
    return `RECUSADO: este SQL pode devolver senha, token ou chave com outro nome (apelido, expressão ou união), ou usa * em uma união. ${termina} Liste só as colunas necessárias, sem esses campos. Para saber se há senha, use CASE WHEN campo IS NULL THEN 'N' ELSE 'S' END.${parametros ? ' Em TSIPAR, traga CHAVE e TEXTO com o nome original.' : ''}`;
}

/** @returns null (pode seguir) | texto da recusa */
export function recusaDaProtecao(name, brutos, prot) {
    if (!/^mge_/.test(name)) return null; // roteamento, memória, receitas e ajuda não consultam o ERP
    const args = argumentos(name, brutos);
    // gravar o texto da máscara apagaria o dado verdadeiro; vale mesmo com a proteção já desligada
    if (!READ_TOOLS.has(name) && [...textos(brutos), ...textos(args)].some(temMarca)) {
        return `RECUSADO: os argumentos têm ${MASK} ou ${BLOQUEADO}, que é o texto da máscara e não o dado. Nada foi enviado. Tire esse campo da gravação ou peça o valor verdadeiro à pessoa.`;
    }
    if (SEM_CADASTRO.test(name)) return null;
    const segredo = prot.segredos !== false && recusaDeSegredo(name, args);
    if (segredo) return segredo;
    if (!(prot.mascarar || prot.bloquear)) return null;
    if (sqls(name, args).some((t) => SQL_EM_TEXTO.test(t))) {
        return 'RECUSADO: este SQL usa uma função que executa outro SQL dentro de um texto, e a proteção de dados desta empresa não consegue conferi-lo. Escreva a consulta diretamente.';
    }
    const daFolha = citaFolha(textos(args, true));
    if (prot.bloquear) {
        for (const t of textos(args, true)) {
            const campo = (limpar(t, true).match(PALAVRA) ?? []).find((w) => isSensitiveField(w, daFolha));
            if (campo) return `RECUSADO: ${campo.toUpperCase()} é dado pessoal sensível (LGPD, art. 5º, II), e esta empresa não o envia à IA. Não tente por outro campo ou serviço. Diga à pessoa para consultar no próprio Sankhya.`;
        }
    }
    if (prot.mascarar && sqls(name, args).some((t) => sqlRenomeiaPessoal(t, daFolha, prot.mascarar))) {
        if (daFolha && prot.mascarar !== 'cadastro') return `RECUSADO: esta pessoa não tem a permissão "Pode ver valores da folha" neste cliente, e por isso os valores da folha por funcionário não saem. Peça só o total por grupo de ${MINIMO_PESSOAS} pessoas ou mais, em um SELECT sem subconsulta. Ex.: SELECT CODEMP, SUM(VLREVENTO) TOTAL FROM TFPFOL GROUP BY CODEMP HAVING COUNT(DISTINCT CODFUNC) >= ${MINIMO_PESSOAS}. Com JOIN, conte o CODFUNC da mesma tabela do valor e com o mesmo apelido: SUM(L.VLREVENTO) com COUNT(DISTINCT L.CODFUNC). Outro dado pessoal da folha precisa vir com o nome original, sem apelido.`;
        return 'RECUSADO: este SQL devolve dado pessoal com outro nome (apelido, expressão ou união), ou usa * em uma união, e esta pessoa não tem a permissão para vê-lo neste cliente. Traga o campo com o nome original (ex.: SELECT CODPARC, TELEFONE), que sai mascarado, ou use COUNT. Filtrar por ele no WHERE é permitido.';
    }
    return null;
}

const TROCOU = 'RECUSADO: a empresa foi trocada durante esta chamada, e a proteção de dados da nova não deixa mostrar a resposta. O pedido já foi executado na empresa anterior: se era uma gravação, confira antes de repetir. Se era uma consulta, selecione a empresa e refaça sem apelido nos campos protegidos.';

const AVISO = 'Campos [protegido]: dado pessoal e valor da folha só aparecem para quem tem a permissão neste cliente. O administrador do portal liga em Usuários > Dados na conversa. Senha, token e chave não seguem essa permissão.';
const comAviso = (r, prot) => (prot.mascarar && r?.content?.some((c) => c?.text?.includes(MASK)) ? { ...r, content: [...r.content, { type: 'text', text: AVISO }] } : r);

/** Envolve a chamada: recusa antes, trata a resposta depois. `recusas` são textos do próprio gateway. */
export async function comProtecao(ctx, request, chamar, recusar, recusas) {
    const { name, arguments: args } = request.params;
    const antes = protecaoDe(ctx);
    const motivo = recusaDaProtecao(name, args ?? {}, antes);
    if (motivo) return recusar(motivo);
    const result = await chamar(request);
    const depois = protecaoDe(ctx); // a empresa pode ter sido trocada no meio: vale a proteção mais forte
    const canal = antes.canal || depois.canal;
    const prot = { mascarar: somaDoQueEsconde(antes.mascarar, depois.mascarar), bloquear: antes.bloquear || depois.bloquear, segredos: antes.segredos || depois.segredos };
    if (recusas.has(result)) return result;
    // o pedido foi conferido pela regra da empresa anterior: um apelido aceito lá esconderia o campo daqui
    const mais = Object.keys(prot).some((k) => prot[k] && prot[k] !== antes[k]);
    if (mais && recusaDaProtecao(name, args ?? {}, prot)) return recusar(TROCOU);
    if ((!canal && SEM_CADASTRO.test(name))) return result;
    const abertos = argumentos(name, args ?? {});
    const parametros = prot.segredos ? leParametros(name, textos(abertos), limpar, abertos) : null;
    // nas outras ferramentas, só o pedido que cita um segredo exige o nome de cada valor
    const listas = name === 'mge_generic_raw_service' ? listasPedidas(abertos.payload, prot, parametros) : listasPedidas(abertos, { segredos: prot.segredos }, parametros);
    const esconder = (q) => { const r = maskResult(result, regraDe(q, listas, respostaDaFolha(name, abertos), parametros)); return result?.isError && q.mascarar && q.mascarar !== 'folha' ? maskErro(r) : r; };
    // o que esta resposta mostra e não mostraria sem a permissão: apelido aceito ou campo sem máscara
    const liberou = () => {
        const cheia = { ...prot, mascarar: true }; const marcas = (q) => JSON.stringify(esconder(q).content).split(MASK).length;
        const escondidos = marcas(cheia) - marcas(prot); const comApelido = !!recusaDaProtecao(name, args ?? {}, cheia);
        return escondidos > 0 || comApelido ? { escondidos, apelidos: comApelido ? (colunas) => apelidosPessoais(name, abertos, colunas) : null } : null;
    };
    // vale também na empresa que não mascara: a pessoa tem a permissão e recebeu o dado
    const entregar = (r) => (antes.pode && antes.mascarar !== true && prot.mascarar !== true ? marcarLiberada(comAviso(r, prot), liberou) : comAviso(r, prot));
    if (!(prot.mascarar || prot.bloquear || prot.segredos)) return entregar(result);
    if (!(prot.mascarar || prot.bloquear)) return entregar(maskSegredos(result, listas, parametros));
    return entregar(esconder(prot));
}
