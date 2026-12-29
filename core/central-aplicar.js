// Aplica as regras da Central de Certificações às leituras (issue #161), antes de a chamada ir ao ERP:
// a pessoa recebe só as linhas que o usuário dela vê no Sankhya. Filha, neta e cruzamento seguem as
// donas (core/central-cadeia-source.js). Quem não tem regra que esconde linhas não é tocado.
// Na dúvida, recusa: nunca devolve a consulta sem filtro.
import { LoginRecusado, textoLoginRecusado } from './login-block.js';
import { MAPA_CADASTRO, colunasDaTabela, escondeLinhas, filtroDaTabela, normalizar, regrasDaTabela } from './central-certificacao.js';
import { referenciasDoSql } from './sql-tables.js';
import { ligacoesCitadas } from './perm-guard.js';

const PROFUNDIDADE = 6;
const ENTITY_ARG = { mge_crud_find: 'entityName', mge_crud_load_records: 'rootEntity', mge_crud_resumir: 'rootEntity', mge_relatorio_gerar: 'rootEntity' };
const OUTRAS = new Set(['mge_nota_segunda_via', 'mge_boleto_segunda_via', 'mge_simular_valores_nota', 'mge_kardex_gerar', 'mge_consulta_produtos', 'mge_generic_raw_service']);
export const filtravel = (name) => name === 'mge_dbexplorer_query' || Object.hasOwn(ENTITY_ARG, name) || OUTRAS.has(name);

// palavras do SQL que podem vir antes de "(" e funções do próprio banco; o resto pode ser função do cliente
const ANTES_DE_PARENTESES = new Set(`SELECT FROM WHERE AND OR NOT IN EXISTS ON AS BY HAVING WHEN THEN ELSE CASE BETWEEN LIKE UNION ALL ANY SOME INTERSECT MINUS EXCEPT DISTINCT
OVER WITHIN GROUP KEEP USING VALUES JOIN APPLY PARTITION ORDER IS TOP WITH FOR PIVOT UNPIVOT SETS ROLLUP CUBE GROUPING ESCAPE PRIOR CONNECT START ROWS RANGE OFFSET FETCH NEXT FILTER
CHAR VARCHAR VARCHAR2 NVARCHAR NVARCHAR2 NCHAR NUMBER NUMERIC DECIMAL FLOAT BINARY VARBINARY RAW DATETIME2 TIME TIMESTAMP DATETIMEOFFSET
ABS ACOS ASIN ATAN ATAN2 CEIL CEILING COS COSH EXP FLOOR LN LOG LOG10 MOD POWER ROUND SIGN SIN SINH SQRT SQUARE TAN TANH TRUNC REMAINDER BITAND PI RADIANS DEGREES
ASCII CHR CONCAT CONCAT_WS INITCAP INSTR LENGTH LENGTHB LEN DATALENGTH LOWER UPPER LPAD RPAD LTRIM RTRIM TRIM REPLACE REPLICATE REVERSE SPACE STUFF SUBSTR SUBSTRB SUBSTRING LEFT RIGHT CHARINDEX PATINDEX TRANSLATE SOUNDEX STR FORMAT QUOTENAME UNICODE
REGEXP_LIKE REGEXP_REPLACE REGEXP_SUBSTR REGEXP_INSTR REGEXP_COUNT
COALESCE NVL NVL2 NULLIF ISNULL DECODE IIF CHOOSE GREATEST LEAST LNNVL NANVL CAST CONVERT TRY_CAST TRY_CONVERT PARSE TRY_PARSE TO_CHAR TO_NUMBER TO_DATE TO_TIMESTAMP TO_CLOB TO_NCHAR TO_CHAR RAWTOHEX HEXTORAW
ADD_MONTHS MONTHS_BETWEEN LAST_DAY NEXT_DAY EXTRACT NUMTODSINTERVAL NUMTOYMINTERVAL DATEADD DATEDIFF DATEDIFF_BIG DATENAME DATEPART DATEFROMPARTS DAY MONTH YEAR EOMONTH GETDATE GETUTCDATE SYSDATETIME ISDATE ISNUMERIC
COUNT COUNT_BIG SUM AVG MIN MAX STDDEV STDDEV_POP STDDEV_SAMP STDEV STDEVP VARIANCE VAR VARP VAR_POP VAR_SAMP MEDIAN LISTAGG STRING_AGG CORR COVAR_POP COVAR_SAMP PERCENTILE_CONT PERCENTILE_DISC APPROX_COUNT_DISTINCT
XMLAGG XMLELEMENT XMLFOREST XMLATTRIBUTES PATH ROOT HASHBYTES STANDARD_HASH ORA_HASH SYS_CONTEXT NEWID JSON_VALUE JSON_OBJECT JSON_ARRAYAGG DATETRUNC
ROW_NUMBER RANK DENSE_RANK PERCENT_RANK CUME_DIST NTILE LAG LEAD FIRST_VALUE LAST_VALUE NTH_VALUE RATIO_TO_REPORT GROUPING_ID SYS_CONNECT_BY_PATH`.split(/\s+/));

