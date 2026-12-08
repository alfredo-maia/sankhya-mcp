// Motor de permissões: reproduz, fora do Sankhya, a decisão de acesso a telas que o próprio
// Sankhya toma (MGEAuthorizationManager + SankhyaOMAuthProvider), para aplicá-la às leituras
// feitas pela API, onde o Sankhya não aplica (spike P3.0, 06/12/2026).
//
// Regras (fonte 4.14 conferido com o 4.36b145 decompilado):
// - ACESSO (TDDPER) é um hexadecimal; cada ação ocupa 3 bits a partir de (seq-1)*3:
//   +0 permissão, +1 repassar, +2 usar o grupo. I=1 A=2 E=3 C=4 F=5 N=6 D=7 U=8.
// - Grupos do usuário: TSIUSU.CODGRUPO (nulo = 0) + TSIGPU vigentes hoje
//   (DATAINICIO <= hoje e (DATAFIM nula ou hoje <= DATAFIM)).
// - Linha do usuário: (IDACESSO, CODUSU=u, CODGRUPO=0); de grupo: (IDACESSO, CODUSU=0, CODGRUPO=g).
//   ACESSO vazio conta como sem linha.
// - Por ação: permissão = bitUsuario || (usaGrupo && algum grupo com o bit), em que usaGrupo é o
//   bit +2 da linha do usuário ou true quando não há linha do usuário.
// - Sem nenhuma linha (usuário e grupos) para a tela, vale a tela legada (legacyResourceID).
// - SUP (CODUSU 0) tem tudo.
// - Na camada oficial de API, ler exige "C" (Consultar); uma variação da tela
//   (<resourceID>__<n>) que dê acesso também libera a tela.
//
// Diferença proposital: tabela sem nenhuma tela mapeada é NEGADA (o Sankhya libera).

export const ACOES = Object.freeze({ I: 1, A: 2, E: 3, C: 4, F: 5, N: 6, D: 7, U: 8 });
const OFFSET = { permissao: 0, repassar: 1, grupo: 2 };

function inicioPadrao(sigla) {
    const seq = ACOES[sigla];
    if (!seq) throw new Error(`ação desconhecida: ${sigla}`);
    return (seq - 1) * 3;
}

/** ACESSO → BigInt; vazio/nulo/inválido → null (sem linha). */
export function parseAcesso(hex) {
    const s = String(hex ?? '').trim();
    if (!s || !/^[0-9a-fA-F]+$/.test(s)) return null;
    return BigInt(`0x${s}`);
}

const bit = (n, i) => ((n >> BigInt(i)) & 1n) === 1n;

/**
 * Permissão efetiva de uma ação, como MGEResourceAuthorization.hasAuthorization.
 * @param {string|null} acessoUsuario ACESSO da linha do usuário (ou null)
 * @param {Array<string|null>|null} acessosGrupo ACESSO de cada linha de grupo encontrada (ou null)
 */
export function temAcao(acessoUsuario, acessosGrupo, sigla = 'C') {
    const ini = inicioPadrao(sigla);
    const u = parseAcesso(acessoUsuario);
    let permissao = false;
    let usaGrupo = true;
    if (u !== null) {
        permissao = bit(u, ini + OFFSET.permissao);
        usaGrupo = bit(u, ini + OFFSET.grupo);
    }
    if (permissao) return true;
    if (!usaGrupo) return false;
    return (acessosGrupo ?? []).some((g) => {
        const n = parseAcesso(g);
        return n !== null && bit(n, ini + OFFSET.permissao);
    });
}

// Dia do calendário, sem fuso: "2026-12-06", "2026-12-06 00:00:00.0" e "06/12/2026" são lidos pelos
// números (new Date('2026-12-06') seria meia-noite UTC = dia 5 no Brasil). Date usa a data local.
const dia = (d) => {
    if (d === null || d === undefined || d === '') return null;
    if (d instanceof Date) return Number.isNaN(d.getTime()) ? undefined : Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    const s = String(d).trim();
    let m = /^(\d{4})-(\d{2})-(\d{2})(?:$|[ T])/.exec(s);
    if (m) return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    m = /^(\d{2})\/(\d{2})\/(\d{4})(?:$|\s)/.exec(s);
    if (m) return Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
    return undefined;
};

