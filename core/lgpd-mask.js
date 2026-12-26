// Mascaramento de dados pessoais (LGPD) no resultado das ferramentas: sempre no canal WhatsApp e, por
// opção da empresa, nos demais agentes (core/protecao-dados.js).
//
// Duas camadas:
//   1. por NOME de campo (CPF/CNPJ, inscrição, RG, e-mail, telefone, endereço, CEP,
//      nascimento, filiação, PIS/CTPS/CNH, salário), em XML do Sankhya (<CGC_CPF>...,
//      <Parceiro_CGC_CPF>..., metadata + <f0>...), em atributos e em JSON (chaves,
//      fieldsMetadata + rows);
//   2. por PADRÃO no texto que sobrar: e-mail, CPF/CNPJ formatados, telefone formatado e
//      números de 11/14 dígitos que sejam CPF/CNPJ válidos (dígito verificador).
// O valor vira MASK; campo vazio continua vazio.

export const MASK = '[protegido]';
export const BLOQUEADO = '[bloqueado]';

const PERSONAL = /(?:^|_)(?:CGC_CPF|CPF\w*|CNPJ\w*|IDENTINSCESTAD|INSCEST\w*|RG|EMAIL\w*|TELEFONE\w*|TEL\d*|FONE\w*|CELULAR\w*|FAX\w*|CEP|ENDERECO\w*|NOMEEND|NUMEND|COMPLEMENTO|DTNASC|NOMEMAE|NOMEPAI|PIS\w*|CTPS\w*|CNH\w*|SALARIO\w*|CHAVEPIX)$/i;

/** Vale o nome final: Parceiro.TELEFONE e DTNASC:ano (resumo do crud) são TELEFONE e DTNASC. */
export function isPersonalField(name) {
    return PERSONAL.test(String(name ?? '').trim().replace(/:(?:dia|mes|ano)$/i, '').split('.').pop());
}

const digits = (s) => s.replace(/\D/g, '');

function validCpf(d) {
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    const dv = (n) => {
        let s = 0;
        for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i);
        const r = (s * 10) % 11;
        return r === 10 ? 0 : r;
    };
    return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

function validCnpj(d) {
    if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
    const dv = (n) => {
        const w = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
        const s = w.reduce((acc, x, i) => acc + x * Number(d[i]), 0);
        const r = s % 11;
        return r < 2 ? 0 : 11 - r;
    };
    return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}

// o olhar para trás evita recomeçar em cada letra de um trecho longo (custo quadrático)
const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const CPF_FMT = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g;
const CNPJ_FMT = /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g;
const PHONE_FMT = /(?:\+?55\s?)?\(?\b\d{2}\)?\s?9?\d{4}-\d{4}\b/g;
const RAW_DOC = /(?<![\d.,/-])\d{11}(?:\d{3})?(?![\d.,/-])/g;

/** Padrões pessoais num texto livre. */
export function maskPatterns(text) {
    return String(text)
        .replace(EMAIL, MASK)
        .replace(CNPJ_FMT, MASK)
        .replace(CPF_FMT, MASK)
        .replace(PHONE_FMT, MASK)
        .replace(RAW_DOC, (m) => (validCpf(m) || validCnpj(m) ? MASK : m));
}

// Regra: `campo(nome)` diz o texto que entra no lugar do valor (ou null); `padroes` liga a 2ª camada.
const PESSOAL = { campo: (n) => (isPersonalField(n) ? MASK : null), padroes: true };

/** Regra para as opções da empresa. Campo sensível tem prioridade sobre o pessoal. */
export function regraDe({ mascarar, bloquear }) {
    return { campo: (n) => (bloquear && isSensitiveField(n) ? BLOQUEADO : mascarar && isPersonalField(n) ? MASK : null), padroes: !!mascarar };
}

const trocar = (v, marca) => (v === null || v === undefined || v === '' ? v : marca);

function trocarTudo(v, marca) {
    if (Array.isArray(v)) return v.map((x) => trocarTudo(x, marca));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trocarTudo(x, marca)]));
    return trocar(v, marca);
}

