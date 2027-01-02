// Mascaramento de dados pessoais (LGPD) no resultado das ferramentas: sempre no canal WhatsApp e, por
// opção da empresa, nos demais agentes (core/protecao-dados.js).
//
// Duas camadas:
//   1. por NOME de campo (CPF/CNPJ, inscrição, RG, e-mail, telefone, endereço, CEP,
//      nascimento, filiação, PIS/CTPS/CNH, salário), em XML do Sankhya (<CGC_CPF>...,
//      <Parceiro_CGC_CPF>..., metadata + <f0>...), em atributos e em JSON (chaves,
//      fieldsMetadata + rows);
//   2. por PADRÃO no texto que sobrar: e-mail, CPF/CNPJ formatados, telefone formatado e
//      números de 11/14 dígitos que sejam CPF/CNPJ válidos (dígito verificador).
// O valor vira MASK; campo vazio continua vazio.

import { ehCidDaFolha, ehValorDeFolha } from './folha.js';
import { ehTextoDeParametro, isSecretField, naoEhSegredo, parametroSecreto, temPista } from './segredos.js';
import { EH_NOME, cabecalhosDoObjeto, leitorDeNome, nomeDoCampo } from './cabecalhos.js';
import { mascararJsonNoTexto } from './json-no-texto.js';
import { EH_CABECALHO, NOME_DO_PAR, VALOR_DO_PAR, listasNoXml, mascararXml, separar, separarNomes } from './xml-mascara.js';

export const MASK = '[protegido]';
export const BLOQUEADO = '[bloqueado]';

const PERSONAL = /(?:^|_)(?:CGC_?CPF|CPF\w*|NOVOCPF|CNPJ\w*|IDENTINSCESTAD|IDENTIDADE|INSCEST\w*|RG|EMAIL\w*|TELEFONE\w*|TEL\d*|WHATSAPP\w*|FONE\w*|CELULAR\w*|FAX\w*|CEP(?:ENTREGA|\w*TRAB\w*|RECEB|INSTENS|BRASIL)?|ENDERECO\w*|NOMEEND|NUMEND|COMPLEMENTO|DTNASC\w*|NOMEMAE|NOMEPAI|NM(?:MAE|PAI)\w*|PIS\w*|NUMPIS|(?:NRO?|NUM|SERIE|UF)?CTPS\w*|NIS(?:TRAB|MED|RESP)?|NIT(?:TRAB)?|NUMCPF\w*|DIRFCPF\w*|(?:CGC|IDENT|PPR|PPV|NMERODOCNPJ)CPF(?:CNPJ|CED|EMP|SAC|TRF)?|IDENTCPFCNPJ|TITELEITORAL|NRORESERVISTA|NRORIC|RNE|NROCERTCIVIL|(?:NRO|NRREG)?CNH\w*|NROPASSAPORTE|CHAVEPIX)$/i;
// Salário com os nomes da folha (SALBASE, VLRSALARIO, SALLIQ). SALDO e SALDOANT não são salário; SALANT só é na folha (core/folha.js).
const SALARIO = /(?:^|_)(?:(?:VLR|VL|VR|MAIOR|MENOR|COMP)?SAL(?:ARIO|BASE(?!ICMS|IPI|PIS|COFINS|ST$)|BRUTO|LIQ|NOVO|HORA|PROFESSOR|AJUSTADO|CALCULADO)\w*|SAL|VLRSALDOSALARIO|PENSAOSAL\w*|PENSALIM|RENDAMENSAL)$/i;

/**
 * Vale o nome final: Parceiro.TELEFONE e DTNASC:ano (resumo do crud) são TELEFONE e DTNASC.
 * `quais`: o que ainda é escondido desta pessoa: true (tudo), 'cadastro' (contato e documento) ou 'folha' (salário).
 */
export function isPersonalField(name, daFolha = false, quais = true) {
    const n = String(name ?? '');
    if (n.length > 256) return false; // maior que qualquer nome do Oracle; a expressão seria lenta
    const campo = n.trim().replace(/:(?:dia|mes|ano)$/i, '').split('.').pop();
    return ((quais !== 'folha' && PERSONAL.test(campo)) || (quais !== 'cadastro' && (SALARIO.test(campo) || ehValorDeFolha(campo, daFolha)))) && !IMPOSTO.test(campo);
}

// VLR_PIS e PISCOFINS são imposto, não o número do trabalhador
const IMPOSTO = /^(?:(?:VLR|VL|VALOR|ALIQ|BASE|BC|PERC|CST|TOT|TOTAL|SOMA|QUANT)\w*_PIS(?:_(?!FUNC|TRAB|NIT)\w+)?|PIS_?COFINS|PISCOFMP540|PIS(?:ST)?PROP\w*|PIS_(?:IMP|ST|RET|SUSP))$/i;
const DECIMAL = /^\s*-?(?:\d+|\d{1,3}(?:[.,]\d{3})+)[.,]\d+\s*$/;
/**
 * A coluna PIS pode ser o imposto (1650.5) ou o número do trabalhador (11 dígitos; menos, se perdeu os
 * zeros da frente). Só passa o que é claramente valor: decimal ou número curto. O resto é escondido.
 */