/**
 * Usuário ativo no Sankhya hoje: DTLIMACESSO nula ou depois de hoje (UsuarioSPBean usa
 * "DTLIMACESSO > agora"; a data vem sem hora, então a data de hoje já conta como vencida).
 * Data ilegível = inativo (nunca libera por dúvida).
 */
export function usuarioAtivo(dtLimAcesso, hoje = new Date()) {
    const lim = dia(dtLimAcesso);
    if (lim === null) return true;
    if (lim === undefined) return false;
    return dia(hoje) < lim;
}

/**
 * Grupos do usuário (getGroupFromUser).
 * @param {{codGrupo:any, adicionais:Array<{CODGRUPO:any,DATAINICIO:any,DATAFIM:any}>, hoje?:Date}} p
 */
export function gruposDoUsuario({ codGrupo, adicionais = [], hoje = new Date() }) {
    const out = [Number(codGrupo ?? 0) || 0];
    const agora = dia(hoje);
    for (const a of adicionais) {
        const ini = dia(a.DATAINICIO);
        if (ini === null || ini === undefined) continue; // no Sankhya, início nulo derruba a checagem: aqui não concede
        if (agora < ini) continue;
        const fim = dia(a.DATAFIM);
        if (fim === undefined) continue;
        if (fim !== null && agora > fim) continue;
        const g = Number(a.CODGRUPO);
        if (Number.isFinite(g) && !out.includes(g)) out.push(g);
    }
    return out;
}

/**
 * Linhas da TDDPER de uma tela para o usuário.
 * @param {Array<{IDACESSO:string,CODUSU:any,CODGRUPO:any,ACESSO:any}>} linhas
 */
function acessosDaTela(rid, codUsu, grupos, linhas) {
    let usuario = null;
    let grupo = null;
    for (const l of linhas) {
        if (l.IDACESSO !== rid) continue;
        const cu = Number(l.CODUSU);
        const cg = Number(l.CODGRUPO);
        if (cu === codUsu && cg === 0 && codUsu !== 0) {
            const a = String(l.ACESSO ?? '').trim();
            usuario = a || null;
        } else if (cu === 0 && grupos.includes(cg)) {
            (grupo ??= []).push(String(l.ACESSO ?? '').trim() || null);
        }
    }
    return { usuario, grupo };
}

const vazio = ({ usuario, grupo }) => usuario === null && grupo === null;

/**
 * O usuário tem a ação na tela? (inclui SUP, tela legada e variações __)
 * @param {{codUsu:number, grupos:number[], linhas:Array, legado?:Record<string,string>}} u
 */
export function podeNaTela(rid, u, sigla = 'C') {
    if (podeNaTelaDireto(rid, u, sigla)) return true;
    const variacoes = new Set(u.linhas.map((l) => l.IDACESSO).filter((id) => typeof id === 'string' && id.startsWith(`${rid}__`)));
    for (const v of variacoes) if (podeNaTelaDireto(v, u, sigla)) return true;
    return false;
}

/**
 * Regra central do Sankhya (MGEAuthorizationManager.getMGEResourceAuthorization + hasAuthorization),
 * sem a regra de variações da camada de API. É o que PermissaoAcessoSP.getResourceAuthorization devolve.
 */
export function podeNaTelaDireto(rid, u, sigla = 'C') {
    const d = dominioNaTela(rid, u);
    if (d.sup) return true;
    if (d.vazio) return false;
    return temAcao(d.usuario, d.grupo, sigla);
}

/**
 * Linhas que o Sankhya usa para decidir a tela (getMGEResourceAuthorization):
 * {sup, vazio, tela (a própria ou a legada), usuario: ACESSO|null, grupo: ACESSO[]|null}.
 */
