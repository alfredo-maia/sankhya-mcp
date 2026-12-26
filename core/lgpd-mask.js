// Mascaramento de dados pessoais (LGPD) no resultado das ferramentas, no canal WhatsApp.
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

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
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

const maskLeaf = (v) => (v === null || v === undefined || v === '' ? v : MASK);

function maskDeep(v) {
    if (Array.isArray(v)) return v.map(maskDeep);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, maskDeep(x)]));
    return maskLeaf(v);
}

function maskJson(v) {
    if (typeof v === 'string') return maskPatterns(v);
    if (Array.isArray(v)) return v.map(maskJson);
    if (!v || typeof v !== 'object') return v;
    // DbExplorer: fieldsMetadata + rows (posicional)
    const meta = Array.isArray(v.fieldsMetadata) ? v.fieldsMetadata : null;
    const personalIdx = meta ? new Set(meta.map((f, i) => (isPersonalField(f?.name) ? i : -1)).filter((i) => i >= 0)) : null;
    const out = {};
    for (const [k, x] of Object.entries(v)) {
        if (isPersonalField(k)) out[k] = maskDeep(x);
        else if (k === 'rows' && personalIdx?.size && Array.isArray(x)) {
            out[k] = x.map((row) => (Array.isArray(row) ? row.map((c, i) => (personalIdx.has(i) ? maskLeaf(c) : maskJson(c))) : maskJson(row)));
        } else out[k] = maskJson(x);
    }
    return out;
}

const CDATA_EMPTY = /^\s*(?:<!\[CDATA\[\s*\]\]>)?\s*$/;

function maskXml(xml) {
    let s = xml;
    // metadata posicional: <field name="X"/> na ordem → <f0>, <f1>...
    const names = [...s.matchAll(/<field\b[^>]*?\bname\s*=\s*"([^"]*)"/gi)].map((m) => m[1]);
    const idx = names.map((n, i) => (isPersonalField(n) ? i : -1)).filter((i) => i >= 0);
    for (const i of idx) {
        s = s.replace(new RegExp(`<f${i}(\\s[^>]*)?>([\\s\\S]*?)</f${i}>`, 'g'), (m, attrs = '', body) =>
            CDATA_EMPTY.test(body) ? m : `<f${i}${attrs}>${MASK}</f${i}>`);
    }
    // elemento com o nome do campo (inclusive de ligação: Parceiro_CGC_CPF)
    s = s.replace(/<([A-Za-z_][\w$]*)(\s[^>]*)?>((?:(?!<[A-Za-z_/])[\s\S])*?|<!\[CDATA\[[\s\S]*?\]\]>)<\/\1>/g, (m, tag, attrs = '', body) =>
        isPersonalField(tag) && !CDATA_EMPTY.test(body) ? `<${tag}${attrs}>${MASK}</${tag}>` : m);
    // atributo com o nome do campo
    s = s.replace(/\b([A-Za-z_][\w$]*)\s*=\s*"([^"]*)"/g, (m, attr, val) =>
        isPersonalField(attr) && val !== '' ? `${attr}="${MASK}"` : m);
    return maskPatterns(s);
}

/** Mascara um texto de resultado (JSON, XML do Sankhya ou texto livre). */
export function maskText(text) {
    const t = String(text ?? '');
    const trimmed = t.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
            return JSON.stringify(maskJson(JSON.parse(trimmed)), null, 2);
        } catch { /* não é JSON: segue como texto */ }
    }
    return maskXml(t);
}

/** Mascara o resultado MCP ({content:[{type:'text',text}]}); outros tipos de conteúdo saem. */
export function maskResult(result) {
    if (!result || !Array.isArray(result.content)) return result;
    const { structuredContent, ...rest } = result; // cópia estruturada sairia sem máscara
    return {
        ...rest,
        content: result.content
            .filter((c) => c?.type === 'text')
            .map((c) => ({ ...c, text: maskText(c.text) })),
    };
}