function ehImposto(nome, v) {
    if (!/(?:^|[._])PIS\w*$/i.test(String(nome ?? '')) || typeof v === 'object') return false;
    const t = String(v);
    // 12056412540.0: o número do trabalhador, que o ERP devolveu como decimal
    if (/^\s*[\d.,]{9,}[.,]0+\s*$/.test(t) && digits(t.replace(/[.,]0+\s*$/, '')).length >= 9) return false;
    return t.length < 40 && (DECIMAL.test(t) || /^\s*-?\d{1,8}\s*$/.test(t));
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

// o olhar para trás evita recomeçar em cada letra de um trecho longo (custo quadrático)
const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// `\b` não serve de limite: o sublinhado conta como letra, e _11.222.333/0001-82 passaria.
const CPF_FMT = /(?<!\d)\d{3}\.\d{3}\.\d{3}-\d{2}(?!\d)/g;
const CNPJ_FMT = /(?<!\d)\d{2}[^\dA-Za-z]{0,3}\d{3}[^\dA-Za-z]{0,3}\d{3}[^\dA-Za-z]{0,3}\d{4}[^\dA-Za-z]{0,3}\d{2}(?!\d)/g;
// 14 dígitos com algum sinal no meio, salvo data com hora (20270102 123045) e valor com centavos (123456789012.34)
const ehCnpjEscrito = (m) => !/^(?:\d{14}|\d{12}[.,]\d{2}|(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:[0-2]\d|3[01])[^\d/]{1,3}(?:[01]\d|2[0-3])[0-5]\d[0-5]\d)$/.test(m);
const PHONE_FMT = /(?:(?<!\d)\+?55\s?\(?|\(|(?<![\dA-Za-z]))[1-9][1-9]\)?\s?9?\d{4}-\d{4}(?!\d)/g;
// Qualquer pontuação em volta ou no meio; o dígito verificador separa CPF de outro número. Só a fração
// (0.52998224725) fica de fora: em "1.529-982-247-25" o ponto é do marcador, e não decimal.
const CPF_SOLTO = /(?<!\d)\d{3}[^\dA-Za-z]{0,3}\d{3}[^\dA-Za-z]{0,3}\d{3}[^\dA-Za-z]{0,3}\d{2}(?!\d)/g;
const ehCpfSolto = (m, i, texto) => validCpf(digits(m)) && !(m.length === 11 && /(?:^|\D)0\.$/.test(texto.slice(Math.max(0, i - 3), i)));
const CNPJ_SOLTO = /(?<!\d|\d\.)\d{14}(?!\d|\.\d)/g;

const CNPJ_INTEIRO = new RegExp(`^\\s*${CNPJ_FMT.source}\\s*$`);
/** CNPJ é dado de empresa e aparece para todos; CGC_CPF guarda os dois documentos, e o CPF continua escondido. */
const ehCnpj = (nome, v) => /(?:CGC|CNPJ|CPF)/i.test(String(nome ?? '').split('.').pop()) && (/^\s*[\d./-]{12,18}\s*$/.test(String(v)) || CNPJ_INTEIRO.test(String(v))) && digits(String(v)).length >= 12 && validCnpj(digits(String(v)).padStart(14, '0'));

/** Padrões pessoais num texto livre. */
export function maskPatterns(text) {
    return String(text)
        .replace(EMAIL, MASK)
        .replace(CNPJ_FMT, (m) => (!ehCnpjEscrito(m) || validCnpj(digits(m)) ? m : MASK))
        .replace(CPF_FMT, MASK)
        .replace(PHONE_FMT, MASK)
        .replace(CPF_SOLTO, (m, i, texto) => (ehCpfSolto(m, i, texto) ? MASK : m));
}

// Só na mensagem de erro: ali não há nome de coluna, e o número pode ser telefone, com ou sem DDD, zero e operadora.
const FONE_SOLTO = /(?<!\d|ORA-)(?:\+?55S)?\(?(?:0(?:xx|\d{0,2})S)?(?:[1-9][1-9]S)?(?:9S\d{4}|[2-9]\d{3})S\d{4}(?!\d)/.source.replaceAll('S', '[^\\dA-Za-z]{0,3}');
// oito dígitos: com sinal no meio (3212 - 3456), e não lista (4521, 3344) nem período de anos (2025-2026); juntos, são nota ou código
const ehFoneSolto = (m) => digits(m).length !== 8 || (/\d{4}[^\d,;]+\d{4}$/.test(m) && !/(?:19|20)\d{2}\D+(?:19|20)\d{2}$/.test(m));
export const maskErro = (r) => ({ ...r, content: r.content?.map((c) => (typeof c?.text === 'string' ? { ...c, text: c.text.replace(new RegExp(FONE_SOLTO, 'gi'), (m) => (ehFoneSolto(m) ? MASK : m)) } : c)) });

// Regra: `campo(nome)` diz o texto que entra no lugar do valor (ou null); `padroes` liga a 2ª camada.
const PESSOAL = { campo: (n) => (isSecretField(n) || isPersonalField(n) ? MASK : null), padroes: true };

/**
 * Regra para as opções da empresa. Campo sensível tem prioridade sobre o pessoal.
 * `daFolha`: a consulta é à folha, e nomes comuns como VALOR contam (core/folha.js).
 * Senha, token e chave (core/segredos.js) valem, salvo `segredos: false`; `parametros`: a consulta é à TSIPAR.
 * `listas` (serviço genérico): campos pedidos, para a resposta que traz só a posição ([["1","1132654321"]]).
 */
export function regraDe({ mascarar, bloquear, segredos = true }, listas = null, daFolha = false, parametros = null) {
    const segredo = (n) => (segredos && isSecretField(n)) || (parametros?.seguro === false && ehTextoDeParametro(n));
    const campo = (n) => (segredo(n) ? MASK : bloquear && isSensitiveField(n, daFolha) ? BLOQUEADO : mascarar && isPersonalField(n, daFolha, mascarar) ? MASK : null);
    // linha da TSIPAR com a CHAVE junto: ela diz se o TEXTO é senha
    const daLinha = parametros?.linha ? (chave) => regraDe({ mascarar, bloquear, segredos }, listas, daFolha, { seguro: !parametroSecreto(chave) }) : null;
    return { campo, segredo, nadaPassa: listas?.length === 0, padroes: !!mascarar && mascarar !== 'folha', listas, padrao: mascarar || !bloquear ? MASK : BLOQUEADO, daLinha };
}

const trocar = (v, marca, nome) => (v === null || v === undefined || v === '' || (marca === MASK && (ehImposto(nome, v) || (!isSecretField(nome) && ehCnpj(nome, v)) || (isSecretField(nome) && naoEhSegredo(nome, v)))) ? v : marca);

function trocarTudo(v, marca, nome, regra) {
    if (Array.isArray(v)) return v.map((x) => trocarTudo(x, marca, nome, regra));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trocarTudo(x, marca, nome, regra)]));
    // CERTIFICADO: '529.982.247-25' não é certificado, mas ainda pode ser CPF
    return v !== null && v !== undefined && isSecretField(nome) && naoEhSegredo(nome, v) ? maskJson(v, regra) : trocar(v, marca, nome);
}

