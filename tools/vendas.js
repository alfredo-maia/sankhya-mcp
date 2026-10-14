// Tools: mge_consulta_produtos, mge_kardex_gerar, mge_cac_incluir_nota, mge_cac_confirmar_nota, mge_simular_valores_nota, mge_faturar_nota
// Movido de index.js sem alteração de lógica (ver index.js.bak-pre-refactor).
//
// DECISÃO DE DESIGN (refatoração estrutural): a documentação de negócio
// abaixo vivia como comentário gigante no topo do index.js monolítico,
// antes de qualquer código. Foi movida para cá (em vez de um README
// separado) porque TODAS as 5 fases do fluxo descrito usam diretamente as
// tools deste arquivo (mge_cac_incluir_nota, mge_faturar_nota, etc) — manter
// a doc ao lado do código que ela documenta evita que fique desatualizada
// ou "perdida" num arquivo solto que ninguém abre ao editar estas tools.
/**
 * ============================================================================
 * DOCUMENTAÇÃO OFICIAL DO FLUXO DE VENDAS "SOCIAL DISTRIBUIDORA" (REGRA DE NEGÓCIO)
 * ============================================================================
 * FASE 1: NASCIMENTO DA VENDA
 * - Iniciar com Orçamento de Venda: TOP 1000 ou 1001.
 * - Usar mge_cac_incluir_nota com atributo INFORMARPRECO: "False".
 * - O EJB nativo (CalculoPrecoDinamico) faria FakeTX pesando no banco, enviando False previne travamentos.
 * - Sempre incluir a mensagem na Observação: "PEDIDO FEITO POR IA, FAVOR NAO MEXER".
 * 
 * FASE 2: LIBERAÇÃO ALÇADAS
 * - Se prender em limites comerciais/financeiros (TSILIB), o usuário 0 (SUP) esbarra na CORE_E03927.
 * - Solução: Executar bypass via DMEXE setando a aprovação pro CODUSU Gestor (ex: 12 Emilene). Confirmar.
 * 
 * FASE 3: FATURAMENTO ESTOQUE (Ctrl+Shift+F3)
 * - Fazer a transformação do Orçamento aprovado p/ Pedido na TOP 1002 via mge_faturar_nota.
 * - NOTA TÉCNICA (NPE Bypass): Se enviar faturarTodosItens="true", o EJB dá Null Pointer Exception pois espera XML-Text puro. 
 * - O MCP monta a request fragmentada usando nó <rows> isolando os itens.
 * - IMPORTANTE (PRECALLSERV / FatiaPedido): Este processo dispara eventos no EJB. Se houver divergência/multiplos lotes, o ERP quebra a nota internamente direcionando o excedente para a TOP 1116 automaticamente.
 * 
 * FASE 4: EXPEDIÇÃO LOGÍSTICA BIFURCADA (GO vs OUT-OF-STATE)
 * > CLIENTE FORA DO ESTADO (Ex: SP, MG)
 *   - Etapa 4.1: Invocar Botão de Ação ID 1064 ([FT] - Gerar Transferência 2026) contra a TOP 1002.
 *   - Essa rotina Java transfere o saldo Matriz->Filial Interestadual, emitindo uma TOP 2026 em background.
 *   - Etapa 4.2: Faturar do Portal de Vendas para finalizar a operação no nome do cliente sob a **TOP 1130** (Venda Externa).
 * > CLIENTE DENTRO DE GOIÁS (IN-STATE)
 *   - Ignorar o mapeamento 1064/Transferência Logistíca.
 *   - Faturar do Portal de Vendas o Pedido base para garantir fluxo direto de emissão na **TOP 1100** (Venda Interna).
 * 
 * FASE 5: SEPARAÇÃO E CONFERÊNCIA RÁPIDA (GALPÃO)
 * - Ao faturar a carga final, acionar a ferramenta Universal mge_action_button (ID 416).
 * - O EJB despacha a Procedure STP_VALPED_TRANSF forçando o check logístico:
 *    * Atualiza TGFCAB (AD_CODUSUINISEPARACAO, AD_DTFINALSEPARACAO). Zera QTDVOL.
 *    * Cria a maleta formal (TGFCON2), amarração NUCONFATUAL, define LIBCONF='S'.
 * ============================================================================
 */
