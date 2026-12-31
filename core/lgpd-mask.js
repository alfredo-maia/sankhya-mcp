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

export const MASK = '[protegido]';
export const BLOQUEADO = '[bloqueado]';

const PERSONAL = /(?:^|_)(?:CGC_?CPF|CPF\w*|NOVOCPF|CNPJ\w*|IDENTINSCESTAD|IDENTIDADE|INSCEST\w*|RG|EMAIL\w*|TELEFONE\w*|TEL\d*|WHATSAPP\w*|FONE\w*|CELULAR\w*|FAX\w*|CEP(?:ENTREGA|\w*TRAB\w*|RECEB|INSTENS|BRASIL)?|ENDERECO\w*|NOMEEND|NUMEND|COMPLEMENTO|DTNASC\w*|NOMEMAE|NOMEPAI|NM(?:MAE|PAI)\w*|PIS\w*|NUMPIS|(?:NRO?|NUM|SERIE|UF)?CTPS\w*|NIS(?:TRAB|MED|RESP)?|NIT(?:TRAB)?|NUMCPF\w*|DIRFCPF\w*|(?:CGC|IDENT|PPR|PPV|NMERODOCNPJ)CPF(?:CNPJ|CED|EMP|SAC|TRF)?|IDENTCPFCNPJ|TITELEITORAL|NRORESERVISTA|NRORIC|RNE|NROCERTCIVIL|(?:NRO|NRREG)?CNH\w*|NROPASSAPORTE|CHAVEPIX)$/i;
// Salário com os nomes da folha (SALBASE, VLRSALARIO, SALLIQ). SALDO e SALDOANT não são salário; SALANT só é na folha (core/folha.js).
const SALARIO = /(?:^|_)(?:(?:VLR|VL|VR|MAIOR|MENOR|COMP)?SAL(?:ARIO|BASE(?!ICMS|IPI|PIS|COFINS|ST$)|BRUTO|LIQ|NOVO|HORA|PROFESSOR|AJUSTADO|CALCULADO)\w*|SAL|VLRSALDOSALARIO|PENSAOSAL\w*|PENSALIM|RENDAMENSAL)$/i;

/** Vale o nome final: Parceiro.TELEFONE e DTNASC:ano (resumo do crud) são TELEFONE e DTNASC. */
export function isPersonalField(name, daFolha = false) {
    const n = String(name ?? '');
    if (n.length > 256) return false; // maior que qualquer nome do Oracle; a expressão seria lenta
    const campo = n.trim().replace(/:(?:dia|mes|ano)$/i, '').split('.').pop();
    return (PERSONAL.test(campo) || SALARIO.test(campo) || ehValorDeFolha(campo, daFolha)) && !IMPOSTO.test(campo);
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
const CPF_FMT = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g;
const CNPJ_FMT = /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g;
const PHONE_FMT = /(?:\+?55\s?)?\(?\b[1-9][1-9]\)?\s?9?\d{4}-\d{4}\b/g;
const RAW_DOC = /(?<![\d.,/-])\d{11}(?:\d{3})?(?![\d.,/-])/g;

/** Padrões pessoais num texto livre. */
export function maskPatterns(text) {
    return String(text)
        .replace(EMAIL, MASK)
        .replace(CNPJ_FMT, MASK)
        .replace(CPF_FMT, MASK)
        .replace(PHONE_FMT, MASK)
        .replace(RAW_DOC, (m) => (validCpf(m) || validCnpj(m) ? MASK : m));
}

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
    const campo = (n) => (segredo(n) ? MASK : bloquear && isSensitiveField(n, daFolha) ? BLOQUEADO : mascarar && isPersonalField(n, daFolha) ? MASK : null);
    // linha da TSIPAR com a CHAVE junto: ela diz se o TEXTO é senha
    const daLinha = parametros?.linha ? (chave) => regraDe({ mascarar, bloquear, segredos }, listas, daFolha, { seguro: !parametroSecreto(chave) }) : null;
    return { campo, padroes: !!mascarar, listas, padrao: mascarar || !bloquear ? MASK : BLOQUEADO, daLinha };
}