/** Linha sem nome de coluna: usa a lista pedida do mesmo tamanho; sem lista, nada passa. */
function linhaPosicional(row, regra) {
    const listas = regra.listas.filter((l) => l.length === row.length);
    if (!listas.length) return trocarTudo(row, regra.padrao, null, regra);
    listas.push(...(regra.palpites ?? []).filter((l) => l.length === row.length));
    return row.map((c, i) => {
        const nomes = listas.map((l) => l[i]); const nome = nomes.find((n) => regra.campo(n));
        if (!nome && regra.nadaPassa && !nomes.some(Boolean)) return trocarTudo(c, regra.padrao, null, regra);
        return nome ? trocarTudo(c, regra.campo(nome), nome, regra) : maskJson(c, regra);
    });
}

const NOMES = NOME_DO_PAR.join('|'); const VALORES = VALOR_DO_PAR.join('|'); const EH_VALOR = new Set([...VALOR_DO_PAR, '$']);
// em texto cortado, até 200 caracteres do mesmo objeto podem separar o nome do valor
const VALOR_JSON = String.raw`"(?:[^"\\]|\\.)*"|\\"[^"\\]*\\"|-?\d[\d.eE+-]*`;
const PAR_NO_TEXTO = new RegExp(String.raw`(\\?"(?:${NOMES})\\?"\s*:\s*\\?"([\w$.]{1,128})\\?"\s*,[^{}]{0,200}?\\?"(?:${VALORES})\\?"\s*:\s*)(${VALOR_JSON})`, 'gi');
const PAR_INVERTIDO = new RegExp(String.raw`(\\?"(?:${VALORES})\\?"\s*:\s*)(${VALOR_JSON})(?=\s*,[^{}]{0,200}?\\?"(?:${NOMES})\\?"\s*:\s*\\?"([\w$.]{1,128})\\?")`, 'gi');

