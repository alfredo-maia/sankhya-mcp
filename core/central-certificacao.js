// Central de Certificações do Sankhya (Comercial > Avançado > Certificações): quais LINHAS o usuário
// vê, por empresa, centro de resultado, natureza, parceiro, produto, TOP... Cálculo puro: não lê o
// ERP nem altera respostas (issue #161; leitura das regras em central-certificacao-source.js).
//
// Copiado do fonte: CentralCertificacaoUtils.buildRegraCentral (leitura de cadastro) e
// CentralCertificacaoRelatorios.replaceQuery (dashboards). Duas variantes:
//   'antiga' (até a 4.14): item inativo continua valendo dentro de uma regra que tem outro item ativo;
//   'nova' (4.35 e 4.36, mesmo cálculo): só itens ativos; TOP vazia passa em regra permitida; regra de
//     duas instâncias filtra notas, financeiro e liberações com o parâmetro APCERTINSTDUP ligado.
// As versões entre a 4.14 e a 4.35 não foram lidas: variante null, e quem chama não supõe.
import { readFileSync } from 'node:fs';

const DADOS = JSON.parse(readFileSync(new URL('./data/central-certificacao.json', import.meta.url), 'utf8'));
export const { cadastro: MAPA_CADASTRO, painel: MAPA_PAINEL, parciais: PARCIAIS } = DADOS;
const COMPOSTAS = new Set(DADOS.compostas);
const ALIAS = /^[A-Za-z][A-Za-z0-9_]{0,29}$/;

/** Nome da instância sem acento e em maiúsculas, como o Sankhya compara. */
export const normalizar = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();

/** Versão do ERP ("4.36b145") → 'antiga' | 'nova' | null (não confirmada). */
export function varianteDaVersao(versao) {
    const m = /^\s*(\d{1,2})\.(\d{1,3})(?!\d)/.exec(String(versao ?? ''));
    if (!m) return null;
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a !== 4) return null;
    if (b <= 14) return 'antiga';
    return b === 35 || b === 36 ? 'nova' : null;
}

/** A regra esconde linhas: vínculo ativo, "Não Visualizar" marcado e pelo menos um item ativo. */
export const escondeLinhas = (r) => r.ativo && r.filtrar && r.itensAtivos > 0;

/** Tabela → [[instância, coluna]] do modo. No SQL livre vale a união: o que a tela ou o painel filtra. */
export function colunasDaTabela(tabela, modo) {
    const t = String(tabela ?? '').toUpperCase();
    const own = (m) => (Object.hasOwn(m, t) ? m[t] : []);
    if (modo === 'cadastro') return own(MAPA_CADASTRO);
    const out = [...own(MAPA_PAINEL)];
    for (const [i, c] of own(MAPA_CADASTRO)) if (!out.some(([a, b]) => a === i && b === c)) out.push([i, c]);
    return out;
}

const usaComposta = (tabela, { modo, variante, composta }) =>
    composta && variante === 'nova' && modo === 'cadastro' && COMPOSTAS.has(String(tabela).toUpperCase());

/** Regras do usuário que filtrariam a tabela: [{regra, coluna, colunaSec}]. */
export function regrasDaTabela(tabela, regras, { modo, variante, composta = false }) {
    const cols = colunasDaTabela(tabela, modo);
    const comComposta = usaComposta(tabela, { modo, variante, composta });
    const out = [];
    for (const [inst, coluna] of cols) {
        for (const r of regras) {
            if (!escondeLinhas(r) || normalizar(r.instPrinc) !== normalizar(inst)) continue;
            if (!r.instSec) { out.push({ regra: r, coluna, colunaSec: null }); continue; }
            if (!comComposta) continue;
            const sec = cols.find(([i]) => normalizar(i) === normalizar(r.instSec));
            if (sec) out.push({ regra: r, coluna, colunaSec: sec[1] });
        }
    }
    return out;
}

/**
 * Filtro SQL da tabela para o usuário, ou null quando nenhuma regra se aplica.
 * @param {string} tabela
 * @param {Array<{codRegra:number,tipo:string,instPrinc:string,instSec:string|null,ativo:boolean,filtrar:boolean,itensAtivos:number}>} regras
 * @param {{modo:'cadastro'|'sql', variante:'antiga'|'nova', alias:string, composta?:boolean, visualizaNulo?:boolean}} o
 */
export function filtroDaTabela(tabela, regras, { modo, variante, alias, composta = false, visualizaNulo = false }) {
    if (variante !== 'antiga' && variante !== 'nova') throw new Error('versão do ERP não confirmada');
    if (!ALIAS.test(String(alias ?? ''))) throw new Error('apelido inválido');
    const t = String(tabela).toUpperCase();
    const partes = regrasDaTabela(t, regras, { modo, variante, composta }).map(({ regra, coluna, colunaSec }) => {
        if (!Number.isInteger(regra.codRegra)) throw new Error('código de regra inválido');
        const permitido = regra.tipo === 'P';
        const col = `${alias}.${coluna}`;
        // cadastro: vazio passa em regra proibida, ou em qualquer uma com o parâmetro VISREGCOLNULA;
        // painel: vazio passa sempre, menos na coluna que é a chave da tabela
        const vazioPassa = modo === 'cadastro' ? !permitido || visualizaNulo : DADOS.chaveUnica[t] !== coluna;
        const ativo = variante === 'nova' ? "ITR.ATIVO = 'S' AND " : '';
        // o cálculo das regras de duas instâncias não tem a exceção da TOP vazia
        const topVazia = variante === 'nova' && permitido && !usaComposta(t, { modo, variante, composta }) && normalizar(regra.instPrinc) === 'TOP' ? ` OR COALESCE(${col}, 0) = 0` : '';
        const sec = colunaSec ? ` AND ${alias}.${colunaSec} BETWEEN ITR.CODINSTSECINI AND ITR.CODINSTSECFIN` : '';
        const existe = `${permitido ? '' : 'NOT '}EXISTS (SELECT 1 FROM TGFITR ITR WHERE ${ativo}ITR.CODREGRA = ${regra.codRegra}`
            + ` AND (${col} BETWEEN ITR.CODINSTPRINC AND ITR.CODINSTPRINCFIN${topVazia})${sec})`;
        return vazioPassa ? `(COALESCE(${col}, 0) = 0 OR ${existe})` : existe;
    });
    return partes.length ? [...new Set(partes)].join(' AND ') : null;
}

/** Resumo para a observação: tabelas que seriam filtradas e por quais instâncias (sem códigos nem dados). */
export function tabelasFiltradas(tabelas, regras, o) {
    return [...new Set(tabelas)].map((tabela) => ({
        tabela,
        instancias: [...new Set(regrasDaTabela(tabela, regras, o).map(({ regra }) => (regra.instSec ? `${regra.instPrinc} + ${regra.instSec}` : regra.instPrinc)))],
    })).filter((t) => t.instancias.length);
}
