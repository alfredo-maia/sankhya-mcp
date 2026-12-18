// Leitura completa e resumo de consultas do CRUD do Sankhya (loadRecords), sem o corte de 500 linhas.
//
// O loadRecords corta em 500 linhas (limitedResultSize). Dois caminhos do próprio Sankhya
// (CRUDServiceProviderBean.doLoadRecords, fonte 4.14), testados na Zapi em 08/12/2026:
//   - useDefaultRowsLimit="false": o teto sobe para o parâmetro core.max.result.size (2.000 na Zapi);
//     encadeando pela chave (this.PK > última) leu as 8.636 notas de novembro em 5 chamadas, com a
//     mesma soma do SQL;
//   - offsetPage="N" (+ orderByExpression): páginas fixas de 50 com hasMoreResult; serve para chave
//     composta (ex.: itens de nota, NUNOTA + SEQUENCIA).
// Cada chamada é um loadRecords comum: as mesmas travas do gateway (tabelas protegidas, permissões
// de tela do Sankhya, máscara LGPD) valem para o resumo.

const NOME = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;
/** CAMPO, Ligacao.CAMPO ou até 3 ligações (Parceiro.Cidade.NOMECID) e, para datas, :dia | :mes | :ano. */
const CAMPO = /^((?:[A-Za-z][A-Za-z0-9_]{0,79}\.){0,3})([A-Za-z][A-Za-z0-9_]{0,79})(?::(dia|mes|ano))?$/;
/** Ordenação do loadRecords: campos da entidade, com ASC/DESC. */
const ORDEM = /^\s*(?:this\.)?[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)?(?:\s+(?:ASC|DESC))?\s*(?:,\s*(?:this\.)?[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)?(?:\s+(?:ASC|DESC))?\s*)*$/i;