/** Resposta f0, f1... sem os nomes: vale a lista pedida; sem lista reconhecida, nada passa. */
const nomeNaPosicao = (regra, i) => (regra.listas.length ? [...regra.listas, ...(regra.palpites ?? [])].map((l) => l[i]).find((n) => n && regra.campo(n)) : null);

const IDENTIFICADOR = /^[A-Za-z_][\w$.]{0,127}$/;

/**
 * Cabeçalhos que vêm na própria resposta ({columns: ['CODUSU', 'SENHA'], rows: [[7, 'v']]}), em qualquer ordem e lugar.
 * Somam-se às listas pedidas: a posição protegida em qualquer uma delas é escondida. A primeira linha só de nomes também
 * é cabeçalho, salvo se o objeto dela já declara um do mesmo tamanho: aí é dado (uma coluna TIPO pode valer 'INTERNO').
 */
function comCabecalhos(v, regra, listasEmTexto = []) {
    const nomeDe = leitorDeNome(regra.campo);
    // pedido com segredo e sem lista reconhecida: em JSON, só o cabeçalho da própria tabela libera (cabecalhoLocal)
    const soEsconde = regra.nadaPassa && v !== null;
    const achados = new Map(); const palpites = new Map(); const nomesDe = (x) => (typeof x === 'string' ? (x.length < 20_000 ? separarNomes(x) : []) : Array.isArray(x) && x.length <= 500 ? x.map(nomeDe) : []);
    const soNomes = (nomes) => nomes.length > 0 && nomes.length <= 500 && nomes.every((n) => IDENTIFICADOR.test(n));
    const guardar = (nomes, onde = soEsconde ? palpites : achados) => { if (nomes.length <= 500 && nomes.some((n) => regra.campo(n))) onde.set(nomes.join(','), nomes); };
    // cabeçalho declarado pode ter coluna sem nome ({columns: [null, 'SENHA']}): a posição das outras continua valendo
    const declarar = (nomes) => { if (nomes.some((n) => IDENTIFICADOR.test(n))) guardar(nomes); };
    // `tamanhos`: dos cabeçalhos declarados nos objetos que contêm x
    (function andar(x, chave, tamanhos) {
        if (typeof x === 'string') { if (EH_CABECALHO.test(chave)) declarar(nomesDe(x)); return; }
        if (!x || typeof x !== 'object') return;
        if (Array.isArray(x)) {
            if (x.length <= 500) {
                const nomes = x.map(nomeDe);
                if (EH_CABECALHO.test(chave)) declarar(nomes);
                else if (x[0] && typeof x[0] === 'object' && !Array.isArray(x[0]) && soNomes(nomes)) guardar(nomes);
            }
            // os nomes podem vir depois de um título e ter coluna em branco
            for (const y of x.slice(0, 3)) {
                const linha = Array.isArray(y) ? y : y && typeof y === 'object' ? Object.keys(y).filter((k) => /^f\d{1,3}$/i.test(k)).reduce((l, k) => { l[Number(k.slice(1))] = y[k]; return l; }, []) : [];
                if (!linha.length || linha.length > 500 || tamanhos.includes(linha.length)) continue;
                const nomes = Array.from(linha, nomeDe);
                // basta citar um campo protegido: os outros nomes podem ter acento, espaço ou faltar
                guardar(nomes);
            }
            for (const y of x) if (y && typeof y === 'object') andar(y, chave, tamanhos);
            return;
        }
        const daqui = [...Object.entries(x).filter(([k]) => EH_CABECALHO.test(k)).map(([, y]) => y), x.metadata?.fields?.field].filter((y) => y !== undefined).map((y) => nomesDe(y).length);
        const herdados = Object.keys(x).some((k) => /^f\d+$/i.test(k)) ? [] : tamanhos; // dentro de uma linha é outra tabela
        for (const [k, y] of Object.entries(x)) andar(y, k, [...herdados, ...daqui]);
    }(v, '', []));
    for (const x of listasEmTexto) guardar(separarNomes(x));
    if (!achados.size && !palpites.size) return regra;
    const listas = Object.assign([...(regra.listas ?? []), ...achados.values()], { segredo: regra.listas?.segredo });
    const extra = { listas, palpites: [...(regra.palpites ?? []), ...palpites.values()], daResposta: [...(regra.daResposta ?? []), ...achados.values()] };
    return comExtra(regra, extra);
}
const comExtra = (regra, extra) => ({ ...regra, ...extra, daLinha: regra.daLinha && ((chave) => ({ ...regra.daLinha(chave), ...extra })) });

/** Cabeçalho declarado no próprio objeto: vale para o que está dentro dele, e não para a tabela ao lado. */
function cabecalhoLocal(v, regra) {
    const listas = cabecalhosDoObjeto(v, leitorDeNome(regra.campo));
    return listas.length ? comExtra(regra, { listas: Object.assign(listas, { segredo: true }) }) : regra;
}

