// Proteção de dados por empresa (docs/lgpd.md): máscara de dado pessoal e bloqueio de dado sensível para
// qualquer agente. O WhatsApp mascara sempre; nos demais, vale features.security.mascararDados e
// features.security.bloquearSensiveis.
//
// A resposta é tratada pelo NOME do campo. Por isso o SQL que troca o nome (TELEFONE AS X) é recusado
// antes de sair: o valor voltaria sem ser reconhecido.

import { BLOQUEADO, MASK, isPersonalField, isSensitiveField, maskResult, regraDe } from './lgpd-mask.js';
import { READ_TOOLS } from './tool-policy.js';

// Dicionário, telas, código-fonte e ajuda: não devolvem cadastro de pessoa, e trocar trecho de código o
// quebraria. Ferramenta nova fica fora desta lista, ou seja, protegida.
const SEM_CADASTRO = /^(?:mge_(?:dd|tela|menu|modulo|aag)_|mge_guia$|sankhya_ajuda_)/;
const PALAVRA = /[A-Za-z_][\w$#]*/g;
const SO_TEXTO = /^(?:titulo|subtitulo|filtros|rotulo\w*)$/; // aparecem no relatório, não consultam nada

/** O que vale agora nesta sessão. */
export function protecaoDe(ctx) {
    const s = ctx.currentFeatures?.()?.security;
    const canal = ctx.maskOn?.() === true;
    return { canal, mascarar: canal || s?.mascararDados === true, bloquear: s?.bloquearSensiveis === true };
}

function textos(v, out = []) {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach((x) => textos(x, out));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!SO_TEXTO.test(k)) { out.push(k); textos(x, out); }
    return out;
}

