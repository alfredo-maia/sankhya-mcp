// Senha, token e chave guardados no ERP (docs/lgpd.md): não chegam ao agente, mesmo com a máscara de dados
// pessoais desligada. Só o Master desliga, por empresa (features.security.protegerSegredos = false). Nomes conferidos no dicionário do Sankhya.

// DESENHA e RESENHA não são senha; SECRETARIA não é segredo.
const NOME = /(?<!DE|RE)SENHA|(?:^|_)PASS(?:W|WD|WORD)?_?$|PASSWORD|PASSWD|(?:^|_)PWD(?:_|$)|SECRET(?!AR)|API_?KEY|CHAVE_?(?:API|PRIV)|(?:ACCESS|PRIVATE)_?KEY|(?:^|_)(?:SENCLIPIX|INFRECSEN|PWCERTIFICADO|CERTIFICADOPIX|DADOSCERTIFICADO|CERTIFICADO|PJBCRED)$/i;
const TOKEN = /TOKEN(?!S$|IZ|_?TYPE$|_(?:COUNT|FIRST|LAST|TYPE|TEXT|INFO)$|\w*(?:EXPIR|HEADER|CACHE))/i;
// Data, quantidade, endereço ou indicador sobre a senha
const SOBRE = /^(?:DT|DH|DATA|QTD|QTDE|DIAS|SEQ|URL|IND|PERMIT|EXIG|TAM|MIN|MAX)\w*(?:SENHA|TOKEN)|SENHANUNCAEXPIRA$/i;
// INTERNO é a senha em TSIUSU e TSICDI. Usuario_INTERNO vem de ligação; ID_INTERNO e USO_INTERNO são outra coisa.
const INTERNO = /^(?:\w*[a-z]\w*_)?[Ii][Nn][Tt][Ee][Rr][Nn][Oo]$/;

