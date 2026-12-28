// Senha, token e chave guardados no ERP (docs/lgpd.md): nunca chegam ao agente, em nenhuma empresa, mesmo
// com a máscara de dados pessoais desligada. Nomes conferidos no dicionário do Sankhya.

// DESENHA e RESENHA não são senha; SECRETARIA não é segredo.
const NOME = /(?<!DE|RE)SENHA|(?:^|_)PASS(?:W|WD|WORD)?_?$|PASSWORD|PASSWD|(?:^|_)PWD(?:_|$)|SECRET(?!AR)|API_?KEY|CHAVE_?(?:API|PRIV)|(?:ACCESS|PRIVATE)_?KEY|(?:^|_)(?:SENCLIPIX|INFRECSEN|PWCERTIFICADO|CERTIFICADOPIX|DADOSCERTIFICADO|CERTIFICADO|PJBCRED)$/i;
const TOKEN = /TOKEN(?!S$|_(?:COUNT|FIRST|LAST|TYPE|TEXT|INFO)$|\w*(?:EXPIR|HEADER|CACHE))/i;
// Data, quantidade, endereço ou indicador sobre a senha
const SOBRE = /^(?:DT|DH|DATA|QTD|QTDE|DIAS|SEQ|URL|IND|PERMIT|EXIG|TAMMIN)\w*(?:SENHA|TOKEN)|SENHANUNCAEXPIRA$/i;
// INTERNO é a senha em TSIUSU e TSICDI. Usuario_INTERNO vem de ligação; ID_INTERNO e USO_INTERNO são outra coisa.
const INTERNO = /^(?:\w*[a-z]\w*_)?(?:INTERNO|interno)$/;

/** O nome do campo é de senha, token ou chave? Vale o nome final: Usuario.INTERNO é INTERNO. */
export function isSecretField(name) {
    const n = String(name ?? '').trim().split('.').pop();
    if (!n || n.length > 128) return false; // maior que qualquer nome do Oracle
    return INTERNO.test(n) || ((NOME.test(n) || TOKEN.test(n)) && !SOBRE.test(n));
}

/** S, N, verdadeiro ou falso num campo desses é indicador (TEM_SENHA). CERTIFICADO curto não é o certificado. */
export function naoEhSegredo(nome, v) {
    if (typeof v === 'boolean' || /^\s*(?:[SN]|true|false)\s*$/i.test(String(v))) return true;
    return /(?:^|[._])CERTIFICADO$/i.test(String(nome)) && String(v).length < 200;
}

/** Tabelas com senha: SELECT * delas em união ou com as colunas renomeadas não dá para conferir. */
export const TABELA_COM_SEGREDO = /\b(?:TSI(?:USU\w*|CDI|SMTP|CTA|ATH|TAO|ACR|SMS|PSQ|SRH|CSB|CTGT|PAR)|TGF(?:EMP|CERT|PAR|VEN|CTT|CITB|PAF)|TFP(?:FUN|CERT|EQP|INTEGRACAOMS)|TFX(?:PDV|PFE|ECE)|TPPCFG|UDKAUT|UDKMKT|TWUSU|TCSSAG|TGWUTOK|TAFCFG|TGPUSU|TCAEMP|GMCFGCORREIOS|AD_\w*(?:CONF|CFG)\w*)\b/i;

// Um texto sem nenhum destes trechos não tem segredo para esconder.
const PISTA = /SENHA|PASS|PWD|SECRET|TOKEN|KEY|INTERNO|CHAVE|SENCLIPIX|INFRECSEN|CERTIFICADO|PJBCRED/i;
export const temPista = (t) => PISTA.test(t);

// ── Parâmetros do sistema (TSIPAR): o nome está em CHAVE e o valor, em TEXTO ──
const PARAMETRO = /SENHA|PASS(?!INAT)|PWD|SECRET|TOKEN|API_?KEY|SINTAUX/i;
export const parametroSecreto = (chave) => PARAMETRO.test(String(chave?.$ ?? chave ?? ''));
export const ehTextoDeParametro = (nome) => /(?:^|[._])TEXTO$/i.test(String(nome ?? ''));

// {criterioFields: {CHAVE: 'X'}}: CHAVE como filtro, e não na lista de campos
const temChave = (v) => !!v && typeof v === 'object' && Object.entries(v).some(([k, x]) => (/^CHAVE$/i.test(k) && !Array.isArray(v)) || temChave(x));

/**
 * O pedido lê parâmetros? null | {seguro}: `seguro` quando filtra a CHAVE por nomes que não são de senha.
 * Sem isso, TEXTO só aparece na linha que traz junto uma CHAVE comum.
 */
export function leParametros(name, textos, args = null) {
    if (name !== 'mge_pref_ler' && !textos.some((t) => /\bTSIPAR\b|\bParametroSistema\b/i.test(t))) return null;
    const filtra = name === 'mge_pref_ler' || temChave(args) || textos.some((t) => /\bCHAVE\b\s{0,20}\)?\s{0,20}(?:=|IN\b)/i.test(t));
    return { seguro: filtra && !textos.some((t) => PARAMETRO.test(t)) };
}