// `nomes`: campos do JSON posicional do Sankhya (metadata.fields.field → f0, f1...)
function maskJson(v, regra, nomes = null) {
    if (typeof v === 'string') return maskTexto(v, regra);
    if (Array.isArray(v)) return v.map((x) => maskJson(x, regra, nomes));
    if (!v || typeof v !== 'object') return v;
    // DbExplorer: fieldsMetadata + rows (posicional)
    const colunas = Array.isArray(v.fieldsMetadata) ? v.fieldsMetadata.map((f) => regra.campo(f?.name)) : null;
    const meta = v.metadata?.fields?.field;
    const pos = meta ? [meta].flat().map((f) => f?.name) : nomes;
    const out = {};
    for (const [k, x] of Object.entries(v)) {
        const f = pos && /^f(\d+)$/.exec(k);
        const marca = regra.campo(f ? pos[Number(f[1])] : k);
        if (marca) out[k] = trocarTudo(x, marca);
        else if (k === 'rows' && colunas && Array.isArray(x)) {
            out[k] = x.map((row) => (Array.isArray(row) ? row.map((c, i) => (colunas[i] ? trocarTudo(c, colunas[i]) : maskJson(c, regra))) : maskJson(row, regra)));
        } else out[k] = maskJson(x, regra, pos);
    }
    return out;
}

const CDATA_EMPTY = /^\s*(?:<!\[CDATA\[\s*\]\]>)?\s*$/;

function maskXml(xml, regra) {
    let s = xml;
    // metadata posicional: <field name="X"/> na ordem → <f0>, <f1>...
    const names = [...s.matchAll(/<field\b[^<>]*?\bname\s*=\s*"([^"]*)"/gi)].map((m) => m[1]);
    names.forEach((n, i) => {
        const marca = regra.campo(n);
        if (!marca) return;
        s = s.replace(new RegExp(`<f${i}(\\s[^<>]*)?>((?:(?!<f${i}[\\s>])[\\s\\S])*?)</f${i}>`, 'g'), (m, attrs = '', body) =>
            CDATA_EMPTY.test(body) ? m : `<f${i}${attrs}>${marca}</f${i}>`);
    });
    // elemento com o nome do campo (inclusive de ligação: Parceiro_CGC_CPF)
    s = s.replace(/<([A-Za-z_][\w$]*)(\s[^<>]*)?>((?:(?!<[A-Za-z_/])[\s\S])*?|<!\[CDATA\[(?:(?!<!\[CDATA\[)[\s\S])*?\]\]>)<\/\1>/g, (m, tag, attrs = '', body) => {
        const marca = regra.campo(tag);
        return marca && !CDATA_EMPTY.test(body) ? `<${tag}${attrs}>${marca}</${tag}>` : m;
    });
    // atributo com o nome do campo
    s = s.replace(/(?<![\w$])([A-Za-z_][\w$]*)\s*=\s*"([^"]*)"/g, (m, attr, val) => {
        const marca = regra.campo(attr);
        return marca && val !== '' ? `${attr}="${marca}"` : m;
    });
    return regra.padroes ? maskPatterns(s) : s;
}