/** O nome do campo é de senha, token ou chave? Vale o nome final: Usuario.INTERNO e INTERNO:ano são INTERNO. */
export function isSecretField(name) {
    const n = String(name ?? '').trim().replace(/:\w+$/, '').split('.').pop();
    if (n.length > 128 || !/^[\w$#]+$/.test(n)) return false; // maior que qualquer nome do Oracle, ou frase
    return INTERNO.test(n) || ((NOME.test(n) || TOKEN.test(n)) && !SOBRE.test(n));
}

const CERTIFICADO = /(?:^|[._])CERTIFICADO$/i;
/** S, N, verdadeiro ou falso num campo desses é indicador (TEM_SENHA). CERTIFICADO curto não é o certificado. */
export function naoEhSegredo(nome, v) {
    if (typeof v === 'boolean' || /^\s*(?:[SN]|true|false)\s*$/i.test(String(v))) return true;
    return CERTIFICADO.test(String(nome)) && String(v).length < 200;
}
/** Apelido que mantém o valor escondido. CERTIFICADO não serve: valor curto nele aparece. */
// O Oracle devolve o apelido em maiúsculas: usuario_interno volta USUARIO_INTERNO, que não é reconhecido.
export const apelidoEsconde = (nome) => isSecretField(nome) && isSecretField(String(nome).toUpperCase()) && !CERTIFICADO.test(nome);

/** Tabelas com senha: SELECT * delas em união ou com as colunas renomeadas não dá para conferir. */
export const TABELA_COM_SEGREDO = /\b(?:TSI(?:USU\w*|CDI|SMTP|CTA|ATH|TAO|ACR|SMS|PSQ|SRH|CSB|CTGT|PAR)|TGF(?:EMP|CERT|PAR|VEN|CTT|CITB|PAF)|TFP(?:FUN|CERT|EQP|INTEGRACAOMS)|TFX(?:PDV|PFE|ECE)|TPPCFG|UDKAUT|UDKMKT|TWUSU|TCSSAG|TGWUTOK|TAFCFG|TGPUSU|TCAEMP|GMCFGCORREIOS|AD_\w*(?:CONF|CFG)\w*)\b/i;

// Um texto sem nenhum destes trechos não tem segredo para esconder.
const PISTA = /SENHA|PASS|PWD|SECRET|TOKEN|KEY|INTERNO|CHAVE|SENCLIPIX|INFRECSEN|CERTIFICADO|PJBCRED/i;
export const temPista = (t) => PISTA.test(t);

// ── Parâmetros do sistema (TSIPAR): o nome está em CHAVE e o valor, em TEXTO ──
const PARAMETRO = /SENHA|PASS(?!INAT)|PWD|SECRET|TOKEN|(?:API|ACCESS|PRIVATE)_?KEY|CHAVE_?(?:API|PRIV)|CERTIFICADO|SINTAUX/i;
/** Sem o nome (linha de total do ROLLUP, por exemplo), o valor pode ser o de uma senha. */
export const parametroSecreto = (chave) => { const nome = chave && typeof chave === 'object' ? chave.$ : chave; return typeof nome !== 'string' || !nome.trim() || PARAMETRO.test(nome); };
export const ehTextoDeParametro = (nome) => /(?:^|[._])TEXTO(?::\w+)?$/i.test(String(nome ?? ''));

const NEGA = /\|\||\b(?:OR|NOT|CONCAT|CASE|SELECT)\b/i;
/** A condição só deixa passar CHAVE igual a nomes escritos por extenso (ou "?")? */
function filtraChave(condicao) {
    if (NEGA.test(condicao.replace(/'[^']*'/g, "''").replace(/\bIS\s{1,20}NOT\s{1,20}NULL\b/gi, ''))) return false;
    return /(?<![\w$#])(?:[A-Za-z_]\w{0,60}\.)?CHAVE\s{0,20}(?:=\s{0,20}(?:'[^']*'|\?)|IN\s{0,20}\(\s{0,20}(?:'[^']*'|\?)(?:\s{0,20},\s{0,20}(?:'[^']*'|\?))*\s{0,20}\))(?=\s*(?:$|\)|AND\b|ORDER\b|GROUP\b|FETCH\b|OFFSET\b|LIMIT\b|;))/i.test(condicao);
}
// {criterioFields: {CHAVE: 'X'}}: CHAVE como filtro, e não na lista de campos
const temChave = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.entries(v).some(([k, x]) => /^CHAVE$/i.test(k) && typeof (x?.$ ?? x) === 'string' && /^[^%]+$/.test(x?.$ ?? x));

const ANTES_DE_COLUNA = new Set([undefined, ',', '(', '.', 'SELECT', 'DISTINCT', 'UNIQUE', 'ALL']);
/**
 * SQL na TSIPAR, já sem comentários e com os textos vazios (''). `linha`: a coluna CHAVE da resposta é mesmo a
 * chave daquele TEXTO. Lê palavra por palavra: o custo é proporcional ao texto.
 */
function sqlDeParametros(sql) {
    if (sql.length > 20_000) return { linha: false, seguro: false };
    let s = sql.replace(/;\s*$/, '');
    // página: SELECT * FROM (SELECT CHAVE, TEXTO ...) WHERE ROWNUM <= 50
    const dentro = /^\s*SELECT\s+\*\s*FROM\s*\((\s*SELECT\b[\s\S]*)\)\s*(?:[A-Za-z]\w{0,60}\s*)?(?:WHERE\s+ROWNUM\s*<=?\s*\d+\s*)?$/i.exec(s)?.[1];
    if (dentro) s = dentro;
    s = s.replace(/\bTOP\s{0,9}\(?\s{0,9}\d{1,9}\s{0,9}\)?/i, ' ');
    const simples = (s.match(/\bSELECT\b/gi) ?? []).length === 1 && !/\b(?:UNION|MINUS|INTERSECT|EXCEPT|OVER)\b/i.test(s);
    const [lista, resto = ''] = s.split(/\bFROM\b/i);
    const [de, onde] = resto.split(/\bWHERE\b/i);
    const junta = /,|\bJOIN\b|\bAPPLY\b/i.test(de);
    const p = lista.toUpperCase().match(/[\w$#]+|[^\s\w$#]/g) ?? [];
    const donos = new Set(); let apelido = false;
    p.forEach((w, i) => {
        if (w !== 'CHAVE' && w !== 'TEXTO') return;
        donos.add(p[i - 1] === '.' ? p[i - 2] : '');
        if (w === 'CHAVE' && !ANTES_DE_COLUNA.has(p[i - 1])) apelido = true;
    });
    return { linha: simples && donos.size <= 1 && !apelido && !(junta && p.includes('*')), seguro: simples && !junta && onde !== undefined && filtraChave(onde) };
}

/**
 * O pedido lê parâmetros? null | {seguro, linha}. `seguro`: só traz parâmetros citados pelo nome, e nenhum é
 * de senha. Sem isso, TEXTO só aparece na linha que traz junto uma CHAVE comum (`linha`).
 */
export function leParametros(name, textos, limpar, args = null) {
    if (name !== 'mge_pref_ler' && !textos.some((t) => /\bTSIPAR\b|\bParametroSistema\b/i.test(t))) return null;
    const secreto = textos.some((t) => PARAMETRO.test(t));
    if (name === 'mge_pref_ler') return { seguro: !secreto, linha: true };
    const { criterioFields, criteriaExpression, filtroPersonalizado } = args ?? {};
    if (criterioFields || criteriaExpression) { // ferramentas crud: o filtro é uma condição, não um SQL
        const cond = typeof criteriaExpression === 'string' && criteriaExpression.length < 20_000 && filtraChave(limpar(criteriaExpression));
        return { seguro: !secreto && !filtroPersonalizado && (temChave(criterioFields) || cond), linha: true };
    }
    const sqls = textos.filter((t) => /\bSELECT\b/i.test(t) && /\bFROM\b/i.test(t)).map((t) => sqlDeParametros(limpar(t)));
    if (sqls.length) return { seguro: !secreto && sqls.every((x) => x.seguro), linha: sqls.every((x) => x.linha) };
    return { seguro: false, linha: true };
}