import { ALLOW_WRITE, log, xmlEscape } from "../core/config.js";
import { callJson, callXml, errorResult, jsonResult, wrapServiceRequest } from "../core/http.js";

export default [
  {
    definition: {
    name: "mge_consulta_produtos",
    description: "Consulta produtos e preços via ConsultaProdutosSP.consultaProdutos (equivalente ao F3 do Sankhya).",
    inputSchema: {
        type: "object",
        properties: {
            codParc: { type: "number", description: "Código do parceiro" },
            codProd: { type: "number", description: "Código do produto" },
            nutab: { type: "number", description: "Número da tabela de preço (opcional)" },
            nuNota: { type: "number", description: "NUNOTA (opcional)" }
        },
        required: ["codProd"]
    }
},
    handler: async (args) => {
    const codParc = args.codParc;
    const codProd = args.codProd;
    const nutab = args.nutab;
    const nuNota = args.nuNota;
    
    const req = {
        filtros: {
            criterio: {
                resourceID: "br.com.sankhya.com.cons.consultaProdutos",
                PERCDESC: "0",
                VALOR: { $: codProd.toString() }
            },
            isPromocao: { $: "false" },
            isLiquidacao: { $: "false" }
        }
    };
    if (nutab !== undefined) {
        req.filtros.criterio.NUTAB = { $: nutab.toString() };
    }
    if (codParc !== undefined) {
        req.filtros.criterio.CODPARC = { $: codParc.toString() };
        req.filtros.dadosContextualizados = { CODPARC: { $: codParc.toString() } };
    }
    if (nuNota !== undefined) {
        req.filtros.nuNota = { $: nuNota.toString() };
    }
    
    const result = await callJson("ConsultaProdutosSP.consultaProdutos", req, { module: "mgecom" });
    return jsonResult(result.data);
    }
  },
  {
    definition: {
    name: "mge_kardex_gerar",
    description: "Gera relatório de Kardex via KardexSP.gerarKardex (XML).",
    inputSchema: {
        type: "object",
        properties: {
            codEmp: { type: "number", description: "Código da Empresa" },
            codProd: { type: "number", description: "Código do Produto (opcional, todos se omitido)" },
            dataInicial: { type: "string", description: "DD/MM/AAAA" },
            dataFinal: { type: "string", description: "DD/MM/AAAA" },
            tipoCusto: { type: "string", description: "GERENCIAL ou FISCAL (default: GERENCIAL)" }
        },
        required: ["codEmp", "dataInicial", "dataFinal"]
    }
},
    handler: async (args) => {
    const xml = `<serviceRequest serviceName="KardexSP.gerarKardex"><requestBody><kardex><dataInicial>${xmlEscape(args.dataInicial)}</dataInicial><dataFinal>${xmlEscape(args.dataFinal)}</dataFinal><tipoConsulta>0</tipoConsulta><tipoCusto>${xmlEscape(args.tipoCusto || "GERENCIAL")}</tipoCusto><empresa>${xmlEscape(args.codEmp)}</empresa><filtroComGiro>null</filtroComGiro><filtroSemGiro>null</filtroSemGiro><grupoProduto/><produto>${xmlEscape(args.codProd || "")}</produto><imprimirProdutoSemEstoque>false</imprimirProdutoSemEstoque><usarHorarioOrdenacao>false</usarHorarioOrdenacao><usarZebra>true</usarZebra><incluirNotaNaoConfirmada>false</incluirNotaNaoConfirmada></kardex><clientEventList/></requestBody></serviceRequest>`;
    const result = await callXml("KardexSP.gerarKardex", xml, { module: "mgecom" });
    return jsonResult(result.data);
    }
  },
  {
    definition: {
    name: "mge_cac_incluir_nota",
    description: "Inclui Nota/Pedido via CACSP.incluirNota (JSON). REGRA OBRIGATÓRIA: o primeiro passo de Vendas da Social é lançar um Orçamento (TOP 1000 ou 1001), obrigatoriamente questionando e validando junto ao usuário TOP, Parceiro, Empresa, Natureza (CODNAT) e CR (CODCENCUS). Busque histórico (TGFCAB) para sugerir valores. Adicione obrigatoriamente campos de layout de tela (ex: PERCDESC e INFORMARPRECO: False para ignorar FakeTX). ESCRITA NO ERP: por padrão roda em modo dry-run; passe confirm=true para executar de fato.",
    inputSchema: {
        type: "object",
        properties: {
            cabecalho: { type: "object", description: "Campos obrigatórios do cabeçalho da nota (TIPMOV, DTNEG, CODTIPOPER, CODEMP, CODPARC, CODNAT, CODCENCUS, PERCDESC, etc)" },
            itens: { type: "array", items: { type: "object" }, description: "Lista de itens (CODPROD, QTDNEG, VLRUNIT, etc)" },
            confirm: { type: "boolean", description: "Defina true para executar de verdade. Se false/omitido, retorna apenas um preview (dry-run) sem gravar nada." }
        },
        required: ["cabecalho", "itens"]
    }
},
    handler: async (args) => {
    const cabFormatted = { NUNOTA: {} };
    for (const [k, v] of Object.entries(args.cabecalho || {})) cabFormatted[k] = { "$": String(v) };
    const itensFormatted = (args.itens || []).map(it => {
        const itObj = { NUNOTA: {}, SEQUENCIA: {} };
        for (const [k, v] of Object.entries(it)) itObj[k] = { "$": String(v) };
        return itObj;
    });
    const informarPreco = (args.cabecalho && args.cabecalho.INFORMARPRECO !== undefined) ? args.cabecalho.INFORMARPRECO : "True";
    delete cabFormatted.INFORMARPRECO;
    
    const requestBody = {
        nota: {
            cabecalho: cabFormatted,
            itens: { INFORMARPRECO: informarPreco, item: itensFormatted }
        }
    };

    if (!args.confirm) {
        log({ level: "warn", msg: "dry_run incluirNota (confirm != true)", requestBody });
        return jsonResult({
            dryRun: true,
            message: "Nada foi gravado. Este é apenas o payload que SERIA enviado ao Sankhya. Chame novamente com confirm=true para executar.",
            wouldSend: requestBody
        });
    }
    if (!ALLOW_WRITE) {
        return errorResult("Escritas estão desabilitadas neste servidor (SANKHYA_ALLOW_WRITE=false).");
    }
    log({ level: "warn", msg: "EXECUTANDO incluirNota", requestBody });
    const result = await callJson("CACSP.incluirNota", requestBody, { module: "mgecom" });
    return jsonResult(result.data);
    }
  },
  {
    definition: {
    name: "mge_cac_confirmar_nota",
    description: "Confirma Nota via CACSP.confirmarNota (JSON) — baixa estoque e gera financeiro. ESCRITA NO ERP: por padrão roda em modo dry-run; passe confirm=true para executar de fato.",
    inputSchema: {
        type: "object",
        properties: {
            nuNota: { type: "number", description: "Número Único da Nota (NUNOTA)" },
            confirm: { type: "boolean", description: "Defina true para executar de verdade. Se false/omitido, retorna apenas um preview (dry-run) sem confirmar nada." }
        },
        required: ["nuNota"]
    }
},
    handler: async (args) => {
    const requestBody = {
        nota: {
            confirmacaoCentralNota: "true",
            ehPedidoWeb: "false",
            atualizaPrecoItemPedCompra: "false",
            ownerServiceCall: "CentralNotas_CentralNotas_2",
            NUNOTA: { "$": String(args.nuNota) }
        },
        clientEventList: {}
    };

    if (!args.confirm) {
        log({ level: "warn", msg: "dry_run confirmarNota (confirm != true)", requestBody });
        return jsonResult({
            dryRun: true,
            message: "Nada foi confirmado. Este é apenas o payload que SERIA enviado ao Sankhya. Chame novamente com confirm=true para executar.",
            wouldSend: requestBody
        });
    }
    if (!ALLOW_WRITE) {
        return errorResult("Escritas estão desabilitadas neste servidor (SANKHYA_ALLOW_WRITE=false).");
    }
    log({ level: "warn", msg: "EXECUTANDO confirmarNota", requestBody });
    const result = await callJson("CACSP.confirmarNota", requestBody, { module: "mgecom" });
    return jsonResult(result.data);
    }
  },
  {
    definition: {
    name: "mge_simular_valores_nota",
    description: "Simula impostos e totais via CentralVendaRapidaSP.simularValoresNota (JSON). Somente leitura/simulação, não grava nada.",
    inputSchema: {
        type: "object",
        properties: {
            cabecalho: { type: "object", description: "Dados do cabeçalho (nuNotaModelo, codTipOper, codParc, codEmp)" },
            item: { type: "object", description: "Dados do item (codProd, qtdNeg, vlrUnit)" }
        },
        required: ["cabecalho", "item"]
    }
},
    handler: async (args) => {
    const result = await callJson("CentralVendaRapidaSP.simularValoresNota", {
        cabecalho: args.cabecalho,
        item: args.item
    }, { module: "mgecom" });
    return jsonResult(result.data);
    }
  },
  {
    definition: {
    name: "mge_faturar_nota",
    description: "Realiza o Faturamento de uma nota/pedido pelo Estoque. Requer NUNOTA origem, TOP destino (codTipOper) e série obrigatória (ex: '1' para NF-e/1130 ou 1100). ATENÇÃO: A omissão da série correta gera erro 'Série: CodModDoc = 0 ou 55' ou rejeição fiscal.",
    inputSchema: {
        type: "object",
        properties: {
            nuNota: { type: "number", description: "Número Único da Nota origem" },
            codTipOper: { type: "number", description: "TOP de destino (Ex: 1002)" },
            serie: { type: "string", description: "Série do documento de destino" },
            dtFaturamento: { type: "string", description: "Data de faturamento (DD/MM/AAAA) - IGNORADO pela regra de negocio mas enviado" },
            dtSaida: { type: "string", description: "Data de saída (DD/MM/AAAA)" },
            itens: { type: "array", items: { type: "number" }, description: "Lista de Sequências dos itens a serem faturados. Se omitido, faturaTodosItens será true." }
        },
        required: ["nuNota", "codTipOper", "serie", "dtSaida"]
    }
},
    handler: async (args) => {
    // SelecaoDocumentoSP.faturar exige:
    // 1) envelope <serviceRequest><requestBody> (wrapServiceRequest)
    // 2) nó filho <notasComMoeda/> dentro de <notas>
    // 3) faturarTodosItens="true" pode NPE em algumas builds — preferir item a item
    //    quando args.itens for informado (estrutura: <nota NUNOTA><itens><item QTDFAT>SEQ</item>)
    const dtHoje = new Date().toLocaleDateString("pt-BR");
    const dataVal = args.dtSaida || dtHoje;
    const fatTodos = (!args.itens || args.itens.length === 0);

    let notaXml;
    if (fatTodos) {
        notaXml = `<nota>${args.nuNota}</nota>`;
    } else {
        let itensXml = "<itens>";
        for (const it of args.itens) {
            const seq = typeof it === "object" ? it.seq : it;
            const qtd = typeof it === "object" ? (it.qtd ?? 1) : 1;
            itensXml += `<item QTDFAT="${qtd}">${seq}</item>`;
        }
        itensXml += "</itens>";
        notaXml = `<nota NUNOTA="${args.nuNota}">${itensXml}</nota>`;
    }

    const rawXml =
        `<notas codTipOper="${args.codTipOper}" serie="${args.serie}" serieSeparacao=""` +
        ` dtFaturamento="${args.dtFaturamento || dataVal}" dtSaida="${dataVal}" dataValidada="true"` +
        ` umaNotaParaCada="false" tipoFaturamento="${args.tipoFaturamento || "TIPO_FATURAMENTO_ESTOQUE"}"` +
        ` faturarTodosItens="${fatTodos}">` +
        `<notasComMoeda/>${notaXml}</notas>`;

    const xml = wrapServiceRequest("SelecaoDocumentoSP.faturar", rawXml);
    const result = await callXml("SelecaoDocumentoSP.faturar", xml, { module: "mgecom" });
    return jsonResult(result.data);
    }
  }
];
