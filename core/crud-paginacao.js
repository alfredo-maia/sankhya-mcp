// Leitura completa e resumo pelo CRUDServiceProvider.loadRecords, sem o corte de 500 linhas.
//
// O Sankhya corta o loadRecords em 500 linhas (atributo limitedResultSize). Dois caminhos do próprio
// serviço (fonte 4.14, CRUDServiceProviderBean.doLoadRecords), medidos na Zapi em 08/12/2026:
//  - offsetPage="N": páginas fixas de 50 linhas, com hasMoreResult (novembro = ~173 chamadas);
//  - useDefaultRowsLimit="false": o teto passa a ser o parâmetro core.max.result.size (2.000 na
//    Zapi). Encadeando blocos pela chave ("this.NUNOTA > último"), novembro inteiro (8.636 notas)
//    veio em 5 chamadas, com contagem e soma iguais às do SQL.
// Aqui: chave primária numérica de uma coluna → blocos pela chave; senão → páginas de 50.
// Tudo passa pelo loadRecords (a mesma checagem de telas do gateway vale para a entidade e ligações).

const NOME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const CAMPO = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;

export const LIMITES = Object.freeze({
    chamadas: 200,        // por pedido; com blocos de 2.000 = 400 mil linhas
    linhas: 200000,       // lidas no servidor por pedido de resumo
    linhasDevolvidas: 5000, // máximo devolvido à IA numa leitura completa
});

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');

/** "A,B,Parceiro.NOMEPARC" ou ["A", ...] → lista validada (campo ou caminho de ligação). */
export function camposDe(v) {
    const lista = (Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean);
    for (const c of lista) if (!CAMPO.test(c)) throw new Error(`campo inválido: ${c}`);
    return [...new Set(lista)];
}

/** Nome devolvido pelo Sankhya para um caminho: Parceiro.Cidade.NOMECID → Parceiro_Cidade_NOMECID. */
export const nomeNoResultado = (c) => c.replace(/\./g, '_');

/** Monta o <dataSet> do loadRecords, com as ligações em <entity path="...">. */
export function montarDataSet({ rootEntity, campos, criteriaExpression, parameters = [], offsetPage = null, orderBy = null, semLimitePadrao = false }) {
    if (!NOME.test(String(rootEntity ?? ''))) throw new Error(`entidade inválida: ${rootEntity}`);
    const porCaminho = new Map([['', []]]);
    for (const c of campos) {
        const i = c.lastIndexOf('.');
        const p = i < 0 ? '' : c.slice(0, i);
        if (!porCaminho.has(p)) porCaminho.set(p, []);
        porCaminho.get(p).push(i < 0 ? c : c.slice(i + 1));
    }
    const entidades = [...porCaminho].filter(([p, l]) => p === '' || l.length)
        .map(([p, l]) => `<entity path="${esc(p)}"><fieldset list="${esc(l.length ? l.join(',') : '*')}"/></entity>`).join('');
    const params = parameters.map((p) => `<parameter type="${esc(p.type || 'S')}">${esc(p.value)}</parameter>`).join('');
    const attrs = [
        `rootEntity="${esc(rootEntity)}"`, 'includePresentationFields="N"',
        offsetPage !== null ? `offsetPage="${Number(offsetPage)}"` : '',
        orderBy ? `orderByExpression="${esc(orderBy)}"` : '',
        semLimitePadrao ? 'useDefaultRowsLimit="false"' : '',
    ].filter(Boolean).join(' ');
    return `<serviceRequest serviceName="CRUDServiceProvider.loadRecords"><requestBody><dataSet ${attrs}>${entidades}<criteria>${params}<expression>${esc(criteriaExpression || '1 = 1')}</expression></criteria></dataSet><clientEventList/></requestBody></serviceRequest>`;
}

/**
 * Lê a resposta XML do loadRecords: {campos, linhas, total, limitado, temMais}.
 * Erro do Sankhya (status != 1) → exceção com a mensagem dele.
 */
