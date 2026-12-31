// Leituras usadas antes e depois das ações em nota (MD-e e exclusão): o que o banco diz vale mais que a resposta vazia do ERP.
import { BASE_URL } from './config.js';
import { smartQuery } from './relay.js';

const TIPOS_NFE = { 1: 'PRODUÇÃO SEFAZ', 2: 'homologação SEFAZ' };

/** Número inteiro positivo, para entrar no SQL sem aspas. */
export function inteiro(v, nome) {
    const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v;
    if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`${nome} deve ser um número inteiro maior que zero.`);
    return n;
}

export async function consultar(sql) {
    const r = await smartQuery(sql);
    const corpo = r?.responseBody;
    if (String(r?.status) !== '1' || !Array.isArray(corpo?.rows)) {
        throw new Error(`O Sankhya recusou a consulta de conferência: ${r?.statusMessage?.$ ?? r?.statusMessage ?? 'sem mensagem'}`);
    }
    if (r.__truncated) throw new Error('A consulta de conferência voltou cortada; o resultado não é confiável.');
    const colunas = (corpo.fieldsMetadata ?? []).map((f) => String(f.name).toUpperCase());
    return corpo.rows.map((l) => Object.fromEntries(colunas.map((c, i) => [c, l[i]])));
}

/** SELECT COUNT(*) N: resposta sem número é erro, nunca zero. */
export async function contar(sql) {
    const v = (await consultar(sql))[0]?.N;
    const n = v === null || v === '' ? NaN : Number(v);
    if (!Number.isSafeInteger(n) || n < 0) throw new Error('O Sankhya não devolveu a contagem da consulta de conferência.');
    return n;
}

/** Onde a ação vai acontecer. Nome e tipo vêm do cadastro no portal. */
export function ambiente(nota) {
    const tipo = process.env.SANKHYA_CLIENT_ENVIRONMENT || '';
    const nfe = String(nota?.NFE ?? '').trim();
    return {
        cliente: process.env.SANKHYA_CLIENT_NAME || 'não informado',
        ambiente: tipo ? (/^prod/i.test(tipo) ? 'PRODUÇÃO' : 'homologação') : 'não informado',
        url: BASE_URL,
        ...(nota ? { nfeDaEmpresa: `${nfe || 'vazio'} = ${TIPOS_NFE[nfe] ?? 'NF-e não configurada'}` } : {}),
    };
}

/** Texto do ERP: vem direto, em {$: ...} ou dentro de lista. */
export function texto(v) {
    if (v == null) return '';
    if (Array.isArray(v)) return v.map(texto).filter(Boolean).join(' | ');
    if (typeof v === 'object') return texto(v.$);
    return String(v).trim();
}

/** O ERP manda a mensagem de erro em texto ou em base64. */
export function mensagemDoErp(data) {
    const m = texto(data?.statusMessage);
    if (/^[A-Za-z0-9+/]{16,}={0,2}$/.test(m) && m.length % 4 === 0) {
        const bytes = Buffer.from(m, 'base64');
        const utf8 = bytes.toString('utf8');
        return (utf8.includes('\ufffd') ? bytes.toString('latin1') : utf8).trim();
    }
    return m;
}