const trocar = (v, marca, nome) => (v === null || v === undefined || v === '' || (marca === MASK && (ehImposto(nome, v) || (isSecretField(nome) && naoEhSegredo(nome, v)))) ? v : marca);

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
    return row.map((c, i) => {
        const nome = listas.map((l) => l[i]).find((n) => regra.campo(n));
        return nome ? trocarTudo(c, regra.campo(nome), nome, regra) : maskJson(c, regra);
    });
}

const NOME_DO_PAR = ['name', 'nome', 'fieldName', 'campo', 'chave', 'key', 'parametro'];
const VALOR_DO_PAR = new Set(['value', 'valor', '$', 'content', 'conteudo', 'text']);
const NOMES = NOME_DO_PAR.join('|'); const VALORES = [...VALOR_DO_PAR].filter((v) => v !== '$').join('|');
const CONTEUDO = String.raw`<!\[CDATA\[(?:(?!<!\[CDATA\[|\]\]>)[\s\S])*\]\]>|[^<]*`;
const NOME_NO_ATRIBUTO = new RegExp(`(?:^|\\s)(?:${NOMES})\\s*=\\s*["']([^"']{1,128})["']`, 'i');
const VALOR_NO_ATRIBUTO = new RegExp(`((?:^|\\s)(?:${VALORES})\\s*=\\s*)(?:"([^"]*)"|'([^']*)')`, 'gi');
const COM_NOME = new RegExp(`<((?:\\w{1,64}:)?)([A-Za-z_][\\w$]{0,127})(\\s[^<>]*)?>(\\s*(?:<(?:${VALORES})(?:\\s[^<>]*)?>\\s*)?)(${CONTEUDO})`, 'gi');
const IRMAOS = new RegExp(`(<(${NOMES})(?:\\s[^<>]*)?>(?:<!\\[CDATA\\[)?\\s*([\\w$.]{1,128})\\s*(?:\\]\\]>)?</\\2>\\s*<(?:${VALORES})(?:\\s[^<>]*)?>)(${CONTEUDO})`, 'gi');
const PAR_NO_TEXTO = new RegExp(`(\\\\?"(?:${NOMES})\\\\?"\\s*:\\s*\\\\?"([\\w$.]{1,128})\\\\?"\\s*,\\s*\\\\?"(?:${VALORES})\\\\?"\\s*:\\s*)("(?:[^"\\\\]|\\\\.)*"|\\\\"[^"\\\\]*\\\\"|-?\\d[\\d.eE+-]*)`, 'gi');

/** Resposta f0, f1... sem os nomes: vale a lista pedida; sem lista reconhecida, nada passa. */
const nomeNaPosicao = (regra, i) => (regra.listas.length ? regra.listas.map((l) => l[i]).find((n) => n && regra.campo(n)) : null);

// `nomes`: campos do JSON posicional do Sankhya (metadata.fields.field → f0, f1...)
function maskJson(v, regra, nomes = null) {
    if (typeof v === 'string') return maskTexto(v, regra);
    if (typeof v === 'number') return regra.padroes && Number.isInteger(v) && maskPatterns(v) === MASK ? MASK : v;
    if (Array.isArray(v)) return v.map((x) => (regra.listas && Array.isArray(x) ? linhaPosicional(x, regra) : maskJson(x, regra, nomes)));
    if (!v || typeof v !== 'object') return v;
    if (regra.daLinha && v.CHAVE !== undefined && v.TEXTO !== undefined) regra = regra.daLinha(v.CHAVE);
    // DbExplorer: fieldsMetadata + rows (posicional)
    const colunas = Array.isArray(v.fieldsMetadata) ? v.fieldsMetadata.map((f) => f?.name) : null;
    const meta = v.metadata?.fields?.field;
    const pos = meta ? [meta].flat().map((f) => f?.name) : nomes;
    // {name: 'TELEFONE', value: '...'}
    const par = NOME_DO_PAR.map((k) => v[k]?.$ ?? v[k]).find((n) => typeof n === 'string' && regra.campo(n));
    const out = {};
    for (const [k, x] of Object.entries(v)) {
        const f = (pos || regra.listas) && /^f(\d+)$/.exec(k);
        if (f && !pos && !regra.listas.length) { out[k] = trocarTudo(x, regra.padrao, null, regra); continue; }
        const nome = f ? (pos ? pos[Number(f[1])] : nomeNaPosicao(regra, Number(f[1]))) : par && VALOR_DO_PAR.has(k) ? par : k;
        const marca = regra.campo(nome);
        if (marca) out[k] = trocarTudo(x, marca, nome, regra);
        else if (k === 'rows' && colunas && Array.isArray(x)) {
            const iChave = regra.daLinha ? colunas.findIndex((c) => /^CHAVE$/i.test(c)) : -1;
            out[k] = x.map((row) => {
                if (!Array.isArray(row)) return maskJson(row, regra);
                const r = iChave < 0 ? regra : regra.daLinha(row[iChave]);
                return row.map((c, i) => (r.campo(colunas[i]) ? trocarTudo(c, r.campo(colunas[i]), colunas[i], r) : maskJson(c, r)));
            });
        } else out[k] = maskJson(x, regra, pos);
    }
    return out;
}