export function lerResposta(xml) {
    const s = String(xml ?? '');
    const st = /<serviceResponse[^>]*\sstatus="(\d+)"/.exec(s)?.[1];
    if (st !== '1') {
        const msg = /<statusMessage>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/statusMessage>/.exec(s)?.[1] ?? 'resposta sem status 1';
        let texto = msg.trim();
        if (/^[A-Za-z0-9+/=\s]+$/.test(texto) && texto.length > 8) { try { texto = Buffer.from(texto, 'base64').toString('utf8'); } catch { /* mantém */ } }
        throw new Error(`Sankhya: ${texto}`);
    }
    const head = /<entities([^>]*)>/.exec(s)?.[1] ?? '';
    const attr = (n) => new RegExp(`\\s${n}="([^"]*)"`).exec(head)?.[1];
    const campos = [...s.matchAll(/<field name="([^"]+)"/g)].map((m) => m[1]);
    const linhas = [];
    for (const m of s.matchAll(/<entity>([\s\S]*?)<\/entity>/g)) {
        const row = new Array(campos.length).fill(null);
        for (const f of m[1].matchAll(/<f(\d+)(?:\s*\/>|>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([\s\S]*?))<\/f\1>)/g)) {
            const i = Number(f[1]);
            const v = f[2] ?? (f[3] !== undefined ? unesc(f[3]) : null);
            if (i < row.length) row[i] = v === '' ? null : v;
        }
        linhas.push(row);
    }
    return {
        campos, linhas,
        total: attr('total') !== undefined ? Number(attr('total')) : linhas.length,
        limitado: attr('limitedResultSize') !== undefined ? Number(attr('limitedResultSize')) : null,
        temMais: attr('hasMoreResult') === 'true',
    };
}

/** Aviso para a IA quando o Sankhya cortou o resultado (crud.find / loadRecords sem paginação). */
export function avisoDeCorte(xml) {
    const lim = /<entities[^>]*\slimitedResultSize="(\d+)"/.exec(String(xml ?? ''))?.[1];
    if (!lim) return null;
    return `ATENÇÃO: o Sankhya cortou este resultado em ${lim} linhas; há mais registros. Não some nem faça ranking com estas linhas. `
        + 'Para totais, contagens ou rankings use mge_crud_resumir (percorre tudo no servidor). '
        + 'Para listar tudo use mge_crud_load_records com todas=true, ou pagina=0,1,2... com ordenarPor.';
}

/**
 * Chave primária de uma coluna numérica da tabela da entidade (pelo catálogo do banco), ou null.
 * @param {(sql:string)=>Promise<{rows:any[][]}>} consulta
 */
