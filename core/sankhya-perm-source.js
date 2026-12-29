// Leitor, no ERP do cliente, dos dados que o motor de permissões (core/sankhya-perm.js) precisa
// para decidir uma leitura: entidade → tabela → telas, e as permissões do usuário nessas telas.
//
// Lê com a conta de serviço pela ferramenta de consulta do próprio cliente (mesmo caminho do
// entityTableLookup), só SELECT. Todo valor que entra no SQL é validado por regex ou vem do próprio
// dicionário do Sankhya, sempre entre aspas com '' escapado. Falha de leitura = erro: quem chama
// NEGA (nunca libera por dúvida).
import { readFileSync } from 'node:fs';
import { loginPausado, LoginRecusado } from './login-block.js';
import { construirMapa, gruposDoUsuario, usuarioAtivo } from './sankhya-perm.js';

const DOMINIOS = JSON.parse(readFileSync(new URL('./data/sankhya-data-domains-4.36.json', import.meta.url), 'utf8')).domains;

/**
 * Tabelas sem tela no Sankhya que fazem parte de telas conhecidas: ficariam sempre bloqueadas.
 * Estoque, exceções de preço, tabelas de preço e locais aparecem no Cadastro de Produtos;
 * complemento do parceiro, no Cadastro de Parceiros.
 */
export const COMPLEMENTO_PADRAO = Object.freeze({
    TGFEST: ['br.com.sankhya.core.cad.produtos'],
    TGFEXC: ['br.com.sankhya.core.cad.produtos'],
    TGFTAB: ['br.com.sankhya.core.cad.produtos'],
    TGFLOC: ['br.com.sankhya.core.cad.produtos'],
    TGFCPL: ['br.com.sankhya.core.cad.parceiros'],
});