const METODOS_XML = new Set(['VALUE', 'NODES', 'EXIST', 'GETCLOBVAL', 'GETSTRINGVAL']);

// tabela cuja chave É o código da regra: a raiz que confere a mesma regra já conferiu este registro
const CADASTRO_DA_REGRA = Object.fromEntries(Object.entries({ TSIEMP: 'Empresa', TGFEMP: 'Empresa', TGFPAR: 'Parceiro', TGFPRO: 'Produto', TGFTOP: 'TOP', TGFNAT: 'Natureza',
    TSICUS: 'Centro de Resultado', TCSPRJ: 'Projeto', TGFLOC: 'Local', TSICTA: 'Conta Bancária' }).map(([t, i]) => [t, normalizar(i)]));

const inteiro = (v) => (Number.isInteger(v) ? v : typeof v === 'string' && /^\d{1,15}$/.test(v.trim()) ? Number(v.trim()) : null);
// tabelas cuja regra completa não foi replicada: com a regra em questão, recusa em vez de filtrar pela metade
const INCOMPLETAS = { TGFLIV: 'PARCEIRO', TGFITC: 'GRUPO DE PRODUTO', TGFMBC: 'CONTA BANCARIA' };
class SemFiltro extends Error {}
const R = (motivo) => ({ recusa: `RECUSADO: as regras de acesso desta pessoa no Sankhya (Central de Certificações) limitam as linhas que ela vê, e ${motivo}` });

/**
 * @param {{regras:Array, parametros:object, cadeia:ReturnType<import('./central-cadeia-source.js').criarFonteCadeia>}} o
 */
