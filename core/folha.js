// Valores da folha de pagamento: por funcionário são dado pessoal; só o total de um grupo pode sair.
// Nomes conferidos no dicionário do Sankhya (docs/specs/202-lgpd-folha.md).

/** Menor grupo cujo total pode sair: total de uma pessoa só é o salário dela. */
export const MINIMO_PESSOAS = 5;

// Só existem na folha: valem em qualquer consulta.
const PROPRIOS = /(?:^|_)(?:VLREVENTO\w*|VLRPROVENTO|VALORPROVENTO|VLR(?:BASE)?REMUN\w*|VLRTOTRENUM|VLRTOTVERBIND|VLRBASE(?:APOS|CALC(?:FGTS|GUIAFGTS)|CONTPREV|FGTS|MULTFGTS)\w*|VLRBASCALCPREV\w*|VLRREDTRIB\w*|VLRPENSAO\w*|VLRDEDPENALIM|VLRGRAT|VLRABONOPEC|VLRAJUDACUSTO|VLRAUXMORADIA|VLR(?:13)?AVISOPREV|VLRINDRESCONTRATO|VLRSAUDE(?:DEP|TIT)|VRSALFX|VRRUBR|VRREND(?!MOLE)\w*|VRRENUM|VRBC(?:CP|FGTS|IRRF)\w*|VRPREVOFICIAL\w*|VRALIM|VRINDEN|VRDEDDEP|VRDESCCP|REMUNBASE|REMUNERAMESANT|REMUNSUC)$/i;
// Nomes comuns (VALOR, VLRMOV, SALANT): só são folha quando a consulta é à folha.
const COMUNS = /^(?:(?:AD_)?(?:VLR|VL_|VR|VALOR|SALANT|SALREF)\w*|TOTGERAL|TOTDISP)$/i;
// TOTAL e MEDIA só são valor nas médias da folha: em outra consulta, TOTAL costuma ser a contagem.
const DAS_MEDIAS = /^(?:TOTAL|MEDIA)$/i;
// Resumo do mge_relatorio_gerar: o total e o que permite calculá-lo (meta, variação, aviso com valor).
const DO_RELATORIO = /^(?:TOTAL|VALOR|ATINGIDO|FALTA|VARIACAO|PARTE|AVISOS)$/i;

// Funcionário, departamento, cargo e horário não têm campo de valor: venda por vendedor passa por eles.
const TABELA = /\b(?!TFP(?:FUN|DEP|CAR|FCO|CGH|HOR|SIT)\b)(?:TFP\w+|VFP\w*|WSESOCIAL\w*|VGF_FOLHA\w*)\b/i;
const NOMES = 'Evento(?:s(?:Folha|Pessoal)|Pessoal|FixoGrid)\\w*|MovimentacaoEvento\\w*|Moviment(?:oPessoal|oEFixo)|BaseCalculoFolha|CentralBeneficio|Dependente|HistoricoOcorrencia|RegistroOcorrencia|ReintegracaoFuncionario|RemuneracaoTrabalhador|LancamentoBeneficio|Beneficiario|BenefPen|InfoBenefPenAlim|AcumuladoAno|MediasFolha|DadosEstagiario|ValorPlanoSaude|BaseCalculoTributo|InfoCompRendTribut|InfoRRA|InfoValores|Informacao(?:BaseCalculo|ContratoTrabalho)|DedRendTribDep|DedSusp|(?:Variacao)?Gratificacao\\w*|PagamentoTrabAvulsoNaoPortuar|ValeTransporte|OptantesVales|Movimentof[ií]xoAnterior|ChequeCancelado|S[12]\\d{3}\\w*';
const ENTIDADE = new RegExp(`^(?:${NOMES})$`, 'i');
// marca XML já aberta: <dataSet rootEntity="X"> chega como `dataSet rootEntity  X`
const ENTIDADE_XML = new RegExp(`^(?:entity\\b[^]{0,200}?\\bname|[^]{0,200}?\\b(?:rootEntity|entityName|nomeInstancia))\\s{1,9}(?:${NOMES})(?![\\w.])`, 'i');
const MEDIAS = /\bTFPNEWMED\b|^MediasFolha$|\b(?:rootEntity|entityName|name)\s{1,9}MediasFolha\b/i;

/** Os textos do pedido citam tabela ou entidade da folha? 'medias' quando são as médias. */
export function citaFolha(textos) {
    if (textos.some((t) => MEDIAS.test(t.trim()))) return 'medias';
    return textos.some((t) => TABELA.test(t) || ENTIDADE.test(t.trim()) || ENTIDADE_XML.test(t.trim()));
}

