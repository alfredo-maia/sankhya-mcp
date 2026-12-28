// Valores da folha de pagamento: por funcionário são dado pessoal; só o total de um grupo pode sair.
// Nomes conferidos no dicionário do Sankhya (docs/specs/202-lgpd-folha.md).

/** Menor grupo cujo total pode sair: total de uma pessoa só é o salário dela. */
export const MINIMO_PESSOAS = 5;

// Só existem na folha: valem em qualquer consulta.
const PROPRIOS = /(?:^|_)(?:VLREVENTO\w*|VLRCALCULO|VLRPROVENTO|VALORPROVENTO|VLR(?:BASE)?REMUN\w*|VLRTOTRENUM|VLRTOTVERBIND|VLRBASE(?:APOS|CALC(?:FGTS|GUIAFGTS)|CONTPREV|FGTS|MULTFGTS)\w*|VLRBASCALCPREV\w*|VLRREDTRIB\w*|VLRBOLSA|VLRPENSAO\w*|VLRDEDPENALIM|VLRGRAT|VLRABONOPEC|VLRAJUDACUSTO|VLRAUXMORADIA|VLR(?:13)?AVISOPREV|VLRINDRESCONTRATO|VLRSAUDE(?:DEP|TIT)|VRSALFX|VRLIQ|VRRUBR|VRREND(?!MOLE)\w*|VRRENUM|VRBC(?:CP|FGTS|IRRF)\w*|VRPREVOFICIAL\w*|VRALIM|VRINDEN|VRDEDDEP|VRDESCCP|REMUNBASE|REMUNERAMESANT|REMUNSUC)$/i;
// Nomes comuns (VALOR, VLRMOV, SALANT): só são folha quando a consulta é à folha.
const COMUNS = /^(?:(?:AD_)?(?:VLR|VL_|VR|VALOR|TOT|SALANT|SALREF)\w*|MEDIA|CID)$/i;

const TABELA = /\b(?:TFP\w+|VFP\w*|WSESOCIAL\w*|VGF_FOLHA\w*)\b/i;
const ENTIDADE = /^(?:(?:Complemento)?Funcionario\w*|Evento(?:s(?:Folha|Pessoal)|Pessoal|FixoGrid)\w*|MovimentacaoEvento\w*|Moviment(?:oPessoal|oEFixo)|BaseCalculoFolha|CentralBeneficio|Dependente|HistoricoOcorrencia|RegistroOcorrencia|ReintegracaoFuncionario|RemuneracaoTrabalhador|LancamentoBeneficio|Beneficiario|BenefPen|InfoBenefPenAlim|AcumuladoAno|MediasFolha|DadosEstagiario|ValorPlanoSaude|BaseCalculoTributo|InfoCompRendTribut|InfoRRA|InfoValores|Informacao(?:BaseCalculo|ContratoTrabalho)|DedRendTribDep|DedSusp|(?:Variacao)?Gratificacao\w*|PagamentoTrabAvulsoNaoPortuar|ValeTransporte|OptantesVales|Movimentof[ií]xoAnterior|ChequeCancelado|S[12]\d{3}\w*)$/i;

/** Os textos do pedido citam tabela ou entidade da folha? */
export const citaFolha = (textos) => textos.some((t) => TABELA.test(t) || ENTIDADE.test(t.trim()));

export const ehValorDeFolha = (campo, consultaDeFolha = false) => PROPRIOS.test(campo) || (consultaDeFolha && campo.toUpperCase() !== 'CID' && COMUNS.test(campo));
/** CID é o código da doença na folha; em outra consulta costuma ser apelido de cidade. */
export const ehCidDaFolha = (campo, consultaDeFolha) => consultaDeFolha && /^CID$/i.test(campo);

const PESSOA = '(?:[\\w$#]+\\s*\\.\\s*)*(?:CODFUNC|NOMEFUNC|MATRICULA|CPF|PIS)';
const FIXA_PESSOA = new RegExp(`\\b${PESSOA}\\s*(?:=|<|>|!|IN\\b|LIKE\\b|BETWEEN\\b)\\s*(?:=|>)?\\s*(?:\\d|'|\\(|:)|(?:\\d|')\\s*[=<>]+\\s*${PESSOA}\\b`, 'i');
const GRUPO = /\bHAVING\s+COUNT\s*\(\s*DISTINCT\s+(?:[\w$#]+\s*\.\s*)?CODFUNC\s*\)\s*(>=?)\s*(\d{1,6})\s*(?=$|;|AND\b|ORDER\b)/i;
const SOMA = /\bSUM\s*\(((?:[^()]|\([^()]*\)){1,300})\)(?:\s*AS\b)?(?:\s*(?!FROM\b)[A-Za-z_][\w$#]*)?/gi;

/**
 * SQL (já sem textos e comentários) que só devolve total da folha por grupo de MINIMO_PESSOAS ou mais:
 * devolve o SQL sem essas somas, para o resto ser conferido. Se não for esse caso, null.
 * @param {(campo:string)=>boolean} ehValor
 */
export function semTotaisDeFolha(sql, ehValor) {
    if ((sql.match(/\bSELECT\b/gi) ?? []).length !== 1 || /\bWITH\s+[\w$#]+\s*(?:\(|AS\b)/i.test(sql)) return null;
    const g = GRUPO.exec(sql);
    if (!g || Number(g[2]) + (g[1] === '>' ? 1 : 0) < MINIMO_PESSOAS) return null;
    if (/\bOR\b/i.test(sql.slice(g.index)) || FIXA_PESSOA.test(sql)) return null;
    const fim = sql.search(/\bFROM\b/i);
    if (fim < 0) return null;
    let somou = false;
    const lista = sql.slice(0, fim).replace(SOMA, (m, dentro) => {
        const nomes = (dentro.match(/[A-Za-z_][\w$#]*(?!\s*\.|[\w$#])/g) ?? []).filter((n) => !/^(?:NVL|COALESCE|TIPEVENTO)$/i.test(n));
        if (!nomes.length || !nomes.every(ehValor) || /[^\w$#\s.,()*+-]/.test(dentro)) return m;
        somou = true;
        return ' 0 ';
    });
    // sobrou valor fora de SUM (MAX, coluna solta): não é só total
    return somou && !(lista.match(/[A-Za-z_][\w$#]*/g) ?? []).some(ehValor) ? lista + sql.slice(fim) : null;
}