export function criarFiltro({ regras, parametros: par, cadeia }) {
    const usadas = regras.filter(escondeLinhas);
    const memo = new Map();
    let n = 0;

    /** Filtro das colunas da própria tabela. */
    function proprio(t, alias, modo) {
        const o = { variante: par.variante, visualizaNulo: par.visualizaNulo, composta: par.composta, alias };
        const cadastro = modo === 'cadastro' && Object.hasOwn(MAPA_CADASTRO, t);
        const partes = [filtroDaTabela(t, usadas, { ...o, modo: cadastro ? 'cadastro' : 'sql' })];
        // regra de duas instâncias: o painel do Sankhya não a trata; aqui vale o que a tela esconde
        if (!cadastro && par.composta) partes.push(filtroDaTabela(t, usadas.filter((r) => r.instSec), { ...o, modo: 'cadastro' }));
        return partes.filter(Boolean);
    }

    /** Regras que `proprio` aplica nas colunas da própria tabela. */
    function regrasProprias(t, modo) {
        const o = { variante: par.variante, composta: par.composta };
        const cadastro = modo === 'cadastro' && Object.hasOwn(MAPA_CADASTRO, t);
        return [...regrasDaTabela(t, usadas, { ...o, modo: cadastro ? 'cadastro' : 'sql' }),
            ...(!cadastro && par.composta ? regrasDaTabela(t, usadas.filter((r) => r.instSec), { ...o, modo: 'cadastro' }) : [])]
            .map(({ regra }) => (regra.instSec ? `${regra.instPrinc} + ${regra.instSec}` : regra.instPrinc));
    }

    /** Alguma regra alcança a tabela, por ela ou por uma dona? Devolve as instâncias. */
    async function instancias(tab, modo = 'sql', visitadas = []) {
        const t = tab.toUpperCase();
        const chave = `${modo}:${t}`;
        if (memo.has(chave)) return memo.get(chave);
        if (visitadas.length > PROFUNDIDADE) throw new Error('cadeia de tabelas longa demais');
        const inst = usadas.flatMap((r) => [r.instPrinc, r.instSec]).filter(Boolean).map(normalizar);
        if (inst.includes(INCOMPLETAS[t]) || /^TPR/.test(t) || (!regrasProprias(t, modo).length && (await cadeia.vinculos(t)).incerta)) throw new SemFiltro(t);
        const out = new Set(regrasProprias(t, modo));
        let cortou = false;
        for (const d of (await cadeia.vinculos(t)).donos) {
            if (d.tabela === t) continue;
            if (visitadas.includes(d.tabela)) { cortou = true; continue; }
            for (const i of await instancias(d.tabela, modo, [...visitadas, t])) out.add(i);
        }
        const v = [...out];
        if (!cortou) memo.set(chave, v);
        return v;
    }

    /** As donas da tabela, em todos os níveis (o filtro da linha já exige todas visíveis). */
    async function donas(tab, vistas = new Set()) {
        for (const d of (await cadeia.vinculos(tab)).donos) if (!vistas.has(d.tabela)) { vistas.add(d.tabela); await donas(d.tabela, vistas); }
        return vistas;
    }

    /** Condição SQL para a linha `alias` da tabela ser visível, ou null quando nada a filtra. */
    async function condicao(tab, alias, modo, visitadas = []) {
        const t = tab.toUpperCase();
        if (!(await instancias(t, modo)).length) return null;
        const partes = proprio(t, alias, modo);
        for (const d of (await cadeia.vinculos(t)).donos) {
            if (d.tabela === t || visitadas.includes(d.tabela) || !d.campos.length) continue;
            if (visitadas.length >= PROFUNDIDADE) throw new Error('cadeia de tabelas longa demais');
            const dono = `CCD${++n}`;
            const c = await condicao(d.tabela, dono, modo, [...visitadas, t]);
            if (!c) continue;
            // some se QUALQUER dono preenchido for invisível; sem dono (nulo ou 0) passa
            const chave = d.campos.map(([a, b]) => `${dono}.${b} = ${alias}.${a}`).join(' AND ');
            partes.push(`NOT EXISTS (SELECT 1 FROM ${d.tabela} ${dono} WHERE ${chave} AND NOT (${c}))`);
        }
        return partes.length ? partes.join(' AND ') : null;
    }

    /** Reescreve um SELECT (ou um trecho com subconsultas): cada tabela vira a versão já filtrada. */
    async function sql(texto) {
        const s = String(texto ?? '');
        const { refs, tokens, ctes, duvida } = referenciasDoSql(s);
        if (duvida) return R(`não dá para conferir esta consulta (${duvida}). Reescreva com as tabelas direto no FROM/JOIN.`);
        const doBanco = await cadeia.funcoes();
        for (let i = 0; i < tokens.length; i++) {
            const tok = tokens[i];
            if (tok.t === ';' && i < tokens.length - 1) return R('a consulta tem mais de um comando. Envie um SELECT de cada vez.');
            if (tok.t !== 'id') continue;
            const up = tok.v.toUpperCase();
            if (up === 'WITH' && ['FUNCTION', 'PROCEDURE'].includes(tokens[i + 1]?.v?.toUpperCase())) return R('a consulta define uma função própria. Reescreva sem ela.');
            const prox = tokens[i + 1]; const ant = tokens[i - 1]; const ant2 = tokens[i - 2];
            const chamada = prox?.t === '(' && (tok.q || !ANTES_DE_PARENTESES.has(up))
                && !(tokens[i + 2]?.v === '+' && tokens[i + 3]?.t === ')') // junção externa do Oracle: P.CODPARC(+)
                && !ctes.includes(up) // WITH X (colunas) AS
                && ant?.t !== ')' && !(ant?.v?.toUpperCase?.() === 'AS' && ant2?.t === ')') // (VALUES ...) DT(N)
                && !(METODOS_XML.has(up) && ant?.v === '.' && ant2?.t === ')')
                && !refs.some((r) => r.dica?.ini === prox.ini);
            const apelidado = tok.partes.length > 1 && refs.some((r) => (r.apelido ?? r.nome).toUpperCase() === tok.partes[0].toUpperCase());
            if (chamada || (!apelidado && tok.partes.some((p) => doBanco.has(p.toUpperCase())))) return R(`a função "${tok.v}" pode ler tabelas por dentro. Reescreva sem ela, consultando as tabelas direto.`);
        }
        for (const c of ctes) if (await cadeia.tipo(c)) return R(`o WITH usa o nome de uma tabela (${c}). Troque esse nome.`);
        const filtrou = [];
        let out = s;
        for (const r of [...refs].sort((a, b) => b.ini - a.ini)) {
            if (r.remota) return R(`"${r.nome}" está em outro banco e não dá para conferir.`);
            if (r.esquema.length > 1 || (r.esquema.length && !(await cadeia.esquemas()).has(r.esquema[0]))) return R(`"${r.esquema.join('.')}.${r.nome}" está em outro banco ou esquema e não dá para conferir.`);
            const tipo = await cadeia.tipo(r.nome);
            const mapeada = colunasDaTabela(r.nome, 'sql').length > 0;
            if (tipo !== 'tabela' && !mapeada) {
                return R(tipo === 'view' ? `"${r.nome}" é uma visão, que pode juntar linhas que ela não vê. Consulte as tabelas de origem.` : `"${r.nome}" não foi reconhecida como tabela.`);
            }
            const c = await condicao(r.nome, 'CCT', 'sql');
            if (!c) continue;
            if (r.especial) return R(`${r.especial} logo depois de ${r.nome} não pode ser filtrado. Use uma subconsulta: (SELECT * FROM ${r.nome}).`);
            filtrou.push({ tabela: r.nome, instancias: await instancias(r.nome) });
            if (r.dica) out = out.slice(0, r.dica.ini) + ' ' + out.slice(r.dica.fim);
            const dica = r.dica ? ` ${/^\(/.test(s.slice(r.dica.ini, r.dica.fim)) ? 'WITH ' : ''}${s.slice(r.dica.ini, r.dica.fim)}` : '';
            out = `${out.slice(0, r.ini)}(SELECT CCT.* FROM ${s.slice(r.ini, r.fim)} CCT${dica} WHERE ${c})${r.apelido ? '' : ` ${r.nome}`}${out.slice(r.fim)}`;
        }
        return { sql: out, filtrou };
    }

    return { regras: usadas, condicao, instancias, regrasProprias, donas, sql };
}