export async function chaveNumerica(entidade, { consulta, dbType }) {
    if (!NOME.test(String(entidade ?? ''))) return null;
    try {
        const t = (await consulta(`SELECT NOMETAB FROM TDDINS WHERE NOMEINSTANCIA = '${entidade}'`)).rows?.[0]?.[0];
        if (!t || !/^[A-Z][A-Z0-9_$#]{0,29}$/.test(String(t))) return null;
        const sql = dbType === 'sqlserver'
            ? `SELECT K.COLUMN_NAME, C.DATA_TYPE FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS T INNER JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE K ON (K.CONSTRAINT_NAME = T.CONSTRAINT_NAME AND K.TABLE_NAME = T.TABLE_NAME) INNER JOIN INFORMATION_SCHEMA.COLUMNS C ON (C.TABLE_NAME = K.TABLE_NAME AND C.COLUMN_NAME = K.COLUMN_NAME) WHERE T.TABLE_NAME = '${t}' AND T.CONSTRAINT_TYPE = 'PRIMARY KEY'`
            : `SELECT C.COLUMN_NAME, T.DATA_TYPE FROM USER_CONSTRAINTS K INNER JOIN USER_CONS_COLUMNS C ON (C.CONSTRAINT_NAME = K.CONSTRAINT_NAME) INNER JOIN USER_TAB_COLUMNS T ON (T.TABLE_NAME = C.TABLE_NAME AND T.COLUMN_NAME = C.COLUMN_NAME) WHERE K.TABLE_NAME = '${t}' AND K.CONSTRAINT_TYPE = 'P'`;
        const rows = (await consulta(sql)).rows ?? [];
        if (rows.length !== 1) return null;
        const [col, tipo] = rows[0];
        return /^(NUMBER|INT|INTEGER|BIGINT|SMALLINT|NUMERIC|DECIMAL)$/i.test(String(tipo)) && NOME.test(String(col)) ? String(col) : null;
    } catch {
        return null;
    }
}

/**
 * Lê todas as linhas que o filtro pede.
 * @param {{rootEntity, campos:string[], criteriaExpression?, parameters?, ordenarPor?, chave?:string|null,
 *          maxLinhas?:number, maxChamadas?:number}} p
 * @param {(xml:string)=>Promise<string>} chamar  envia o XML ao Sankhya e devolve a resposta XML
 * @returns {{campos, linhas, chamadas, completo, modo, motivo?}}
 */
export async function lerTudo(p, chamar) {
    const maxLinhas = Math.min(p.maxLinhas ?? LIMITES.linhas, LIMITES.linhas);
    const maxChamadas = Math.min(p.maxChamadas ?? LIMITES.chamadas, LIMITES.chamadas);
    const crit = p.criteriaExpression?.trim() ? `(${p.criteriaExpression})` : '1 = 1';
    let linhas = []; let campos = null; let chamadas = 0;
    const fim = (completo, modo, motivo) => ({ campos: campos ?? [], linhas, chamadas, completo, modo, ...(motivo ? { motivo } : {}) });

    if (p.chave) {
        const campoChave = p.chave;
        const pedidos = p.campos.includes(campoChave) ? p.campos : [campoChave, ...p.campos];
        let ultimo = null;
        for (;;) {
            if (chamadas >= maxChamadas) return fim(false, 'chave', `parou no limite de ${maxChamadas} chamadas`);
            const expr = ultimo === null ? crit : `${crit} AND this.${campoChave} > ?`;
            const params = ultimo === null ? (p.parameters ?? []) : [...(p.parameters ?? []), { type: 'I', value: ultimo }];
            const r = lerResposta(await chamar(montarDataSet({ rootEntity: p.rootEntity, campos: pedidos, criteriaExpression: expr, parameters: params, orderBy: `this.${campoChave}`, semLimitePadrao: true })));
            chamadas++;
            campos ??= r.campos;
            const ik = r.campos.indexOf(campoChave);
            if (ik < 0) throw new Error(`o Sankhya não devolveu a chave ${campoChave}`);
            linhas = linhas.concat(r.linhas);
            if (r.limitado === null || r.linhas.length === 0) return fim(true, 'chave');
            const novo = r.linhas[r.linhas.length - 1][ik];
            if (novo === null || (ultimo !== null && Number(novo) <= Number(ultimo))) throw new Error('a chave não avançou entre os blocos');
            ultimo = novo;
            if (linhas.length >= maxLinhas) return fim(false, 'chave', `parou no limite de ${maxLinhas} linhas`);
        }
    }
    const ordem = p.ordenarPor ? `this.${p.ordenarPor}` : null;
    for (let pag = 0; ; pag++) {
        if (chamadas >= maxChamadas) return fim(false, 'paginas', `parou no limite de ${maxChamadas} chamadas (páginas de 50)`);
        const r = lerResposta(await chamar(montarDataSet({ rootEntity: p.rootEntity, campos: p.campos, criteriaExpression: crit, parameters: p.parameters ?? [], offsetPage: pag, orderBy: ordem })));
        chamadas++;
        campos ??= r.campos;
        linhas = linhas.concat(r.linhas);
        if (!r.temMais) return fim(true, 'paginas');
        if (linhas.length >= maxLinhas) return fim(false, 'paginas', `parou no limite de ${maxLinhas} linhas`);
    }
}

const num = (v) => {
    if (v === null || v === undefined || v === '') return 0;
    const n = Number(String(v).replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
};
const arred = (n) => Math.round(n * 100) / 100;

/**
 * Agrupa e soma no servidor.
 * @param {{campos:string[], linhas:any[][]}} dados
 * @param {{agruparPor:string[], somar:string[], ordenarPor?:string, limite?:number}} o
 */
export function resumir(dados, { agruparPor = [], somar = [], ordenarPor, limite = 50 }) {
    const idx = (c) => {
        const i = dados.campos.indexOf(nomeNoResultado(c));
        if (i < 0) throw new Error(`o Sankhya não devolveu o campo ${c}`);
        return i;
    };
    const ig = agruparPor.map(idx);
    const is = somar.map(idx);
    const grupos = new Map();
    const total = { contagem: 0, somas: Object.fromEntries(somar.map((c) => [c, 0])) };
    for (const row of dados.linhas) {
        const chave = JSON.stringify(ig.map((i) => row[i]));
        let g = grupos.get(chave);
        if (!g) { g = { grupo: Object.fromEntries(agruparPor.map((c, k) => [c, row[ig[k]]])), contagem: 0, somas: Object.fromEntries(somar.map((c) => [c, 0])) }; grupos.set(chave, g); }
        g.contagem++; total.contagem++;
        somar.forEach((c, k) => { const v = num(row[is[k]]); g.somas[c] += v; total.somas[c] += v; });
    }
    let lista = [...grupos.values()];
    const [campoOrdem, dir] = String(ordenarPor || (somar[0] ? `${somar[0]} desc` : 'contagem desc')).trim().split(/\s+/);
    const val = (g) => (campoOrdem === 'contagem' ? g.contagem : campoOrdem in g.somas ? g.somas[campoOrdem] : String(g.grupo[campoOrdem] ?? ''));
    lista.sort((a, b) => {
        const x = val(a); const y = val(b);
        const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR', { numeric: true });
        return /^asc$/i.test(dir ?? '') ? c : -c;
    });
    const n = Math.max(1, Math.min(Number(limite) || 50, 500));
    for (const g of lista) for (const c of somar) g.somas[c] = arred(g.somas[c]);
    for (const c of somar) total.somas[c] = arred(total.somas[c]);
    return { total, quantidadeDeGrupos: lista.length, grupos: lista.slice(0, n), gruposOmitidos: Math.max(0, lista.length - n) };
}