const semCdata = (body) => { const t = body.trim(); return t.startsWith('<![CDATA[') && t.endsWith(']]>') ? t.slice(9, -3).trim() : t; };

function maskXml(xml, regra) {
    let s = xml;
    const troca = (nome, body) => {
        const marca = regra.campo(nome); const valor = marca && semCdata(body);
        return valor ? trocar(valor, marca, nome) === valor ? null : marca : null;
    };
    // metadata posicional: <field name="X"/> na ordem → <f0>, <f1>...
    const names = [...s.matchAll(/<field\b[^<>]*?\bname\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => m[1] ?? m[2]);
    names.forEach((n, i) => {
        if (!regra.campo(n)) return;
        s = s.replace(new RegExp(`<f${i}(\\s[^<>]*)?>((?:(?!<f${i}[\\s>])[\\s\\S])*?)</f${i}>`, 'g'), (m, attrs = '', body) => {
            const marca = troca(n, body);
            return marca ? `<f${i}${attrs}>${marca}</f${i}>` : m;
        });
    });
    // elemento com o nome do campo (inclusive de ligação: Parceiro_CGC_CPF)
    s = s.replace(/<([A-Za-z_][\w$]*)(\s[^<>]*)?>((?:(?!<[A-Za-z_/])[\s\S])*?|<!\[CDATA\[(?:(?!<!\[CDATA\[)[\s\S])*?\]\]>)<\/\1>/g, (m, tag, attrs = '', body) => {
        const marca = troca(tag, body);
        return marca ? `<${tag}${attrs}>${marca}</${tag}>` : m;
    });
    // sem metadata, <f0> só tem a posição do campo pedido
    if (regra.listas && !names.length) s = s.replace(/<f(\d+)(\s[^<>]*)?>([^<]*)<\/f\1>/g, (m, n, attrs = '', body) => {
        const nome = nomeNaPosicao(regra, Number(n)); const marca = nome ? troca(nome, body) : !regra.listas.length && body.trim() && regra.padrao;
        return marca ? `<f${n}${attrs}>${marca}</f${n}>` : m;
    });
    // <campo nome="SENHA">v</campo>, <field name="SENHA" value="v"/>, <SENHA><value>v</value></SENHA>
    s = s.replace(COM_NOME, (m, ns, tag, attrs = '', meio, valor) => {
        const nome = regra.campo(tag) ? tag : NOME_NO_ATRIBUTO.exec(attrs)?.[1];
        if (!nome || !regra.campo(nome)) return m;
        const novos = attrs.replace(VALOR_NO_ATRIBUTO, (a, antes, d, x) => { const marca = troca(nome, d ?? x); return marca ? `${antes}"${marca}"` : a; });
        return `<${ns}${tag}${novos}>${meio}${troca(nome, valor) ?? valor}`;
    });
    // <nome>SENHA</nome><valor>v</valor>
    s = s.replace(IRMAOS, (m, antes, tag, nome, valor) => { const marca = troca(nome, valor); return marca ? antes + marca : m; });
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
    s = s.replace(PAR_NO_TEXTO, (m, antes, nome, valor) => {
        const marca = troca(nome, valor.replace(/\\?"/g, '')); const asp = valor.startsWith('\\"') ? '\\"' : '"';
        return marca ? `${antes}${asp}${marca}${asp}` : m;
    });
    return regra.padroes ? maskPatterns(s) : s;
}

/** Texto dentro de JSON: pode ser XML ou outro JSON (serviço genérico). Sem nada a esconder, volta igual. */
function maskTexto(t, regra) {
    if (/^\s*[{[]/.test(t)) {
        try {
            const v = JSON.parse(t); const m = JSON.stringify(maskJson(v, regra));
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
            return JSON.stringify(maskJson(JSON.parse(t), regra), null, 2);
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
    const regraBase = regraDe({}, null, false, parametros);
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

function categoria(nome) {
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
    const m = { comuns: {}, sensiveis: {} };
    const soma = (grupo, cat, n = 1) => { if (n) m[grupo][cat] = (m[grupo][cat] ?? 0) + n; };
    const vazio = (v) => v === null || v === undefined || String(v).trim() === '' || String(v).includes(MASK) || String(v).includes(BLOQUEADO);

    function solto(t) {
        let s = String(t);
        const tira = (cat, re, vale = () => true) => { s = s.replace(re, (x) => { if (!vale(x)) return x; soma('comuns', cat); return ' '; }); };
        tira('EMAIL', M_EMAIL);
        tira('CPF_CNPJ', CNPJ_FMT); tira('CPF_CNPJ', CPF_FMT);
        tira('TELEFONE', PHONE_FMT);
        tira('CPF_CNPJ', RAW_DOC, (x) => validCpf(x) || validCnpj(x));
    }
    function campo(cat, v) {
        if (Array.isArray(v)) v.forEach((x) => campo(cat, x));
        else if (v && typeof v === 'object') Object.values(v).forEach((x) => campo(cat, x));
        else if (!vazio(v)) soma(...cat);
    }
    function xml(t) {
        const nomes = [...t.matchAll(M_CAMPOS)].map((x) => x[1]);
        const resto = t.replace(M_ELEMENTO, (_, tag, corpo) => {
            const pos = /^f(\d+)$/.exec(tag);
            const cat = categoria(pos && nomes.length ? nomes[Number(pos[1])] : tag);
            const v = corpo.replace(/^<!\[CDATA\[|\]\]>$/g, '');
            if (cat) campo(cat, v); else solto(v);
            return ' ';
        }).replace(M_ATRIBUTO, (_, nome, v) => {
            const cat = categoria(nome);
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
        const pos = meta ? [meta].flat().map((f) => f?.name) : nomes;
        const cats = Array.isArray(v.fieldsMetadata) ? v.fieldsMetadata.map((f) => categoria(f?.name)) : null;
        for (const [k, x] of Object.entries(v)) {
            if (k === 'metadata' && meta) continue;
            const f = pos && /^f(\d+)$/.exec(k);
            const cat = k === 'parceiro' ? ['comuns', 'NOME'] : k === 'nome' && doNome ? doNome : categoria(f ? pos[Number(f[1])] : k);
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

/** Trecho da auditoria com a medição, ou {} (desligada, sem resultado ou falha): nunca atrapalha a chamada. */
export function medidaPara(features, result, args) {
    if (features?.security?.dadosPessoais !== 'observar' || !Array.isArray(result?.content)) return {};
    try {
        const relatorio = { ranking: categoria([args?.agruparPor ?? []].flat().at(-1)), divisao: categoria(args?.empilharPor) };
        const total = { comuns: {}, sensiveis: {} };
        for (const c of result.content) {
            if (c?.type !== 'text') continue;
            const m = medirTexto(c.text, relatorio);
            for (const g of ['comuns', 'sensiveis']) for (const [k, n] of Object.entries(m[g])) total[g][k] = (total[g][k] ?? 0) + n;
            if (m.parcial) total.parcial = true;
        }
        return { dadosPessoais: total };
    } catch { return {}; }
}

/** O mesmo, depois de liberar a resposta da ferramenta para quem pediu. */
export async function medirDepois(features, result, args) {
    if (features?.security?.dadosPessoais !== 'observar' || !result) return {};
    await new Promise((r) => setImmediate(r));
    return medidaPara(features, result, args);
}
