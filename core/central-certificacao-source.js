// Leitor, no ERP do cliente, das regras da Central de Certificações de um usuário e dos parâmetros
// que mudam o cálculo (core/central-certificacao.js). Só SELECT. Falha de leitura = erro.
import { varianteDaVersao } from './central-certificacao.js';

const MAX_REGRAS_LISTA = 500;
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const txt = (v) => { const s = String(v ?? '').trim(); return s || null; };
const ligado = (v) => ['S', 'TRUE', '1'].includes(String(v ?? '').trim().toUpperCase());

/** @param {(sql:string)=>Promise<Array<Record<string,any>>>} sel executa um SELECT e devolve objetos {COLUNA: valor} */
export function criarFonteCertificacao(sel, { agora = () => Date.now(), ttlUsuario = 60_000, ttlParametros = 600_000 } = {}) {
    const cache = new Map();
    async function lembrar(chave, ttl, fn) {
        const c = cache.get(chave);
        if (c && agora() - c.em < ttl) return c.v;
        const v = await fn();
        cache.set(chave, { em: agora(), v });
        return v;
    }

    /** {versao, variante, composta, visualizaNulo} */
    const parametros = () => lembrar('par', ttlParametros, async () => {
        const rs = await sel("SELECT CHAVE, LOGICO, TEXTO FROM TSIPAR WHERE CHAVE IN ('SANWCOREVER', 'APCERTINSTDUP', 'VISREGCOLNULA') AND CODUSU = 0");
        const de = (k) => rs.find((r) => String(r.CHAVE).trim() === k);
        const versao = txt(de('SANWCOREVER')?.TEXTO);
        return { versao, variante: varianteDaVersao(versao), composta: ligado(de('APCERTINSTDUP')?.LOGICO), visualizaNulo: ligado(de('VISREGCOLNULA')?.LOGICO) };
    });

    /** Regras ligadas ao usuário (ativas ou não; quem calcula decide quais escondem linhas). */
    const regras = (codUsu) => {
        if (!Number.isInteger(codUsu) || codUsu < 0) throw new Error('usuário inválido');
        return lembrar(`usu:${codUsu}`, ttlUsuario, async () => {
            const rs = await sel('SELECT REG.CODREGRA, REG.DESCRREGRA, REG.TIPO, REG.INSTPRINC, REG.INSTSEC, CER.ATIVO, CER.FILTRAR,'
                + " (SELECT COUNT(*) FROM TGFITR ITR WHERE ITR.CODREGRA = REG.CODREGRA AND ITR.ATIVO = 'S') AS ITENSATIVOS"
                + ' FROM TGFCER CER INNER JOIN TGFREG REG ON (REG.CODREGRA = CER.CODREGRA)'
                + ` WHERE CER.TIPO = 'U' AND CER.CHAVE = ${codUsu} ORDER BY REG.CODREGRA`);
            return rs.map((r) => ({
                codRegra: num(r.CODREGRA), descricao: txt(r.DESCRREGRA), tipo: txt(r.TIPO), instPrinc: txt(r.INSTPRINC), instSec: txt(r.INSTSEC),
                ativo: txt(r.ATIVO) === 'S', filtrar: txt(r.FILTRAR) === 'S', itensAtivos: num(r.ITENSATIVOS) ?? 0,
            }));
        });
    };

    /** Intervalos das regras (para mostrar à pessoa). */
    const itens = async (codRegras) => {
        const ids = [...new Set(codRegras)].filter(Number.isInteger).slice(0, MAX_REGRAS_LISTA);
        if (!ids.length) return [];
        const rs = await sel(`SELECT CODREGRA, SEQUENCIA, CODINSTPRINC, CODINSTPRINCFIN, CODINSTSECINI, CODINSTSECFIN, ATIVO FROM TGFITR WHERE CODREGRA IN (${ids.join(',')}) ORDER BY CODREGRA, SEQUENCIA`);
        return rs.map((r) => ({ codRegra: num(r.CODREGRA), de: num(r.CODINSTPRINC), ate: num(r.CODINSTPRINCFIN), secDe: num(r.CODINSTSECINI), secAte: num(r.CODINSTSECFIN), ativo: txt(r.ATIVO) === 'S' }));
    };

    return { parametros, regras, itens };
}