const esc = (v) => String(v ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const unesc = (v) => String(v)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

export function ordemValida(o) {
    return typeof o === 'string' && o.length <= 300 && ORDEM.test(o);
}

/** Lê um campo pedido: {raiz, ligacao, campo, periodo, coluna (nome na resposta)}; inválido → null. */
export function lerCampo(spec) {
    const m = CAMPO.exec(String(spec ?? '').trim());
    if (!m) return null;
    const [, prefixo, nome, periodo] = m;
    const ligacao = prefixo ? prefixo.slice(0, -1) : null;
    const campo = nome.toUpperCase();
    // o Sankhya devolve o campo da ligação como Caminho_Com_Underline_CAMPO (Parceiro_Cidade_NOMECID)
    return { ligacao, campo, periodo: periodo ?? null, coluna: ligacao ? `${ligacao.replace(/\./g, '_')}_${campo}` : campo, spec: String(spec).trim() };
}

/** Caminho de ligação sem prefixo: 1º segmento em CamelCase (maiúscula + alguma minúscula) seguido de .X. */
const LIGACAO_SEM_THIS = /^[A-Z][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*/;

/**
 * Acrescenta "this." nos caminhos de ligação escritos sem ele (Parceiro.TIPPESSOA → this.Parceiro.TIPPESSOA).
 * O loadRecords só entende this.Ligacao.CAMPO; sem o prefixo o Oracle recusa com
 * ORA-00904 "PARCEIRO"."TIPPESSOA" (caso real da Zapi, 17/12/2026). Não mexe em literais ('...'),
 * identificadores entre aspas duplas, subconsultas (SELECT ...), chamadas qualificadas (Pkg.Funcao(),
 * caminhos já precedidos de this. ou de outro ponto, nem em nomes todos maiúsculos (alias ou tabela).
 */
export function normalizarLigacoes(expr) {
    const s = String(expr ?? '');
    let out = ''; let i = 0;
    const ident = /[A-Za-z0-9_$#]/;
    while (i < s.length) {
        const c = s[i];
        if (c === "'" || c === '"') {
            // literal ('' escapado) ou identificador entre aspas: copia inteiro
            let j = i + 1;
            while (j < s.length) { if (s[j] === c) { if (s[j + 1] === c) { j += 2; continue; } break; } j++; }
            out += s.slice(i, j + 1); i = j + 1; continue;
        }
        if (c === '(' && /^\(\s*select\b/i.test(s.slice(i, i + 20))) {
            // subconsulta SQL: copia até o ")" que fecha, respeitando aspas
            let j = i; let nivel = 0;
            for (; j < s.length; j++) {
                const d = s[j];
                if (d === "'" || d === '"') { j++; while (j < s.length && !(s[j] === d && s[j + 1] !== d)) j += s[j] === d ? 2 : 1; continue; }
                if (d === '(') nivel++;
                else if (d === ')' && --nivel === 0) break;
            }
            out += s.slice(i, j + 1); i = j + 1; continue;
        }
        const antes = i > 0 ? s[i - 1] : '';
        if (/[A-Z]/.test(c) && !ident.test(antes) && antes !== '.') {
            const m = LIGACAO_SEM_THIS.exec(s.slice(i));
            if (m) {
                const primeiro = m[0].split('.')[0];
                const depois = s.slice(i + m[0].length);
                const ligacao = /[a-z]/.test(primeiro) && primeiro.toLowerCase() !== 'this' && !/^\s*\(/.test(depois);
                out += (ligacao ? 'this.' : '') + m[0]; i += m[0].length; continue;
            }
        }
        if (ident.test(c)) {
            // copia o identificador inteiro (o caminho só pode começar no início de um nome)
            let j = i; while (j < s.length && ident.test(s[j])) j++;
            out += s.slice(i, j); i = j; continue;
        }
        out += c; i++;
    }
    return out;
}

/**
 * ORA-00904 "LIGACAO"."CAMPO": o Sankhya mandou o caminho da ligação sem "this." ao Oracle.
 * Devolve a dica de como escrever (ou null se o erro não for esse).
 */
export function dicaLigacao(msg) {
    const m = /ORA-00904:\s*"([A-Za-z0-9_$#]+)"\."([A-Za-z0-9_$#]+)"/.exec(String(msg ?? ''));
    if (!m) return null;
    const [, lig, campo] = m;
    const exemplo = lig.charAt(0) + lig.slice(1).toLowerCase();
    return `${lig}.${campo} não é coluna da entidade: para campo de ligação use this.Ligacao.CAMPO, com o nome da ligação como no dicionário (ex.: this.${exemplo}.${campo}), nunca ${lig}.${campo} sem this.`;
}

/** Atributos do <entities> e situação da resposta do loadRecords/crud.find (XML). */
export function cabecalho(xml) {
    const head = /<entities\b([^>]*)>/.exec(String(xml ?? ''))?.[1] ?? '';
    const attr = (n) => new RegExp(`\\b${n}="([^"]*)"`).exec(head)?.[1];
    const num = (n) => (attr(n) === undefined ? null : Number(attr(n)));
    return {
        total: num('total'),
        hasMore: attr('hasMoreResult') === 'true',
        offsetPage: num('offsetPage'),
        limitedResultSize: num('limitedResultSize'),
    };
}

/** statusMessage do Sankhya: às vezes vem em base64 (com quebras de linha), em UTF-8 ou Latin-1. */
export function decodificarMensagem(msg) {
    // texto com espaço é mensagem pura (o base64 do Sankhya só quebra linha)
    if (/[ \t]/.test(String(msg ?? '').trim())) return String(msg).trim();
    const limpo = String(msg ?? '').replace(/\s+/g, '');
    if (!limpo || !/^[A-Za-z0-9+/]+=*$/.test(limpo) || limpo.length % 4 !== 0) return String(msg ?? '').trim();
    const buf = Buffer.from(limpo, 'base64');
    let d = buf.toString('utf8');
    if (d.includes('\uFFFD')) d = buf.toString('latin1');
    return /^[\x09\x0A\x0D\x20-\x7E\u00A0-\u00FF]+$/.test(d) ? d.trim() : String(msg).trim();
}

/** Resposta do loadRecords → {colunas, linhas: array de objetos}; erro do Sankhya → exceção. */
export function lerRegistros(xml) {
    const s = String(xml ?? '');
    const st = /<serviceResponse\b[^>]*\bstatus="(\d+)"/.exec(s)?.[1];
    if (st !== undefined && st !== '1') {
        let msg = /<statusMessage>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/statusMessage>/.exec(s)?.[1] ?? '';
        msg = decodificarMensagem(msg);
        const dica = dicaLigacao(msg);
        throw new Error(`O Sankhya recusou a consulta: ${msg.trim().slice(0, 300) || `status ${st}`}${dica ? ` — ${dica}` : ''}`);
    }
    const colunas = [...s.matchAll(/<field\s+name="([^"]+)"/g)].map((m) => m[1]);
    const linhas = [];
    for (const [, corpo] of s.matchAll(/<entity>([\s\S]*?)<\/entity>/g)) {
        const row = {};
        for (const m of corpo.matchAll(/<f(\d+)(?:\s*\/>|>([\s\S]*?)<\/f\1>)/g)) {
            const col = colunas[Number(m[1])];
            if (col) row[col] = m[2] === undefined ? null : unesc(m[2]);
        }
        linhas.push(row);
    }
    return { colunas, linhas };
}

/**
 * Monta o <dataSet> do loadRecords.
 * @param {{rootEntity:string, raiz:string[], ligacoes?:Record<string,string[]>, criteria:string,
 *          parameters?:Array<{type?:string,value:any}>, offsetPage?:number, orderBy?:string, semLimitePadrao?:boolean}} p
 */
export function montarLoadRecords(p) {
    const attrs = [`rootEntity="${esc(p.rootEntity)}"`, 'includePresentationFields="N"'];
    if (Number.isInteger(p.offsetPage)) attrs.push(`offsetPage="${p.offsetPage}"`);
    if (p.semLimitePadrao) attrs.push('useDefaultRowsLimit="false"');
    if (p.orderBy) attrs.push(`orderByExpression="${esc(p.orderBy)}"`);
    const ent = [`<entity path=""><fieldset list="${esc(p.raiz.join(','))}"/></entity>`];
    for (const [lig, campos] of Object.entries(p.ligacoes ?? {})) ent.push(`<entity path="${esc(lig)}"><fieldset list="${esc(campos.join(','))}"/></entity>`);
    const params = (p.parameters ?? []).map((x) => `<parameter type="${esc(x.type || 'S')}">${esc(x.value)}</parameter>`).join('');
    return `<serviceRequest serviceName="CRUDServiceProvider.loadRecords"><requestBody><dataSet ${attrs.join(' ')}>${ent.join('')}<criteria>${params}<expression>${esc(p.criteria)}</expression></criteria></dataSet><clientEventList/></requestBody></serviceRequest>`;
}

/** Valor de agrupamento: datas dd/mm/aaaa recortadas por período; vazio vira "(vazio)". */
function chaveDe(v, periodo) {
    if (v === null || v === undefined || v === '') return '(vazio)';
    const s = String(v).trim();
    if (!periodo) return s;
    const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s) ?? (/^(\d{4})-(\d{2})-(\d{2})/.exec(s) && [null, s.slice(8, 10), s.slice(5, 7), s.slice(0, 4)]);
    if (!m) return s;
    const [, d, mes, a] = m;
    return periodo === 'ano' ? a : periodo === 'mes' ? `${mes}/${a}` : `${d}/${mes}/${a}`;
}

const numero = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(String(v).trim());
    return Number.isFinite(n) ? n : null;
};
const arred = (n) => Math.round(n * 100) / 100;

/** Acumulador de grupos: contagem e somas por chave. */
export function criarResumo(agrupar, somar) {
    const grupos = new Map();
    const tot = { contagem: 0, soma: Object.fromEntries(somar.map((c) => [c.spec, 0])) };
    return {
        add(linhas) {
            for (const r of linhas) {
                const chave = agrupar.map((c) => chaveDe(r[c.coluna], c.periodo));
                const k = JSON.stringify(chave);
                let g = grupos.get(k);
                if (!g) { g = { chave, contagem: 0, soma: Object.fromEntries(somar.map((c) => [c.spec, 0])) }; grupos.set(k, g); }
                g.contagem++; tot.contagem++;
                for (const c of somar) {
                    const n = numero(r[c.coluna]);
                    if (n !== null) { g.soma[c.spec] += n; tot.soma[c.spec] += n; }
                }
            }
        },
        /** Grupos ordenados (maior primeiro) pela soma pedida ou pela contagem. */
        resultado(ordem, limite) {
            const val = (g) => (ordem === 'contagem' ? g.contagem : g.soma[ordem] ?? g.contagem);
            const lista = [...grupos.values()].sort((a, b) => val(b) - val(a) || String(a.chave).localeCompare(String(b.chave)));
            const fmt = (g) => ({
                ...(agrupar.length ? { grupo: Object.fromEntries(agrupar.map((c, i) => [c.spec, g.chave[i]])) } : {}),
                contagem: g.contagem,
                ...(somar.length ? { soma: Object.fromEntries(Object.entries(g.soma).map(([k, v]) => [k, arred(v)])) } : {}),
            });
            return {
                totais: { contagem: tot.contagem, ...(somar.length ? { soma: Object.fromEntries(Object.entries(tot.soma).map(([k, v]) => [k, arred(v)])) } : {}) },
                gruposTotal: grupos.size,
                grupos: agrupar.length ? lista.slice(0, limite).map(fmt) : [],
            };
        },
    };
}

/**
 * Percorre TODOS os registros do filtro, em blocos, entregando cada bloco a `consumir`;
 * para no teto `maxRegistros` (verificado a cada bloco) ou no prazo.
 * @param {{rootEntity:string, criteriaExpression:string, parameters?:Array, campos:Array<ReturnType<typeof lerCampo>>|'*',
 *          maxRegistros:number, prazoMs:number}} a
 * @param {{loadRecords:(xml:string)=>Promise<string>, chave:(entidade:string)=>Promise<{campos:string[], numerica:boolean}>,
 *          pausa?:()=>Promise<void>, agora?:()=>number}} io  (numerica = a 1ª coluna da chave é numérica)
 * @returns {Promise<{completo:boolean, parcial:string|null, lidas:number, chamadas:number, leitura:string, colunas:string[]}>}
 */
export async function percorrer(a, io, consumir) {
    const agora = io.agora ?? (() => Date.now());
    const pausa = io.pausa ?? (() => new Promise((r) => setTimeout(r, 150)));
    const inicio = agora();
    const { campos: pk, numerica } = await io.chave(a.rootEntity);
    if (!pk.length) throw new Error(`Não foi possível descobrir a chave primária de ${a.rootEntity}; sem ela a leitura em blocos não é confiável.`);
    const todosCampos = a.campos === '*';
    const raiz = new Set(todosCampos ? ['*'] : pk);
    const ligacoes = {};
    for (const c of todosCampos ? [] : a.campos) {
        if (c.ligacao) (ligacoes[c.ligacao] ??= new Set()).add(c.campo);
        else raiz.add(c.campo);
    }
    const lig = Object.fromEntries(Object.entries(ligacoes).map(([k, v]) => [k, [...v]]));
    const params = a.parameters ?? [];
    const crit = `(${a.criteriaExpression})`;
    let lidas = 0; let chamadas = 0; let parcial = null; let modo; let colunas = [];

    const ler = async (xml) => {
        if (chamadas > 0) await pausa();
        chamadas++;
        const out = await io.loadRecords(xml);
        const r = lerRegistros(out);
        if (r.colunas.length) colunas = r.colunas;
        return { head: cabecalho(out), ...r };
    };
    const entregar = (linhas) => { lidas += linhas.length; consumir(linhas); };
    const parar = () => {
        if (lidas >= a.maxRegistros) return `limite de ${a.maxRegistros} registros`;
        if (agora() - inicio > a.prazoMs) return `limite de ${Math.round(a.prazoMs / 1000)} s`;
        return null;
    };

    if (numerica) {
        // blocos grandes encadeados pela 1ª coluna da chave (numérica); o teto é o do próprio cliente.
        // Chave simples: this.PK > última. Chave composta (ex.: NUNOTA + SEQUENCIA): o bloco cortado
        // pode ter partido o último NUNOTA ao meio, então descarta esse NUNOTA e o próximo bloco
        // começa nele (this.NUNOTA >= último): nada se repete e nada fica de fora.
        modo = 'chave';
        const composta = pk.length > 1;
        const k = pk[0];
        let ultima = null;
        for (;;) {
            const criteria = ultima === null ? crit : `${crit} AND this.${k} ${composta ? '>=' : '>'} ?`;
            const parameters = ultima === null ? params : [...params, { type: Number.isInteger(ultima) ? 'I' : 'F', value: ultima }];
            const r = await ler(montarLoadRecords({ rootEntity: a.rootEntity, raiz: [...raiz], ligacoes: lig, criteria, parameters, semLimitePadrao: true, orderBy: pk.map((c) => `this.${c}`).join(', ') }));
            const cortado = !!r.head.limitedResultSize && r.linhas.length > 0;
            const maior = Math.max(...r.linhas.map((x) => numero(x[k])).filter((n) => n !== null));
            const aceitas = cortado && composta ? r.linhas.filter((x) => numero(x[k]) < maior) : r.linhas;
            entregar(aceitas);
            if (!cortado) break;
            if (!Number.isFinite(maior) || (ultima !== null && maior <= ultima) || (composta && aceitas.length === 0)) {
                parcial = composta && aceitas.length === 0
                    ? `${k} ${maior} tem mais registros do que cabem num bloco`
                    : 'a chave não avançou entre os blocos';
                break;
            }
            ultima = maior;
            if ((parcial = parar())) break;
        }
    } else {
        // chave composta (ou não numérica): páginas de 50 do próprio Sankhya, na ordem da chave
        modo = 'paginas';
        for (let pagina = 0; ; pagina++) {
            const r = await ler(montarLoadRecords({ rootEntity: a.rootEntity, raiz: [...raiz], ligacoes: lig, criteria: crit, parameters: params, offsetPage: pagina, orderBy: pk.map((c) => `this.${c}`).join(', ') }));
            entregar(r.linhas);
            if (!r.head.hasMore) break;
            if ((parcial = parar())) break;
        }
    }
    return {
        completo: parcial === null, parcial, lidas, chamadas, colunas,
        leitura: modo === 'chave' ? `blocos pela chave ${pk.join(', ')}` : `páginas de 50 na ordem ${pk.join(', ')}`,
    };
}

/** Lê TODOS os registros do filtro, em blocos, e devolve o resumo (grupos e totais). */
export async function resumir(a, io) {
    const resumo = criarResumo(a.agrupar, a.somar);
    const r = await percorrer({ ...a, campos: [...a.agrupar, ...a.somar] }, io, (linhas) => resumo.add(linhas));
    return {
        entidade: a.rootEntity,
        filtro: a.criteriaExpression,
        completo: r.completo,
        ...(r.parcial ? { parcial: `Resultado PARCIAL: parou no ${r.parcial} por resumo. Diga isso ao usuário e sugira um filtro menor (período ou empresa).` } : {}),
        registrosLidos: r.lidas,
        chamadas: r.chamadas,
        leitura: r.leitura,
        ordem: a.ordem,
        ...resumo.resultado(a.ordem, a.limite),
    };
}

/**
 * Lista TODAS as linhas do filtro (até maxLinhas), para o mge_crud_load_records com todas=true.
 * @returns {Promise<{entidade, colunas, linhas, quantidade, completo, chamadas, leitura, aviso?}>}
 */
export async function listarTudo(a, io) {
    const linhas = [];
    // lê até passar do limite (maxLinhas + 1) para saber se há mais
    const r = await percorrer({ ...a, maxRegistros: a.maxLinhas + 1 }, io, (bloco) => {
        for (const l of bloco) { if (linhas.length > a.maxLinhas) break; linhas.push(l); }
    });
    const cortado = linhas.length > a.maxLinhas;
    const completo = r.completo && !cortado;
    return {
        entidade: a.rootEntity,
        colunas: r.colunas,
        linhas: linhas.slice(0, a.maxLinhas),
        quantidade: Math.min(linhas.length, a.maxLinhas),
        completo,
        chamadas: r.chamadas,
        leitura: r.leitura,
        ...(completo ? {} : { aviso: `Resultado PARCIAL: ${cortado ? `há mais de ${a.maxLinhas} linhas` : `parou no ${r.parcial}`}. Para totais e rankings use mge_crud_resumir; para ver mais, filtre melhor ou aumente maxLinhas (máx. 5000).` }),
    };
}

/** Valida e normaliza os argumentos da ferramenta; erro → texto. */
export function validarResumo(args) {
    const e = (t) => ({ erro: t });
    if (!NOME.test(String(args?.rootEntity ?? ''))) return e('rootEntity inválida: informe o nome da entidade do Sankhya (ex.: CabecalhoNota).');
    const lista = (v) => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : String(v).split(','));
    const agrupar = []; const somar = [];
    for (const s of lista(args.agruparPor)) { const c = lerCampo(s); if (!c) return e(`agruparPor inválido: ${s}. Use CAMPO, Ligacao.CAMPO ou CAMPO:mes (dia, mes, ano).`); agrupar.push(c); }
    for (const s of lista(args.somar)) { const c = lerCampo(s); if (!c || c.periodo) return e(`somar inválido: ${s}. Use CAMPO ou Ligacao.CAMPO numérico.`); somar.push(c); }
    if (agrupar.length > 4) return e('agruparPor aceita até 4 campos.');
    if (somar.length > 6) return e('somar aceita até 6 campos.');
    const ordem = args.ordenarPor ? String(args.ordenarPor).trim() : (somar[0]?.spec ?? 'contagem');
    if (ordem !== 'contagem' && !somar.some((c) => c.spec === ordem)) return e('ordenarPor deve ser "contagem" ou um dos campos de somar.');
    const limite = Math.min(Math.max(Number.isInteger(args.limite) ? args.limite : 30, 1), 300);
    const maxRegistros = Math.min(Math.max(Number.isInteger(args.maxRegistros) ? args.maxRegistros : 100000, 1), 300000);
    const criteriaExpression = normalizarLigacoes(String(args.criteriaExpression ?? '').trim()) || '1 = 1';
    if (criteriaExpression.length > 4000) return e('criteriaExpression longa demais.');
    const parameters = Array.isArray(args.parameters) ? args.parameters : [];
    if (parameters.length > 50) return e('parameters: no máximo 50.');
    return { rootEntity: args.rootEntity, agrupar, somar, ordem, limite, maxRegistros, criteriaExpression, parameters, prazoMs: 120000 };
}