/** O critério da pessoa entra entre parênteses: não pode ter comentário nem fechar o parêntese antes da hora. */
function criterioFechado(texto) {
    const { tokens, duvida } = referenciasDoSql(texto);
    if (duvida || /[[\]"]/.test(String(texto).replace(/'(?:[^']|'')*'/g, "''")) || /--|\/\*/.test(String(texto).replace(/'(?:[^']|'')*'/g, "''"))) return false;
    let nivel = 0;
    for (const t of tokens) { if (t.t === ';') return false; if (t.t === '(') nivel++; else if (t.t === ')' && --nivel < 0) return false; }
    return nivel === 0;
}

const juntar = (listas) => { const m = new Map(); for (const f of listas.flat()) m.set(f.tabela, f); return [...m.values()]; };

/**
 * @param {{name:string, args:object, codUsu:number|null, certificacao:{regras:Function, parametros:Function}, cadeia:object,
 *   tabelaDaEntidade:(e:string)=>Promise<string|null>, sel:(sql:string)=>Promise<Array<Record<string,any>>>}} o
 * @returns {Promise<null | {recusa:string} | {args:object, filtrou:{tabela:string, instancias:string[]}[]}>} null = nada a fazer
 */
export async function aplicarCentral({ name, args, codUsu, certificacao, cadeia, tabelaDaEntidade, sel }) {
    if (!filtravel(name) || codUsu === 0) return null;
    if (!Number.isInteger(codUsu)) return { recusa: 'RECUSADO: o usuário do Sankhya desta pessoa não está confirmado, e esta empresa filtra as consultas pelas regras de cada usuário. Peça que confirme o usuário no portal snkia.' };
    try {
        const regras = await certificacao.regras(codUsu);
        if (!regras.some(escondeLinhas)) return null;
        const parametros = await certificacao.parametros();
        if (!parametros.variante) return R('a versão do Sankhya desta empresa ainda não foi conferida para aplicar essas regras. Fale com o administrador do MCP.');
        const f = criarFiltro({ regras, parametros, cadeia });
        if (name === 'mge_dbexplorer_query') {
            const r = await f.sql(args?.sql);
            return r.recusa ? r : r.filtrou.length ? { args: { ...args, sql: r.sql }, filtrou: juntar([r.filtrou]) } : null;
        }
        if (Object.hasOwn(ENTITY_ARG, name)) return await cadastro(name, args, f, tabelaDaEntidade);
        if (name === 'mge_generic_raw_service') return R('o serviço genérico não pode ser filtrado. Use as ferramentas específicas de consulta.');
        return await outras(name, args ?? {}, f, sel);
    } catch (e) {
        if (e instanceof SemFiltro) return R(`a tabela ${e.message} não tem como ser filtrada pelo MCP ainda. Consulte pela tela do Sankhya.`);
        if (e instanceof LoginRecusado) return { recusa: textoLoginRecusado(e) };
        return { recusa: 'RECUSADO: não foi possível ler agora as regras de acesso desta pessoa no Sankhya. Diga para tentar de novo em instantes.' };
    }
}

async function cadastro(name, args, f, tabelaDaEntidade) {
    const tab = await tabelaDaEntidade(String(args?.[ENTITY_ARG[name]] ?? ''));
    if (!tab) return R('a entidade não foi encontrada no dicionário.');
    const daRaiz = await f.instancias(tab, 'cadastro');
    const propriasDaRaiz = f.regrasProprias(tab, 'cadastro');
    const donas = await f.donas(tab);
    // dados de outra tabela trazidos pela ligação (CabecalhoNota.VLRNOTA): a tela da raiz não confere a
    // linha ligada. Só passam a dona (já conferida) e o cadastro que a própria regra da raiz já limita
    for (const lig of ligacoesCitadas(args)) {
        const t = await tabelaDaEntidade(lig);
        if (!t) return R(`não foi possível conferir a ligação ${lig}.`);
        const daLigada = await f.instancias(t, 'cadastro');
        if (!daLigada.length || donas.has(t) || t === tab && lig === args[ENTITY_ARG[name]]) continue;
        if (!daLigada.every((i) => CADASTRO_DA_REGRA[t] === normalizar(i) && propriasDaRaiz.includes(i))) return R(`não dá para filtrar os dados de ${lig} por esta entidade. Consulte ${lig} direto.`);
    }
    const chave = name === 'mge_crud_find' ? 'filtroPersonalizado' : 'criteriaExpression';
    for (const [k, v] of Object.entries(args)) {
        if (k !== chave && k !== 'criterioFields' && k !== 'parameters' && /\bselect\b/i.test(JSON.stringify(v ?? ''))) return R(`o argumento ${k} não aceita subconsulta.`);
    }
    const original = String(args[chave] ?? '').trim();
    if (original && !criterioFechado(original)) return R('não dá para conferir o filtro enviado. Reescreva sem comentários, aspas duplas ou colchetes e com os parênteses fechados.');
    const sub = original ? await f.sql(original) : { sql: '', filtrou: [] };
    if (sub.recusa) return sub;
    const c = await f.condicao(tab, 'this', 'cadastro');
    if (!c) return sub.filtrou.length ? { args: { ...args, [chave]: sub.sql }, filtrou: juntar([sub.filtrou]) } : null;
    if (name === 'mge_crud_find') return R('mge_crud_find não aceita esse filtro. Use mge_crud_load_records, com os mesmos campos.');
    return { args: { ...args, [chave]: sub.sql ? `(${c}) AND (${sub.sql})` : c }, filtrou: juntar([sub.filtrou, [{ tabela: tab, instancias: daRaiz }]]) };
}

/** Ferramentas que partem de um registro: confere se a pessoa vê o registro, ou recusa. */
async function outras(name, args, f, sel) {
    const ve = async (tab, onde) => {
        const c = await f.condicao(tab, 'CCT', 'cadastro');
        if (!c) return true;
        const [r] = await sel(`SELECT COUNT(*) AS TODAS, SUM(CASE WHEN ${c} THEN 1 ELSE 0 END) AS VISIVEIS FROM ${tab} CCT WHERE ${onde}`);
        return Number(r?.TODAS ?? 0) === Number(r?.VISIVEIS ?? 0);
    };
    const escondido = (o) => R(`${o} não está entre os registros que ela pode ver.`);
    const semId = (o) => R(`é preciso informar ${o}.`);
    // presente e fora do formato: recusa. A ferramenta converteria de outro jeito ("3.0" vira 3)
    const tem = (v) => v !== undefined && v !== null;
    for (const [k, v] of Object.entries({ nuNota: args.nuNota, nuFin: args.nuFin })) if (tem(v) && inteiro(v) === null) return R(`${k} tem de ser um número inteiro.`);
    if (name === 'mge_nota_segunda_via' && tem(args.chave) && (typeof args.chave !== 'string' || args.chave.replace(/\D/g, '').length !== 44)) return R('a chave da NF-e tem 44 dígitos.');
    const nota = inteiro(args.nuNota);
    if (name === 'mge_nota_segunda_via') {
        const chave = String(args.chave ?? '').replace(/\D/g, '');
        if (nota === null && chave.length !== 44) return semId('nuNota ou a chave da NF-e');
        if (nota !== null && !(await ve('TGFCAB', `CCT.NUNOTA = ${nota}`))) return escondido('esta nota');
        if (chave.length === 44 && !(await ve('TGFCAB', `CCT.CHAVENFE = '${chave}'`))) return escondido('esta nota');
        return null;
    }
    if (name === 'mge_boleto_segunda_via') {
        const fin = inteiro(args.nuFin);
        if (nota === null && fin === null) return semId('nuFin ou nuNota');
        if (fin !== null && !(await ve('TGFFIN', `CCT.NUFIN = ${fin}`))) return escondido('este título');
        if (nota !== null && !(await ve('TGFCAB', `CCT.NUNOTA = ${nota}`) && await ve('TGFFIN', `CCT.NUNOTA = ${nota}`))) return escondido('esta nota');
        return null;
    }
    const inst = f.regras.flatMap((r) => [r.instPrinc, r.instSec]).filter(Boolean).map(normalizar);
    const so = (...ok) => inst.every((i) => ok.includes(i));
    const registro = async (tab, campo, v, rotulo) => {
        if (!tem(v)) return null;
        const id = inteiro(v);
        if (id === null) return R(`o código de ${rotulo} não é válido.`);
        return (await ve(tab, `CCT.${campo} = ${id}`)) ? null : escondido(rotulo);
    };
    if (name === 'mge_simular_valores_nota') {
        const cab = args.cabecalho ?? {}; const it = args.item ?? {};
        return await registro('TGFCAB', 'NUNOTA', cab.nuNotaModelo, 'a nota modelo') ?? await registro('TSIEMP', 'CODEMP', cab.codEmp, 'a empresa')
            ?? await registro('TGFPAR', 'CODPARC', cab.codParc, 'o parceiro') ?? await registro('TGFPRO', 'CODPROD', it.codProd, 'o produto');
    }
    if (name === 'mge_kardex_gerar') {
        // o Kardex soma movimentos de qualquer TOP, parceiro ou centro de resultado
        if (!so('EMPRESA', 'PRODUTO')) return R('o Kardex soma movimentos que ela não vê.');
        if (inteiro(args.codEmp) === null) return semId('codEmp');
        if (inst.includes('PRODUTO') && inteiro(args.codProd) === null) return semId('codProd');
        return await registro('TSIEMP', 'CODEMP', args.codEmp, 'a empresa') ?? await registro('TGFPRO', 'CODPROD', args.codProd, 'o produto');
    }
    // consulta de produtos: mostra estoque de todas as empresas e locais
    if (inst.includes('EMPRESA') || inst.includes('LOCAL')) return R('esta consulta mostra o estoque de todas as empresas e locais. Use uma consulta SQL, que já vem filtrada.');
    return await registro('TGFPRO', 'CODPROD', args.codProd, 'o produto') ?? await registro('TGFPAR', 'CODPARC', args.codParc, 'o parceiro')
        ?? await registro('TGFCAB', 'NUNOTA', args.nuNota, 'a nota');
}

/** Aviso que acompanha a resposta filtrada. */
export const avisoFiltro = (filtrou) => `AVISO: resultado filtrado pelas regras do usuário no Sankhya (Central de Certificações) em ${filtrou.map((f) => `${f.tabela} por ${f.instancias.join(', ')}`).join('; ')}. `
    + 'Totais e contagens valem só para o que esta pessoa pode ver: diga isso ao apresentar o número.';
