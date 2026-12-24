// De quais tabelas cada tabela depende (core/central-cadeia.js). Tabela padrão do Sankhya: mapa fixo,
// aprovado em 24/12/2026 (core/data/central-cadeia.json). Tabela própria do cliente (AD_...): lida do
// dicionário e das chaves do banco dele, na hora, com cache. Só SELECT. Falha de leitura = erro.
import { readFileSync } from 'node:fs';
import { classificar } from './central-cadeia.js';

const PADRAO = JSON.parse(readFileSync(new URL('./data/central-cadeia.json', import.meta.url), 'utf8')).tabelas;
const ABREM = new Set(['filha', 'cruzamento', 'aprovada']);
const TABELA = /^[A-Z][A-Z0-9_$#]{0,127}$/;
const MAX_VIZINHAS = 400;

// padrão do Sankhya sem dona conhecida: não há como dizer de quem é a linha
const SEM_DONA = new Set(['revisar', 'sem-dono', 'so-cadastro-comum']);

const doPadrao = (t) => { const [grupo, ...ds] = PADRAO[t]; return { grupo, incerta: (SEM_DONA.has(grupo) && !ds.length) || (grupo === 'sensivel' && t.startsWith('TFP')), donos: ds.map(([tabela, campos]) => ({ tabela, campos })) }; };
const emLotes = (xs, n = 200) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

/**
 * @param {(sql:string)=>Promise<Array<Record<string,any>>>} sel
 * @param {{banco?:string|null, agora?:()=>number, ttl?:number}} [o]
 */
export function criarFonteCadeia(sel, { banco = null, agora = () => Date.now(), ttl = 600_000 } = {}) {
    const cache = new Map();
    async function lembrar(chave, fn) {
        const c = cache.get(chave);
        if (c && agora() - c.em < ttl) return c.v;
        const v = await fn();
        cache.set(chave, { em: agora(), v });
        return v;
    }
    const nome = (t) => { const n = String(t ?? '').trim().toUpperCase(); if (!TABELA.test(n)) throw new Error('tabela inválida'); return n; };
    const sqlServer = () => lembrar('banco', async () => {
        if (banco) return banco === 'sqlserver';
        try { await sel('SELECT 1 AS X FROM DUAL'); return false; } catch { await sel('SELECT DB_NAME() AS X'); return true; }
    });

    /** 'tabela' | 'view' | null (não existe ou não dá para saber) */
    const tipo = async (tab) => {
        const t = nome(tab);
        if (Object.hasOwn(PADRAO, t)) return PADRAO[t][0] === 'view' ? 'view' : 'tabela';
        return lembrar(`tipo:${t}`, async () => {
            const rs = await sel(await sqlServer()
                ? `SELECT RTRIM(TYPE) AS TIPO FROM SYS.OBJECTS WHERE NAME = '${t}'`
                : `SELECT OBJECT_TYPE AS TIPO FROM USER_OBJECTS WHERE OBJECT_NAME = '${t}' AND OBJECT_TYPE NOT LIKE '%PARTITION%'`);
            const tipos = rs.map((r) => String(r.TIPO).trim().toUpperCase());
            // visão, sinônimo e o que mais houver com o nome: não dá para conferir por dentro
            return tipos.length ? (tipos.every((x) => x === 'TABLE' || x === 'U') ? 'tabela' : 'view') : null;
        });
    };

    async function lerVinculos(t) {
        const ligs = await sel('SELECT O.NOMETAB AS TORIG, D.NOMETAB AS TDEST, L.NUINSTORIG, L.NUINSTDEST, L.INSERIR, L.ALTERAR, L.EXCLUIR, CO.NOMECAMPO AS CORIG, CD.NOMECAMPO AS CDEST'
            + ' FROM TDDLIG L INNER JOIN TDDINS O ON (O.NUINSTANCIA = L.NUINSTORIG) INNER JOIN TDDINS D ON (D.NUINSTANCIA = L.NUINSTDEST)'
            + ' INNER JOIN TDDLGC G ON (G.NUINSTORIG = L.NUINSTORIG AND G.NUINSTDEST = L.NUINSTDEST)'
            + ' INNER JOIN TDDCAM CO ON (CO.NUCAMPO = G.NUCAMPOORIG) INNER JOIN TDDCAM CD ON (CD.NUCAMPO = G.NUCAMPODEST)'
            + ` WHERE O.NOMETAB = '${t}' OR D.NOMETAB = '${t}'`);
        const ms = await sqlServer();
        const chaves = await sel(ms
            ? `SELECT C.CONSTRAINT_OBJECT_ID AS FK, OBJECT_NAME(C.REFERENCED_OBJECT_ID) AS REF, COL_NAME(C.PARENT_OBJECT_ID, C.PARENT_COLUMN_ID) AS COL, COL_NAME(C.REFERENCED_OBJECT_ID, C.REFERENCED_COLUMN_ID) AS RCOL FROM SYS.FOREIGN_KEY_COLUMNS C WHERE C.PARENT_OBJECT_ID = OBJECT_ID('${t}')`
            : `SELECT C.CONSTRAINT_NAME AS FK, R.TABLE_NAME AS REF, A.COLUMN_NAME AS COL, B.COLUMN_NAME AS RCOL FROM USER_CONSTRAINTS C INNER JOIN USER_CONSTRAINTS R ON (R.CONSTRAINT_NAME = C.R_CONSTRAINT_NAME) INNER JOIN USER_CONS_COLUMNS A ON (A.CONSTRAINT_NAME = C.CONSTRAINT_NAME) INNER JOIN USER_CONS_COLUMNS B ON (B.CONSTRAINT_NAME = R.CONSTRAINT_NAME AND B.POSITION = A.POSITION) WHERE C.CONSTRAINT_TYPE = 'R' AND C.TABLE_NAME = '${t}'`);
        const T = (v) => String(v ?? '').trim().toUpperCase();
        const ligacoes = new Map(); const fks = new Map();
        for (const r of ligs) {
            const k = `${r.NUINSTORIG}>${r.NUINSTDEST}`;
            if (!ligacoes.has(k)) ligacoes.set(k, { origem: T(r.TORIG), destino: T(r.TDEST), campos: [], inserir: r.INSERIR, alterar: r.ALTERAR, excluir: r.EXCLUIR });
            ligacoes.get(k).campos.push([T(r.CORIG), T(r.CDEST)]);
        }
        for (const r of chaves) {
            if (!fks.has(r.FK)) fks.set(r.FK, { tabela: t, referencia: T(r.REF), campos: [] });
            fks.get(r.FK).campos.push([T(r.COL), T(r.RCOL)]);
        }
        const vizinhas = [...new Set([t, ...[...ligacoes.values()].flatMap((l) => [l.origem, l.destino]), ...[...fks.values()].map((f) => f.referencia)])].filter((x) => TABELA.test(x));
        if (vizinhas.length > MAX_VIZINHAS) throw new Error('ligações demais');
        const pks = {};
        for (const lote of emLotes(vizinhas)) {
            const rs = await sel(ms
                ? `SELECT OBJECT_NAME(I.OBJECT_ID) AS TAB, COL_NAME(C.OBJECT_ID, C.COLUMN_ID) AS COL FROM SYS.INDEXES I INNER JOIN SYS.INDEX_COLUMNS C ON (C.OBJECT_ID = I.OBJECT_ID AND C.INDEX_ID = I.INDEX_ID) WHERE I.IS_PRIMARY_KEY = 1 AND I.OBJECT_ID IN (${lote.map((x) => `OBJECT_ID('${x}')`).join(',')})`
                : `SELECT K.TABLE_NAME AS TAB, C.COLUMN_NAME AS COL FROM USER_CONSTRAINTS K INNER JOIN USER_CONS_COLUMNS C ON (C.CONSTRAINT_NAME = K.CONSTRAINT_NAME) WHERE K.CONSTRAINT_TYPE = 'P' AND K.TABLE_NAME IN (${lote.map((x) => `'${x}'`).join(',')})`);
            for (const r of rs) (pks[T(r.TAB)] ??= []).push(T(r.COL));
        }
        const v = await tipo(t);
        const c = classificar({ tabelas: [{ tabela: t, view: v !== 'tabela' }], ligacoes: [...ligacoes.values()], fks: [...fks.values()], pks }).get(t);
        return { grupo: c.grupo, donos: c.donos.map(({ tabela, campos }) => ({ tabela, campos })) };
    }

    /** {grupo, donos:[{tabela, campos:[[campo daqui, campo da dona]]}]} */
    const vinculos = async (tab) => {
        const t = nome(tab);
        return Object.hasOwn(PADRAO, t) ? doPadrao(t) : lembrar(`vin:${t}`, () => lerVinculos(t));
    };
    /** Donos que abrem uma tabela sem tela (todos são exigidos); [] = não herda. */
    const donosQueAbrem = async (tab) => { const c = await vinculos(tab); return ABREM.has(c.grupo) ? [...new Set(c.donos.map((d) => d.tabela))] : []; };

    /** Funções e pacotes criados no banco do cliente: podem ler tabelas por dentro. */
    const funcoes = () => lembrar('funcoes', async () => new Set((await sel(await sqlServer()
        ? "SELECT NAME AS N FROM SYS.OBJECTS WHERE TYPE IN ('FN','IF','TF','FS','FT')"
        : "SELECT OBJECT_NAME AS N FROM USER_OBJECTS WHERE OBJECT_TYPE IN ('FUNCTION','PACKAGE')")).map((r) => String(r.N).trim().toUpperCase())));

    /** Esquema da conexão: o único em que os nomes conferidos valem. */
    const esquemas = () => lembrar('esquema', async () => new Set((await sel(await sqlServer()
        ? 'SELECT SCHEMA_NAME() AS N' : "SELECT SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') AS N FROM DUAL")).map((r) => String(r.N).trim().toUpperCase())));

    return { esquemas, tipo, vinculos, donosQueAbrem, funcoes };
}