/** Nome dado pelo cabeçalho; se não é protegido, basta outro cabeçalho da resposta proteger a posição. */
const daPosicao = (regra, nome, i) => (nome && !regra.campo(nome) && [...(regra.daResposta ?? []), ...(regra.palpites ?? [])].map((l) => l[i]).find((n) => n && regra.campo(n))) || nome;

/** Objeto que diz de que campo é o valor: {CODUSU: 7}, {f0: 7} ou {nome, valor}. */
const ehLinha = (x, listas) => !!x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).some((k) => /^f\d+$/i.test(k) || EH_NOME.has(k.toLowerCase())
    || isSecretField(k) || listas.some((l) => l.some((n) => n.split('.').pop().toUpperCase() === k.toUpperCase())));

// só em minúsculas: TIPO é nome de coluna, `type` descreve o valor
const DESCREVE = /^(?:type|tipo|scale|precision|format|nullable)$/;

/** Valor sem nome, simples ou embrulhado: 7, {$: 7}, {type: 'S', value: 7}, [7]. */
function ehCelula(x, listas) {
    if (x === null || typeof x !== 'object') return true;
    if (Array.isArray(x)) return x.every((y) => ehCelula(y, listas));
    const chaves = Object.keys(x);
    return !ehLinha(x, listas) && (!chaves.length || chaves.some((k) => EH_VALOR.has(k.toLowerCase()) || DESCREVE.test(k)));
}

/**
 * Linha solta, sem nomes: ["7", "v"]. Lista comum (avisos, códigos) só some se o pedido cita um segredo.
 * Basta uma célula para os objetos ao lado também serem células, com qualquer embrulho.
 */
function ehLinhaSolta(v, listas) {
    if (!listas || !v.length || v.every(Array.isArray)) return false;
    const cabe = listas.some((l) => l.length === v.length);
    if (!listas.segredo && !cabe) return false;
    return v.some((x) => ehCelula(x, listas)) || (cabe && !v.some((x) => ehLinha(x, listas)));
}

// `nomes`: campos do JSON posicional do Sankhya (metadata.fields.field → f0, f1...)
function maskJson(v, regra, nomes = null) {
    if (typeof v === 'string') return maskTexto(v, regra);
    if (typeof v === 'number') return regra.padroes && Number.isInteger(v) && maskPatterns(v) === MASK ? MASK : v;
    if (Array.isArray(v) && ehLinhaSolta(v, regra.listas)) {
        const pos = linhaPosicional(v, regra);
        return v.map((x, i) => (ehLinha(x, regra.listas) ? maskJson(x, regra, nomes) : pos[i]));
    }
    if (Array.isArray(v)) return v.map((x) => (regra.listas && Array.isArray(x) ? linhaPosicional(x, regra) : maskJson(x, regra, nomes)));
    if (!v || typeof v !== 'object') return v;
    if (regra.nadaPassa) regra = cabecalhoLocal(v, regra);
    if (regra.daLinha && v.CHAVE !== undefined && v.TEXTO !== undefined) regra = regra.daLinha(v.CHAVE);
    // DbExplorer: fieldsMetadata + rows (posicional)
    const colunas = Array.isArray(v.fieldsMetadata) ? v.fieldsMetadata.map(leitorDeNome(regra.campo)) : null;
    const meta = v.metadata?.fields?.field;
    const pos = meta ? [meta].flat().map(leitorDeNome(regra.campo)) : cabecalhosDoObjeto(v, leitorDeNome(regra.campo)).length ? null : nomes; // detalhe com cabeçalho próprio não usa o de fora
    // {name: 'TELEFONE', value: '...'}
    const par = Object.keys(v).filter((k) => EH_NOME.has(k.toLowerCase())).map((k) => leitorDeNome(regra.campo)(v[k])).find((n) => n && regra.campo(n));
    const out = {};
    for (const [k, x] of Object.entries(v)) {
        const f = (pos || regra.listas) && /^f(\d+)$/i.exec(k);
        if (f && !pos?.[Number(f[1])] && regra.listas && (regra.nadaPassa ? !regra.listas.some((l) => l[Number(f[1])]) : !regra.listas.length)) { out[k] = trocarTudo(x, regra.padrao, null, regra); continue; }
        const nome = f ? daPosicao(regra, pos?.[Number(f[1])], Number(f[1])) || (regra.listas ? nomeNaPosicao(regra, Number(f[1])) : k) : par && EH_VALOR.has(k.toLowerCase()) ? par : k;
        const marca = regra.campo(nome);
        if (marca) out[k] = trocarTudo(x, marca, nome, regra);
        else if (k === 'rows' && colunas && Array.isArray(x)) {
            const iChave = regra.daLinha ? colunas.findIndex((c) => /^CHAVE$/i.test(c)) : -1;
            out[k] = x.map((row) => {
                if (!Array.isArray(row)) return maskJson(row, regra);
                const r = iChave < 0 ? regra : regra.daLinha(row[iChave]);
                // coluna sem nome no cabeçalho: vale a posição pedida
                const semNome = r.listas && row.some((c, i) => !colunas[i]) ? linhaPosicional(row, r) : null;
                return row.map((c, i) => (semNome && !colunas[i] ? semNome[i] : r.campo(colunas[i]) ? trocarTudo(c, r.campo(colunas[i]), colunas[i], r) : maskJson(c, r)));
            });
        } else out[k] = maskJson(x, regra, pos);
    }
    return out;
}