export function dominioNaTela(rid, u) {
    if (u.codUsu === 0) return { sup: true, vazio: false, tela: rid, usuario: null, grupo: null };
    let tela = rid;
    let a = acessosDaTela(rid, u.codUsu, u.grupos, u.linhas);
    const leg = u.legado?.[rid];
    if (vazio(a) && leg) {
        tela = leg;
        a = acessosDaTela(leg, u.codUsu, u.grupos, u.linhas);
    }
    return { sup: false, vazio: vazio(a), tela, ...a };
}

/** Bits de uma ação num ACESSO: {permissao, usaGrupo}; ACESSO vazio/nulo → null. */
export function bitsDaAcao(acesso, sigla = 'C') {
    const n = parseAcesso(acesso);
    if (n === null) return null;
    const ini = inicioPadrao(sigla);
    return { permissao: bit(n, ini + OFFSET.permissao), usaGrupo: bit(n, ini + OFFSET.grupo) };
}

const TABELA = /^[A-Z][A-Z0-9_$#]{0,29}$/;

/**
 * Mapa tabela → telas, unindo as fontes do próprio Sankhya e o complemento do admin.
 * @param {{dominios?:Array<{tables:string[],resources:string[]}>,
 *          instancias?:Array<{NOMEINSTANCIA:string,NOMETAB:string,RESOURCEID?:string}>,
 *          controles?:Array<{resourceID:string, entityName:string}>,
 *          complemento?:Record<string,string[]>}} f
 * @returns {Map<string, Set<string>>}
 */
export function construirMapa({ dominios = [], instancias = [], controles = [], complemento = {} } = {}) {
    const mapa = new Map();
    const add = (tab, rid) => {
        const t = String(tab ?? '').trim().toUpperCase();
        const r = String(rid ?? '').trim();
        if (!TABELA.test(t) || !r) return;
        if (!mapa.has(t)) mapa.set(t, new Set());
        mapa.get(t).add(r);
    };
    for (const d of dominios) for (const t of d.tables ?? []) for (const r of d.resources ?? []) add(t, r);
    const tabelaDaInstancia = new Map();
    for (const i of instancias) {
        if (i?.NOMEINSTANCIA) tabelaDaInstancia.set(String(i.NOMEINSTANCIA), i.NOMETAB);
        if (i?.RESOURCEID) add(i.NOMETAB, i.RESOURCEID);
    }
    for (const c of controles) {
        const tab = tabelaDaInstancia.get(String(c?.entityName ?? ''));
        if (tab) add(tab, c.resourceID);
    }
    for (const [t, rids] of Object.entries(complemento ?? {})) for (const r of rids ?? []) add(t, r);
    return mapa;
}

export function telasDaTabela(mapa, tabela) {
    return [...(mapa.get(String(tabela ?? '').toUpperCase()) ?? [])].sort();
}

/**
 * Decide se o usuário pode LER a tabela.
 * @param {{tabela:string, mapa:Map, usuario:{codUsu:number|null, ativo:boolean, grupos:number[]}|null,
 *          linhas:Array, legado?:Record<string,string>}} p
 * @returns {{ok:boolean, motivo:string, telas:string[], tela?:string}}
 */
export function decidirLeitura({ tabela, mapa, usuario, linhas = [], legado = {} }) {
    const telas = telasDaTabela(mapa, tabela);
    if (!usuario || usuario.codUsu === null || usuario.codUsu === undefined || !Number.isInteger(usuario.codUsu)) {
        return { ok: false, motivo: 'sem-vinculo', telas };
    }
    if (!usuario.ativo) return { ok: false, motivo: 'usuario-inativo', telas };
    if (telas.length === 0) return { ok: false, motivo: 'sem-tela', telas };
    const u = { codUsu: usuario.codUsu, grupos: usuario.grupos ?? [0], linhas, legado };
    for (const t of telas) if (podeNaTela(t, u, 'C')) return { ok: true, motivo: 'tela', telas, tela: t };
    return { ok: false, motivo: 'sem-acesso', telas };
}