/** Sem comentários nem textos entre aspas simples; com aspas sobrando, o texto fica (na dúvida, confere tudo). */
function semLiterais(t) {
    const s = t.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
    return (s.match(/'/g)?.length ?? 0) % 2 ? s : s.replace(/'[^']*'/g, "''");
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

/** Troca cada subconsulta de `s` por `fn(resultado da análise)`. */
function subconsultas(s, prof, fn) {
    let out = '';
    for (let i = 0; i < s.length; i++) {
        if (s[i] !== '(' || !/^\(\s*(?:\(\s*)*(?:SELECT|WITH)\b/i.test(s.slice(i, i + 200))) { out += s[i]; continue; }
        let nivel = 0; let f = i;
        for (; f < s.length; f++) { if (s[f] === '(') nivel++; else if (s[f] === ')' && --nivel === 0) break; }
        out += `(${fn(analisar(s.slice(i + 1, f), prof + 1))})`;
        i = f;
    }
    return out;
}

/** Nome com que a coluna sai: apelido, ou o próprio campo quando é só ele. */
function nomeDeSaida(item) {
    const t = item.trim();
    const so = /^(?:[\w$#]+\.)*([\w$#]+)$/.exec(t);
    if (so) return so[1];
    const ap = /^([\s\S]*?[\w$#)'])\s*(?:\bAS\s+|\s|(?<=[)']))([A-Za-z_][\w$#]*)$/i.exec(t);
    return ap && !/^END$/i.test(ap[2]) ? ap[2] : null;
}

/** {pessoal: devolve campo pessoal com nome reconhecível; escapa: devolve com outro nome}. */
function analisar(sql, prof = 0) {
    const r = { pessoal: false, escapa: false };
    if (prof > 20) return { pessoal: true, escapa: true };
    let s = sql.trim();
    while (/^\(/.test(s) && /\)$/.test(s) && cortar(s, /(?!)/y).length === 1 && fechaNoFim(s)) s = s.slice(1, -1).trim();
    if (/^WITH\b/i.test(s)) {
        const partes = cortar(s, /\bSELECT\b/iy);
        const comLista = /[\w$#]\s*\([^()]*\)\s*AS\s*$/i;
        let antes = '';
        subconsultas(partes[0], prof, (x) => { r.escapa ||= x.escapa; r.cte ||= x.pessoal; return 'X'; });
        for (const p of partes[0].split(/\(\s*(?=SELECT\b|WITH\b)/i)) { antes = p; if (comLista.test(antes) && r.cte) r.escapa = true; }
        s = s.slice(partes[0].length);
    }
    const blocos = cortar(s, /\b(?:UNION(?:\s+ALL)?|INTERSECT|MINUS|EXCEPT)\b/iy);
    for (const b of blocos) {
        const m = /^\s*\(?\s*SELECT\b/i.exec(b);
        if (!m) { if (/^\s*\(/.test(b)) { const x = analisar(b, prof + 1); r.pessoal ||= x.pessoal; r.escapa ||= x.escapa; } continue; }
        const [lista, ...resto] = cortar(b.slice(m[0].length), /\bFROM\b/iy);
        for (const bruto of cortar(lista.replace(/^\s*(?:DISTINCT|UNIQUE|ALL)\b/i, '').replace(/^\s*TOP\s*\(?\s*\d+\s*\)?/i, ''), /,/y)) {
            const item = subconsultas(bruto, prof, (x) => (x.pessoal || x.escapa ? 'CGC_CPF' : 'X'));
            const semContagem = item.replace(/\bCOUNT\s*\([^()]*\)/gi, '0');
            if (!(semContagem.match(PALAVRA) ?? []).some((w) => isPersonalField(w))) continue;
            if (isPersonalField(nomeDeSaida(item))) r.pessoal = true; else r.escapa = true;
        }
        // tabela derivada no FROM: o que ela renomeia chega à consulta de fora
        const [de] = cortar(resto.join(' FROM '), /\b(?:WHERE|GROUP\s+BY|ORDER\s+BY|HAVING|CONNECT\s+BY)\b/iy);
        subconsultas(de, prof, (x) => { r.escapa ||= x.escapa; r.derivada ||= x.pessoal; return 'X'; });
        if (r.derivada && /\)\s*(?:AS\s+)?[\w$#]+\s*\(\s*[\w$#]+(?:\s*,\s*[\w$#]+)*\s*\)/i.test(de)) r.escapa = true;
    }
    // união: o nome da coluna vem do primeiro SELECT
    if (blocos.length > 1 && r.pessoal) r.escapa = true;
    return r;
}

function fechaNoFim(s) {
    let nivel = 0;
    for (let i = 0; i < s.length; i++) { if (s[i] === '(') nivel++; else if (s[i] === ')' && --nivel === 0) return i === s.length - 1; }
    return false;
}

/** O SQL devolve dado pessoal com um nome que a máscara não reconheceria? */
export function sqlRenomeiaPessoal(texto) {
    const s = semLiterais(String(texto ?? '')).replace(/["`[\]]/g, '');
    const i = s.search(/\b(?:WITH|SELECT)\b/i);
    if (i < 0) return false;
    // UNPIVOT transforma colunas em linhas, com outro nome; texto grande demais não é analisado
    if (s.length > 100_000 || /\bUNPIVOT\b/i.test(s)) return (s.match(PALAVRA) ?? []).some((w) => isPersonalField(w));
    return analisar(s.slice(i).replace(/;\s*$/, '')).escapa;
}

// Executam um SQL escrito dentro de um texto, que não dá para conferir.
const SQL_EM_TEXTO = /\b(?:DBMS_XMLGEN|DBMS_XMLQUERY|DBMS_SQL|XMLQUERY|XMLTABLE|DBURITYPE|SYS_DBURIGEN|OPENQUERY|OPENROWSET|OPENDATASOURCE)\b/i;

/** Textos com SQL nesta chamada. */
function sqls(name, args) {
    if (name === 'mge_dbexplorer_query') return [args?.sql];
    if (name !== 'mge_generic_raw_service' || !/\bselect\b/i.test(args?.payload ?? '')) return [];
    try { return textos(JSON.parse(args.payload)).filter((t) => /\bselect\b/i.test(t)); } catch { /* XML */ }
    return String(args.payload).split(/<!\[CDATA\[|\]\]>|<[^<>]*>/).filter((t) => /\bselect\b/i.test(t));
}

/** @returns null (pode seguir) | texto da recusa */
export function recusaDaProtecao(name, args, prot) {
    // gravar o texto da máscara apagaria o dado verdadeiro; vale mesmo com a proteção já desligada
    if (/^mge_/.test(name) && !READ_TOOLS.has(name) && textos(args).some((t) => t.includes(MASK) || t.includes(BLOQUEADO))) {
        return `RECUSADO: os argumentos têm ${MASK} ou ${BLOQUEADO}, que é o texto da máscara e não o dado. Nada foi enviado. Tire esse campo da gravação ou peça o valor verdadeiro à pessoa.`;
    }
    if (SEM_CADASTRO.test(name)) return null;
    if ((prot.mascarar || prot.bloquear) && sqls(name, args).some((t) => SQL_EM_TEXTO.test(t))) {
        return 'RECUSADO: este SQL usa uma função que executa outro SQL dentro de um texto, e a proteção de dados desta empresa não consegue conferi-lo. Escreva a consulta diretamente.';
    }
    if (prot.bloquear) {
        for (const t of textos(args)) {
            const campo = (semLiterais(t).match(PALAVRA) ?? []).find((w) => isSensitiveField(w));
            if (campo) return `RECUSADO: ${campo.toUpperCase()} é dado pessoal sensível (LGPD, art. 5º, II), e esta empresa não o envia à IA. Não tente por outro campo ou serviço. Diga à pessoa para consultar no próprio Sankhya.`;
        }
    }
    if (prot.mascarar && sqls(name, args).some(sqlRenomeiaPessoal)) {
        return 'RECUSADO: este SQL devolve dado pessoal com outro nome (apelido, expressão ou união), e a proteção desta empresa não o reconheceria. Traga o campo com o nome original (ex.: SELECT CODPARC, TELEFONE), que sai mascarado, ou use COUNT. Filtrar por ele no WHERE é permitido.';
    }
    return null;
}

/** Envolve a chamada: recusa antes, trata a resposta depois. `recusas` são textos do próprio gateway. */
export async function comProtecao(ctx, request, chamar, recusar, recusas) {
    const { name, arguments: args } = request.params;
    const antes = protecaoDe(ctx);
    const motivo = recusaDaProtecao(name, args ?? {}, antes);
    if (motivo) return recusar(motivo);
    const result = await chamar(request);
    const depois = protecaoDe(ctx); // a empresa pode ter sido trocada no meio: vale a proteção mais forte
    const canal = antes.canal || depois.canal;
    const prot = { mascarar: antes.mascarar || depois.mascarar, bloquear: antes.bloquear || depois.bloquear };
    if (recusas.has(result) || !(prot.mascarar || prot.bloquear) || (!canal && SEM_CADASTRO.test(name))) return result;
    return maskResult(result, regraDe(prot));
}