const semCdata = (body) => { const t = body.trim(); return t.startsWith('<![CDATA[') && t.endsWith(']]>') ? t.slice(9, -3).trim() : t; };

const maskDocumento = (v, regra) => maskJson(v, comCabecalhos(v, regra));

function maskXml(xml, regra, fundo = 0) {
    const daqui = regra;
    let s = mascararJsonNoTexto(xml, (v) => maskDocumento(v, regra));
    const partes = s.includes('<') ? separar(s) : []; // lido uma vez só
    if (/f\d/i.test(s)) regra = comCabecalhos(null, regra, listasNoXml(partes));
    const troca = (nome, body) => {
        const marca = regra.campo(nome); const valor = marca && semCdata(body);
        return valor ? trocar(valor, marca, nome) === valor ? null : marca : null;
    };
    s = mascararXml(s, partes, regra, troca, nomeNaPosicao, (x) => (fundo ? x : maskXml(x, daqui, 1)));
    // atributo com o nome do campo
    s = s.replace(/(?<![\w$])([A-Za-z_][\w$]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, (m, attr, dupla, simples) => {
        const marca = troca(attr, dupla ?? simples);
        return marca ? `${attr}=${dupla === undefined ? `'${marca}'` : `"${marca}"`}` : m;
    });
    // JSON no meio do texto, inteiro ou cortado (mensagem de erro)
    s = s.replace(/(\\?")([A-Za-z_][\w$.]{0,127})\1(\s*:\s*(?:\{\s*\\?"\$\\?"\s*:\s*)?)("(?:[^"\\]|\\.)*"|\\"[^"\\]*\\"|-?\d[\d.eE+-]*)/g, (m, asp, nome, meio, valor) => {
        const marca = troca(nome, valor.replace(/\\?"/g, ''));
        return marca ? `${asp}${nome}${asp}${meio}${asp}${marca}${asp}` : m;
    });
    // {"campo":"SENHA","valor":"v"} no meio do texto
    const noPar = (m, antes, nome, valor) => {
        const marca = troca(nome, valor.replace(/\\?"/g, '')); const asp = valor.startsWith('\\"') ? '\\"' : '"';
        return marca ? `${antes}${asp}${marca}${asp}` : m;
    };
    s = s.replace(PAR_NO_TEXTO, noPar).replace(PAR_INVERTIDO, (m, antes, valor, nome) => noPar(m, antes, nome, valor));
    return regra.padroes ? maskPatterns(s) : s;
}

/** Texto dentro de JSON: pode ser XML ou outro JSON (serviço genérico). Sem nada a esconder, volta igual. */
function maskTexto(t, regra) {
    if (/^\s*[{[]/.test(t)) {
        try {
            const v = JSON.parse(t); const m = JSON.stringify(maskDocumento(v, regra));
            return m === JSON.stringify(v) ? t : m;
        } catch { /* texto comum */ }
    }
    return maskXml(t, regra);
}

/** Mascara um texto de resultado (JSON, XML do Sankhya ou texto livre). */
export function maskText(text, regra = PESSOAL) {
    const t = String(text ?? '');
    if (/^\s*[{["]/.test(t)) {
        try {
            return JSON.stringify(maskDocumento(JSON.parse(t), regra), null, 2);
        } catch { /* não é JSON: segue como texto */ }
    }
    return maskXml(t, regra);
}

/** Mascara o resultado MCP ({content:[{type:'text',text}]}); outros tipos de conteúdo saem. */
export function maskResult(result, regra = PESSOAL) {
    if (!result || !Array.isArray(result.content)) return result;
    const { structuredContent, ...rest } = result; // cópia estruturada sairia sem máscara
    return {
        ...rest,
        content: result.content
            .filter((c) => c?.type === 'text')
            .map((c) => ({ ...c, text: maskText(c.text, regra) })),
    };
}

/** Empresa sem proteção ligada: esconde só senha, token e chave. Sem nenhum, a resposta volta igual. */
export function maskSegredos(result, listas, parametros) {
    if (!Array.isArray(result?.content)) return result;
    const regraBase = regraDe({}, listas, false, parametros);
    const regra = { ...regraBase, listas }; const nada = { campo: () => null, padroes: false };
    let mudou = false;
    const content = result.content.map((c) => {
        if (c?.type !== 'text' || !(listas || parametros || temPista(c.text))) return c;
        const text = maskText(c.text, regra);
        if (text === maskText(c.text, nada)) return c;
        mudou = true; return { ...c, text };
    });
    const copia = result.structuredContent && JSON.stringify(result.structuredContent);
    if (!mudou && !(copia && temPista(copia) && maskText(copia, regra) !== maskText(copia, nada))) return result;
    const { structuredContent, ...rest } = result; // cópia estruturada sairia com a senha
    return { ...rest, content };
}

// ── Medição (features.security.dadosPessoais = 'observar') ──
// Conta o que chega à IA, por categoria. Só números saem daqui: nunca nome de campo nem valor.

const COMUNS = [
    ['CPF_CNPJ', /(?:^|_)(?:CGC_?CPF|NOVOCPF|CPF\w*|CNPJ\w*)$/i],
    ['NOME', /(?:^|_)(?:NOMEPARC|RAZAOSOCIAL|NOMECONTATO|NOMEFUNC|NOMEUSU|NOMEUSUCPLT)$/i],
    ['EMAIL', /(?:^|_)EMAIL\w*$/i],
    ['TELEFONE', /(?:^|_)(?:TELEFONE\w*|TEL\d*|FONE\w*|CELULAR\w*|FAX\w*)$/i],
    ['ENDERECO', /(?:^|_)(?:CEP(?:ENTREGA|\w*TRAB\w*|RECEB|INSTENS|BRASIL)?|ENDERECO\w*|NOMEEND|NUMEND|COMPLEMENTO)$/i],
    ['SALARIO', { test: (n) => SALARIO.test(n) || ehValorDeFolha(n) }],
];
// Art. 5º, II, da LGPD. Radicais genéricos: o dicionário de cada cliente precisa ser conferido.
const SENSIVEIS = [
    ['SAUDE', /(?:^|_)(?:CID10|CODCID10|PCD)$|ATESTAD|DOENCA|DEFICIEN|GESTANT|MATERNIDADE|TIPOSANG|TPSANG|AFAST(?!ADOR)|EXAME(?!QUALID)|(?:^|_)RESASO$|TIPACIDENTE|MOLESTIA|MOLEGRAVE|LESAO|GRAVIDA|IDENTIDADEGENERO|SEXUAL|(?:^|_)(?:NOME|NM)SOCIAL$/i], // saúde ou vida sexual
    ['SINDICATO', /SINDICA|SIND$|SIND(?:IC(?!O)|CAT|TRAB|PATRONAL)/i],
    ['RACA_ETNIA', /(?:^|_)(?:(?:COD)?RACA|RACACOR|RACAETNIA|RACAFUNCIONARIO|CORRACA|ETNIA)$/i],
    ['RELIGIAO', /RELIGIAO/i],
    ['BIOMETRIA', /BIOM(?:ETR|DIG)/i],
    ['POLITICA', /PARTIDOPOLIT|OPINIAOPOLIT/i],
];
const MAX_MEDIDO = 2_000_000; // texto e XML: conta o começo
const MAX_JSON = 8_000_000; // JSON cortado perde o nome dos campos: é lido inteiro até aqui
// Expressões próprias da medição: custo proporcional ao texto, mesmo com milhares de caracteres sem quebra
// (binário em hexadecimal). A medição roda na linha de execução do gateway, que atende todas as empresas.
const M_EMAIL = /(?<![\w.%+-])[\w.%+-]{1,64}@[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,}/g;
const M_CAMPOS = /<field\b[^<>]*?\bname\s*=\s*"([^"]*)"/gi;
const M_ELEMENTO = /<([A-Za-z_][\w$]*)(?:\s[^<>]*)?>(<!\[CDATA\[(?:(?!<!\[CDATA\[)[\s\S])*?\]\]>|[^<]*)<\/\1>/g;
const M_ATRIBUTO = /(?<![\w$])([A-Za-z_][\w$]*)\s*=\s*"([^"]*)"/g;

/** Campo de dado sensível (art. 5º, II), pelo nome final: Funcionario.CODSIND e CODCID10:ano contam. */
export function isSensitiveField(name, daFolha = false) {
    const n = String(name ?? '').trim().replace(/:(?:dia|mes|ano)$/i, '');
    return categoria(n)?.[0] === 'sensiveis' || ehCidDaFolha(n.slice(-128).split('.').pop(), daFolha);
}

export function categoria(nome) {
    const n = String(nome ?? '').trim().split('.').pop(); // Parceiro.NOMEPARC → NOMEPARC
    if (n.length > 128) return null; // maior que qualquer nome do Oracle
    for (const [cat, re] of SENSIVEIS) if (re.test(n)) return ['sensiveis', cat];
    for (const [cat, re] of COMUNS) if (re.test(n)) return ['comuns', cat];
    return isPersonalField(n) ? ['comuns', 'OUTROS'] : null;
}

/**
 * @param relatorio categoria da chave `nome` em `ranking` e em `divisao` (depende dos campos pedidos)
 * @returns {{comuns:Object<string,number>, sensiveis:Object<string,number>, parcial?:true}}
 */
export function medirTexto(text, relatorio = {}) {
    let doNome = relatorio.ranking;
    // `outros(coluna)`: dado pessoal entregue com apelido, que o nome não revela
    const simples = (v) => v === null || typeof v !== 'object' || Object.keys(v).join() === '$';
    const qual = (nome, v = null) => (relatorio.outros && nome && simples(v) && relatorio.outros(String(nome)) ? ['comuns', 'OUTROS'] : categoria(nome));
    const m = { comuns: {}, sensiveis: {} };
    const soma = (grupo, cat, n = 1) => { if (n) m[grupo][cat] = (m[grupo][cat] ?? 0) + n; };
    const vazio = (v) => v === null || v === undefined || String(v).trim() === '' || String(v).includes(MASK) || String(v).includes(BLOQUEADO);

    function solto(t) {
        let s = String(t);
        const tira = (cat, re, vale = () => true) => { s = s.replace(re, (x, i, texto) => { if (!vale(x, i, texto)) return x; soma('comuns', cat); return ' '; }); };
        tira('EMAIL', M_EMAIL);
        tira('CPF_CNPJ', CNPJ_FMT, ehCnpjEscrito); tira('CPF_CNPJ', CPF_FMT);
        tira('TELEFONE', PHONE_FMT);
        tira('CPF_CNPJ', CPF_SOLTO, ehCpfSolto); tira('CPF_CNPJ', CNPJ_SOLTO, validCnpj);
    }
    function campo(cat, v) {
        if (Array.isArray(v)) v.forEach((x) => campo(cat, x));
        else if (v && typeof v === 'object') Object.values(v).forEach((x) => campo(cat, x));
        else if (!vazio(v) && !(cat[1] === 'OUTROS' && digits(String(v)).length === 14 && ehCnpj('CNPJ', v))) soma(...cat); // CNPJ com apelido sai para todos
    }
    function xml(t) {
        const nomes = [...t.matchAll(M_CAMPOS)].map((x) => x[1]);
        const resto = t.replace(M_ELEMENTO, (_, tag, corpo) => {
            const pos = /^f(\d+)$/.exec(tag);
            const cat = qual(pos && nomes.length ? nomes[Number(pos[1])] : tag);
            const v = corpo.replace(/^<!\[CDATA\[|\]\]>$/g, '');
            if (cat) campo(cat, v); else solto(v);
            return ' ';
        }).replace(M_ATRIBUTO, (_, nome, v) => {
            const cat = qual(nome);
            if (cat) campo(cat, v); else solto(v);
            return ' ';
        });
        solto(resto);
    }
    // `nomes`: campos do JSON posicional do Sankhya (metadata.fields.field → f0, f1...)
    function json(v, nomes = null) {
        if (typeof v === 'string') { if (/^\s*</.test(v)) xml(v); else solto(v); return; }
        if (typeof v === 'number') { solto(v); return; }
        if (Array.isArray(v)) { v.forEach((x) => json(x, nomes)); return; }
        if (!v || typeof v !== 'object') return;
        const meta = v.metadata?.fields?.field;
        const pos = meta ? [meta].flat().map(nomeDoCampo) : nomes;
        const cats = Array.isArray(v.fieldsMetadata) ? v.fieldsMetadata.map((f) => qual(f?.name)) : null;
        for (const [k, x] of Object.entries(v)) {
            if (k === 'metadata' && meta) continue;
            const f = pos && /^f(\d+)$/i.exec(k);
            const cat = k === 'parceiro' ? ['comuns', 'NOME'] : k === 'nome' && doNome ? doNome : qual(f ? pos[Number(f[1])] : k, x);
            if (cat) campo(cat, x);
            else if (k === 'rows' && cats && Array.isArray(x)) {
                for (const linha of x) {
                    if (Array.isArray(linha)) linha.forEach((c, i) => (cats[i] ? campo(cats[i], c) : json(c)));
                    else json(linha);
                }
            } else if (k === 'divisao') { doNome = relatorio.divisao; json(x, pos); doNome = relatorio.ranking; }
            else json(x, pos);
        }
    }

    let t = String(text ?? '').trim();
    if (t.length <= MAX_JSON && /^[{[]/.test(t)) {
        try { json(JSON.parse(t)); return m; } catch { /* não é JSON: segue como texto */ }
    }
    if (t.length > MAX_MEDIDO) { t = t.slice(0, MAX_MEDIDO); m.parcial = true; }
    xml(t);
    return m;
}
