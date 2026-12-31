// Nomes de coluna que vêm na resposta JSON do Sankhya.
import { EH_CABECALHO, NOME_DO_PAR, separarNomes } from './xml-mascara.js';

export const EH_NOME = new Set(NOME_DO_PAR.map((n) => n.toLowerCase()));

const texto = (n) => { const t = n?.$ ?? n; return typeof t === 'string' ? t.trim() : ''; };
/** Nome da coluna. Com mais de um possível ({key: false, name: 'SENHA'}), basta um ser protegido; senão, vale `name`. */
export const leitorDeNome = (protegido) => (f) => {
    if (!f || typeof f !== 'object' || Array.isArray(f)) return texto(f);
    const chaves = Object.keys(f).filter((k) => EH_NOME.has(k.toLowerCase()));
    if (!chaves.length) return texto(f);
    return chaves.map((k) => texto(f[k])).find((n) => n && protegido(n)) ?? texto(f[f.name !== undefined ? 'name' : chaves[0]]);
};
export const nomeDoCampo = leitorDeNome(() => false);

/** Listas de colunas declaradas no próprio objeto: {columns: [...]}, {fields: 'A,B'} ou metadata.fields.field. */
export function cabecalhosDoObjeto(v, nomeDe = nomeDoCampo) {
    const ehLista = ([k, y]) => EH_CABECALHO.test(k) && (Array.isArray(y) || (typeof y === 'string' && (/[,;]/.test(y) || !EH_NOME.has(k.toLowerCase()))));
    return [...Object.entries(v).filter(ehLista).map(([, y]) => y), v.metadata?.fields?.field]
        .filter(Boolean).map((y) => (typeof y === 'string' ? separarNomes(y) : [y].flat().map(nomeDe)));
}
