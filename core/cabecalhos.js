// Nomes de coluna que vêm na resposta JSON do Sankhya.
import { EH_CABECALHO, NOME_DO_PAR, separarNomes } from './xml-mascara.js';

export const EH_NOME = new Set(NOME_DO_PAR.map((n) => n.toLowerCase()));

export const nomeDoCampo = (f) => {
    const chave = f && typeof f === 'object' && !Array.isArray(f) && (f.name !== undefined ? 'name' : Object.keys(f).find((k) => EH_NOME.has(k.toLowerCase())));
    const n = chave ? f[chave] : f; const t = n?.$ ?? n;
    return typeof t === 'string' ? t.trim() : '';
};

/** Listas de colunas declaradas no próprio objeto: {columns: [...]}, {fields: 'A,B'} ou metadata.fields.field. */
export function cabecalhosDoObjeto(v) {
    const ehLista = ([k, y]) => EH_CABECALHO.test(k) && (Array.isArray(y) || (typeof y === 'string' && (/[,;]/.test(y) || !EH_NOME.has(k.toLowerCase()))));
    return [...Object.entries(v).filter(ehLista).map(([, y]) => y), v.metadata?.fields?.field]
        .filter(Boolean).map((y) => (typeof y === 'string' ? separarNomes(y) : [y].flat().map(nomeDoCampo)));
}