export const ehValorDeFolha = (campo, daFolha = false) => PROPRIOS.test(campo) || (!!daFolha && COMUNS.test(campo)) || (daFolha === 'medias' && DAS_MEDIAS.test(campo)) || (daFolha === 'relatorio' && DO_RELATORIO.test(campo));
/** CID é o código da doença na folha; em outra consulta costuma ser apelido de cidade. */
export const ehCidDaFolha = (campo, daFolha) => !!daFolha && /^CID$/i.test(campo);

// CODFUNC = 7, IN (7), LIKE '...': escolhe a pessoa. CODFUNC > 0 e CODFUNC = F.CODFUNC, não.
const PESSOA = '(?:CODFUNC|NOMEFUNC|MATRICULA|CPF|PIS)';
const FIXA_PESSOA = new RegExp(`\\b${PESSOA}\\s{0,20}(?:[=<>!]{1,2}\\s{0,20}(?:[\\d':])|(?:NOT\\s{1,20})?(?:IN|LIKE|BETWEEN)\\b)|[\\d']\\s{0,20}[=<>]{1,2}\\s{0,20}(?:[\\w$#]{1,128}\\s{0,5}\\.\\s{0,5}){0,3}${PESSOA}\\b`, 'i');
const TODOS = /\bCODFUNC\s{0,20}(?:>|<>|!=)\s{0,20}0(?![\w.])/gi;
const GRUPO = /\bHAVING\s+COUNT\s*\(\s*DISTINCT\s+(?:([\w$#]{1,128})\s*\.\s*)?CODFUNC\s*\)\s*(>=?)\s*(\d{1,6})\s*(?=$|;|AND\b|ORDER\b|FETCH\b|OFFSET\b|LIMIT\b)/i;
const SOMA = /\bSUM\s*\(((?:[^()]|\([^()]*\)){1,300})\)(?:\s*AS\b)?(?:\s*(?!FROM\b)[A-Za-z_][\w$#]*)?/gi;

/** Posição do FROM da consulta; o de EXTRACT(MONTH FROM ...) fica dentro de parênteses. */
function fromPrincipal(sql) {
    let nivel = 0;
    for (const m of sql.matchAll(/[()]|\bFROM\b/gi)) {
        if (m[0] === '(') nivel++; else if (m[0] === ')') nivel--; else if (nivel === 0) return m.index;
    }
    return -1;
}

/**
 * SQL (já sem textos e comentários) que só devolve total da folha por grupo de MINIMO_PESSOAS ou mais:
 * devolve o SQL sem essas somas, para o resto ser conferido. Se não for esse caso, null.
 * @param {(campo:string)=>boolean} ehValor
 */
export function semTotaisDeFolha(sql, ehValor) {
    if ((sql.match(/\bSELECT\b/gi) ?? []).length !== 1 || /\bWITH\s+[\w$#]+\s*(?:\(|AS\b)/i.test(sql)) return null;
    const g = GRUPO.exec(sql);
    if (!g || Number(g[3]) + (g[2] === '>' ? 1 : 0) < MINIMO_PESSOAS) return null;
    if (/\bOR\b/i.test(sql.slice(g.index)) || FIXA_PESSOA.test(sql.replace(TODOS, ' '))) return null;
    const fim = fromPrincipal(sql);
    if (fim < 0) return null;
    // a contagem precisa ser da tabela do valor: contar o cadastro aceitaria um grupo em que só um recebeu
    const conta = g[1]?.toUpperCase();
    const variasTabelas = /\bJOIN\b|\bAPPLY\b|,/i.test(sql.slice(fim).split(/\b(?:WHERE|GROUP)\b/i)[0]);
    if (!conta && variasTabelas) return null;
    let somou = false;
    const lista = sql.slice(0, fim).replace(SOMA, (m, dentro) => {
        const nomes = (dentro.match(/[A-Za-z_][\w$#]*(?!\s*\.|[\w$#])/g) ?? []).filter((n) => !/^(?:NVL|COALESCE|TIPEVENTO)$/i.test(n));
        const deOutra = variasTabelas && [...dentro.matchAll(/(?:([\w$#]{1,128})\s{0,5}\.\s{0,5})?\b([A-Za-z_][\w$#]{0,127})(?![\w$#]|\s{0,5}\.)/g)].some(([, t, n]) => ehValor(n) && t?.toUpperCase() !== conta);
        if (!nomes.length || !nomes.every(ehValor) || deOutra || /[^\w$#\s.,()*+-]/.test(dentro)) return m;
        somou = true;
        return ' 0 ';
    });
    // sobrou valor fora de SUM (MAX, coluna solta): não é só total
    return somou && !(lista.match(/[A-Za-z_][\w$#]*/g) ?? []).some(ehValor) ? lista + sql.slice(fim) : null;
}