/** Texto dentro de JSON: pode ser XML ou outro JSON (serviço genérico). */
function maskTexto(t, regra) {
    if (/^\s*[{[]/.test(t)) { try { return JSON.stringify(maskJson(JSON.parse(t), regra)); } catch { /* texto comum */ } }
    return maskXml(t, regra);
}

/** Mascara um texto de resultado (JSON, XML do Sankhya ou texto livre). */
export function maskText(text, regra = PESSOAL) {
    const t = String(text ?? '');
    if (/^\s*[{["]/.test(t)) {
        try {
            return JSON.stringify(maskJson(JSON.parse(t), regra), null, 2);
        } catch { /* não é JSON: segue como texto */ }
    }
    return maskXml(t, regra);
}

/** Mascara o resultado MCP ({content:[{type:'text',text}]}); outros tipos de conteúdo saem. */
export function maskResult(result, regra = PESSOAL) {
    if (!result || !Array.isArray(result.content)) return result;
    const { structuredContent, ...rest } = result; // cópia estruturada sairia sem máscara
    return {
        ...rest,
        content: result.content
            .filter((c) => c?.type === 'text')
            .map((c) => ({ ...c, text: maskText(c.text, regra) })),
    };
}

// ── Medição (features.security.dadosPessoais = 'observar') ──
// Conta o que chega à IA, por categoria. Só números saem daqui: nunca nome de campo nem valor.

const COMUNS = [
    ['CPF_CNPJ', /(?:^|_)(?:CGC_CPF|CPF\w*|CNPJ\w*)$/i],
    ['NOME', /(?:^|_)(?:NOMEPARC|RAZAOSOCIAL|NOMECONTATO|NOMEFUNC|NOMEUSU|NOMEUSUCPLT)$/i],
    ['EMAIL', /(?:^|_)EMAIL\w*$/i],
    ['TELEFONE', /(?:^|_)(?:TELEFONE\w*|TEL\d*|FONE\w*|CELULAR\w*|FAX\w*)$/i],
    ['ENDERECO', /(?:^|_)(?:CEP|ENDERECO\w*|NOMEEND|NUMEND|COMPLEMENTO)$/i],
    ['SALARIO', /(?:^|_)SALARIO\w*$/i],
];
// Art. 5º, II, da LGPD. Radicais genéricos: o dicionário de cada cliente precisa ser conferido.
const SENSIVEIS = [
    ['SAUDE', /(?:^|_)(?:CID10|CODCID10|PCD)$|ATESTAD|DOENCA|DEFICIEN|GESTANTE|TIPOSANG|AFASTAMENTO/i],
    ['SINDICATO', /SINDICA|SINDICAL|(?:^|_)CODSIND$/i],
    ['RACA_ETNIA', /(?:^|_)(?:RACA|RACACOR|CORRACA|ETNIA)$/i],
    ['RELIGIAO', /RELIGIAO/i],
    ['BIOMETRIA', /BIOMETR/i],
    ['POLITICA', /PARTIDOPOLIT|OPINIAOPOLIT/i],
];
const MAX_MEDIDO = 2_000_000; // texto e XML: conta o começo
const MAX_JSON = 8_000_000; // JSON cortado perde o nome dos campos: é lido inteiro até aqui
// Expressões próprias da medição: custo proporcional ao texto, mesmo com milhares de caracteres sem quebra
// (binário em hexadecimal). A medição roda na linha de execução do gateway, que atende todas as empresas.
const M_EMAIL = /(?<![\w.%+-])[\w.%+-]{1,64}@[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,}/g;
const M_CAMPOS = /<field\b[^<>]*?\bname\s*=\s*"([^"]*)"/gi;
const M_ELEMENTO = /<([A-Za-z_][\w$]*)(?:\s[^<>]*)?>(<!\[CDATA\[(?:(?!<!\[CDATA\[)[\s\S])*?\]\]>|[^<]*)<\/\1>/g;
const M_ATRIBUTO = /(?<![\w$])([A-Za-z_][\w$]*)\s*=\s*"([^"]*)"/g;

/** Campo de dado sensível (art. 5º, II), pelo nome final: Funcionario.CODSIND e CODCID10:ano contam. */
export function isSensitiveField(name) {
    return categoria(String(name ?? '').trim().replace(/:(?:dia|mes|ano)$/i, ''))?.[0] === 'sensiveis';
}

function categoria(nome) {
    const n = String(nome ?? '').trim().split('.').pop(); // Parceiro.NOMEPARC → NOMEPARC
    if (n.length > 128) return null; // maior que qualquer nome do Oracle
    for (const [cat, re] of SENSIVEIS) if (re.test(n)) return ['sensiveis', cat];
    for (const [cat, re] of COMUNS) if (re.test(n)) return ['comuns', cat];
    return isPersonalField(n) ? ['comuns', 'OUTROS'] : null;
}

/**
 * @param relatorio categoria da chave `nome` em `ranking` e em `divisao` (depende dos campos pedidos)
 * @returns {{comuns:Object<string,number>, sensiveis:Object<string,number>, parcial?:true}}
 */
export function medirTexto(text, relatorio = {}) {
    let doNome = relatorio.ranking;
    const m = { comuns: {}, sensiveis: {} };
    const soma = (grupo, cat, n = 1) => { if (n) m[grupo][cat] = (m[grupo][cat] ?? 0) + n; };
    const vazio = (v) => v === null || v === undefined || String(v).trim() === '' || String(v).includes(MASK) || String(v).includes(BLOQUEADO);

    function solto(t) {
        let s = String(t);
        const tira = (cat, re, vale = () => true) => { s = s.replace(re, (x) => { if (!vale(x)) return x; soma('comuns', cat); return ' '; }); };
        tira('EMAIL', M_EMAIL);
        tira('CPF_CNPJ', CNPJ_FMT); tira('CPF_CNPJ', CPF_FMT);
        tira('TELEFONE', PHONE_FMT);
        tira('CPF_CNPJ', RAW_DOC, (x) => validCpf(x) || validCnpj(x));
    }
    function campo(cat, v) {
        if (Array.isArray(v)) v.forEach((x) => campo(cat, x));
        else if (v && typeof v === 'object') Object.values(v).forEach((x) => campo(cat, x));
        else if (!vazio(v)) soma(...cat);
    }
    function xml(t) {
        const nomes = [...t.matchAll(M_CAMPOS)].map((x) => x[1]);
        const resto = t.replace(M_ELEMENTO, (_, tag, corpo) => {
            const pos = /^f(\d+)$/.exec(tag);
            const cat = categoria(pos && nomes.length ? nomes[Number(pos[1])] : tag);
            const v = corpo.replace(/^<!\[CDATA\[|\]\]>$/g, '');
            if (cat) campo(cat, v); else solto(v);
            return ' ';
        }).replace(M_ATRIBUTO, (_, nome, v) => {
            const cat = categoria(nome);
            if (cat) campo(cat, v); else solto(v);
            return ' ';
        });
        solto(resto);
    }
    // `nomes`: campos do JSON posicional do Sankhya (metadata.fields.field → f0, f1...)
    function json(v, nomes = null) {
        if (typeof v === 'string') { if (/^\s*</.test(v)) xml(v); else solto(v); return; }
        if (typeof v === 'number') { solto(v); return; }
        if (Array.isArray(v)) { v.forEach((x) => json(x, nomes)); return; }
        if (!v || typeof v !== 'object') return;
        const meta = v.metadata?.fields?.field;
        const pos = meta ? [meta].flat().map((f) => f?.name) : nomes;
        const cats = Array.isArray(v.fieldsMetadata) ? v.fieldsMetadata.map((f) => categoria(f?.name)) : null;
        for (const [k, x] of Object.entries(v)) {
            if (k === 'metadata' && meta) continue;
            const f = pos && /^f(\d+)$/.exec(k);
            const cat = k === 'parceiro' ? ['comuns', 'NOME'] : k === 'nome' && doNome ? doNome : categoria(f ? pos[Number(f[1])] : k);
            if (cat) campo(cat, x);
            else if (k === 'rows' && cats && Array.isArray(x)) {
                for (const linha of x) {
                    if (Array.isArray(linha)) linha.forEach((c, i) => (cats[i] ? campo(cats[i], c) : json(c)));
                    else json(linha);
                }
            } else if (k === 'divisao') { doNome = relatorio.divisao; json(x, pos); doNome = relatorio.ranking; }
            else json(x, pos);
        }
    }

    let t = String(text ?? '').trim();
    if (t.length <= MAX_JSON && /^[{[]/.test(t)) {
        try { json(JSON.parse(t)); return m; } catch { /* não é JSON: segue como texto */ }
    }
    if (t.length > MAX_MEDIDO) { t = t.slice(0, MAX_MEDIDO); m.parcial = true; }
    xml(t);
    return m;
}

/** Trecho da auditoria com a medição, ou {} (desligada, sem resultado ou falha): nunca atrapalha a chamada. */
export function medidaPara(features, result, args) {
    if (features?.security?.dadosPessoais !== 'observar' || !Array.isArray(result?.content)) return {};
    try {
        const relatorio = { ranking: categoria([args?.agruparPor ?? []].flat().at(-1)), divisao: categoria(args?.empilharPor) };
        const total = { comuns: {}, sensiveis: {} };
        for (const c of result.content) {
            if (c?.type !== 'text') continue;
            const m = medirTexto(c.text, relatorio);
            for (const g of ['comuns', 'sensiveis']) for (const [k, n] of Object.entries(m[g])) total[g][k] = (total[g][k] ?? 0) + n;
            if (m.parcial) total.parcial = true;
        }
        return { dadosPessoais: total };
    } catch { return {}; }
}

/** O mesmo, depois de liberar a resposta da ferramenta para quem pediu. */
export async function medirDepois(features, result, args) {
    if (features?.security?.dadosPessoais !== 'observar' || !result) return {};
    await new Promise((r) => setImmediate(r));
    return medidaPara(features, result, args);
}