const ENTIDADE = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const TABELA = /^[A-Z][A-Z0-9_$#]{0,29}$/;
const q = (v) => `'${String(v).replace(/'/g, "''")}'`;
const lista = (vs) => vs.map(q).join(',');

/** Linhas de uma resposta da ferramenta de consulta como objetos {COLUNA: valor}. Erro → exceção. */
export function linhasDaConsulta(res) {
    if (loginPausado(res)) throw new LoginRecusado(res);
    if (res?.isError) throw new Error('consulta de permissões falhou');
    const text = (res?.content ?? []).map((c) => c.text ?? '').join('');
    let j;
    try { j = JSON.parse(text); } catch { throw new Error('consulta de permissões sem JSON'); }
    const body = j?.responseBody;
    if (String(j?.status ?? '1') !== '1' || !body || !Array.isArray(body.rows)) throw new Error('consulta de permissões recusada');
    if (j.__truncated) throw new Error('consulta de permissões truncada');
    const cols = (body.fieldsMetadata ?? []).map((f) => String(f.name).toUpperCase());
    return body.rows.map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
}

/**
 * @param {(sql:string)=>Promise<any>} callQuery  executa um SELECT (resultado MCP do mge_dbexplorer_query)
 * @param {{agora?:()=>number, ttlDicionario?:number, ttlUsuario?:number, complemento?:Record<string,string[]>}} [o]
 */
export function criarFontePermissoes(callQuery, o = {}) {
    const agora = o.agora ?? (() => Date.now());
    const ttlDic = o.ttlDicionario ?? 10 * 60 * 1000;
    const ttlUsu = o.ttlUsuario ?? 60 * 1000;
    const complemento = o.complemento ?? COMPLEMENTO_PADRAO;
    const cache = new Map();
    const sel = async (sql) => linhasDaConsulta(await callQuery(sql));
    async function lembrar(chave, ttl, fn) {
        const c = cache.get(chave);
        if (c && agora() - c.em < ttl) return c.v;
        const v = await fn();
        cache.set(chave, { em: agora(), v });
        return v;
    }

    /** Entidade (instância do dicionário) → tabela; null = não existe. */
    const tabelaDaEntidade = (ent) => {
        if (!ENTIDADE.test(String(ent ?? ''))) return Promise.resolve(null);
        return lembrar(`ent:${ent}`, ttlDic, async () => {
            // o nome da instância distingue maiúsculas no Sankhya: compara exato
            const rs = await sel(`SELECT NOMETAB FROM TDDINS WHERE NOMEINSTANCIA = ${q(ent)}`);
            const t = rs[0]?.NOMETAB ? String(rs[0].NOMETAB).toUpperCase() : null;
            return t && TABELA.test(t) ? t : null;
        });
    };

    /** Tabela → {telas, legado}: data-domains + TDDINS.RESOURCEID + TRDPCO (entityName) + complemento. */
    const telasDaTabela = (tab) => {
        const t = String(tab ?? '').toUpperCase();
        if (!TABELA.test(t)) return Promise.resolve({ telas: [], legado: {} });
        return lembrar(`tab:${t}`, ttlDic, async () => {
            const instancias = await sel(`SELECT NOMEINSTANCIA, NOMETAB, RESOURCEID FROM TDDINS WHERE NOMETAB = ${q(t)}`);
            const nomes = instancias.map((i) => i.NOMEINSTANCIA).filter(Boolean);
            const controles = nomes.length
                ? (await sel(`SELECT R.VALOR RESOURCEID, E.VALOR ENTITYNAME FROM TRDPCO E INNER JOIN TRDPCO R ON (R.NUCONTROLE = E.NUCONTROLE AND R.NOME = 'resourceID') WHERE E.NOME = 'entityName' AND E.VALOR IN (${lista(nomes)})`))
                    .map((c) => ({ resourceID: c.RESOURCEID, entityName: c.ENTITYNAME }))
                : [];
            const mapa = construirMapa({
                dominios: DOMINIOS.filter((d) => d.tables.includes(t)),
                instancias, controles,
                complemento: complemento[t] ? { [t]: complemento[t] } : {},
            });
            const telas = [...(mapa.get(t) ?? [])].sort();
            return { telas, legado: await legadoDe(telas) };
        });
    };

    /** Tela → tela legada (legacyResourceID), como o Sankhya usa quando a tela nova não tem linha. */
    async function legadoDe(telas) {
        const legado = {};
        if (!telas.length) return legado;
        const rs = await sel(`SELECT PCO2.VALOR RID, PROP.VALOR LEG FROM TRDCON CTR INNER JOIN TRDPCO PCO2 ON (CTR.NUCONTROLE = PCO2.NUCONTROLE AND PCO2.NOME = 'resourceID') INNER JOIN TRDPCO PROP ON (CTR.NUCONTROLE = PROP.NUCONTROLE AND PROP.NOME = 'legacyResourceID') WHERE CTR.TIPOCONTROLE = 'MN' AND PCO2.VALOR IN (${lista(telas)})`);
        for (const r of rs) if (r.RID && r.LEG) legado[r.RID] = String(r.LEG);
        return legado;
    }

    /** Telas fixas (ferramentas sem tabela: DbExplorer, Dicionário...) → {telas, legado}. */
    const telasFixas = (rids) => {
        const telas = [...new Set(rids)].sort();
        return lembrar(`fix:${telas.join('|')}`, ttlDic, async () => ({ telas, legado: await legadoDe(telas) }));
    };

    /** Usuário do Sankhya: {codUsu, ativo, grupos}; null = não existe. */
    const usuario = (codUsu) => {
        if (!Number.isInteger(codUsu) || codUsu < 0) return Promise.resolve(null);
        return lembrar(`usu:${codUsu}`, ttlUsu, async () => {
            const [u] = await sel(`SELECT CODUSU, CODGRUPO, DTLIMACESSO FROM TSIUSU WHERE CODUSU = ${codUsu}`);
            if (!u) return null;
            const adicionais = await sel(`SELECT CODGRUPO, DATAINICIO, DATAFIM FROM TSIGPU WHERE CODUSU = ${codUsu}`);
            const hoje = new Date(agora());
            return { codUsu, ativo: codUsu === 0 || usuarioAtivo(u.DTLIMACESSO, hoje), grupos: gruposDoUsuario({ codGrupo: u.CODGRUPO, adicionais, hoje }) };
        });
    };

    /** Linhas da TDDPER do usuário e dos grupos dele, nas telas pedidas e nas variações (tela__n). */
    const linhas = (u, telas) => {
        const ids = [...new Set(telas)].sort();
        if (!ids.length) return Promise.resolve([]);
        const grupos = u.grupos.filter(Number.isInteger);
        return lembrar(`per:${u.codUsu}:${grupos.join(',')}:${ids.join('|')}`, ttlUsu, async () => {
            const rs = await sel(`SELECT IDACESSO, CODUSU, CODGRUPO, ACESSO FROM TDDPER WHERE ((CODUSU = ${u.codUsu} AND CODGRUPO = 0) OR (CODUSU = 0 AND CODGRUPO IN (${grupos.join(',') || '-1'}))) AND (IDACESSO IN (${lista(ids)}) OR IDACESSO LIKE '%!_!_%' ESCAPE '!')`);
            return rs.filter((r) => ids.includes(r.IDACESSO) || ids.some((id) => String(r.IDACESSO).startsWith(`${id}__`)));
        });
    };

    return { tabelaDaEntidade, telasDaTabela, telasFixas, usuario, linhas };
}
