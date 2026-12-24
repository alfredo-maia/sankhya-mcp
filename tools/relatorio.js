// Tool: mge_relatorio_gerar — painel em imagem (PNG) e relatório em PDF, com os números da própria
// consulta ao ERP. Cálculo em core/relatorio.js, desenho em core/relatorio-desenho.js.
import { callXml, errorResult } from "../core/http.js";
import { ARQUIVO_URI, nomeSeguro } from "../core/arquivos.js";
import { chaveDaEntidade, criterioComLigacoes } from "./crud-resumo.js";

export default [
  {
    definition: {
    name: "mge_relatorio_gerar",
    description: "Gera um relatório com gráfico: imagem para ler no celular (total, comparação, evolução no tempo e ranking em barras) e/ou PDF (o mesmo, mais a tabela completa), com a marca da empresa, ou planilha Excel. Use quando pedirem gráfico, dashboard, painel, relatório, PDF ou Excel. A ferramenta lê TODOS os registros do filtro e desenha com esses números: não é preciso chamar mge_crud_resumir antes, e nenhum valor é informado por quem chama (só a meta, quando a pessoa disser). Devolve o resumo dos números e o link do arquivo. Os argumentos de leitura (rootEntity, criteriaExpression, parameters) são os do mge_crud_resumir.",
    inputSchema: {
        type: "object",
        properties: {
            titulo: { type: "string", description: "Assunto do relatório (ex.: Vendas por vendedor). Sem valores nem emoji." },
            subtitulo: { type: "string", description: "Período (ex.: Novembro de 2026)" },
            filtros: { type: "string", description: "Filtros usados, em português (ex.: empresa 1, TOPs 55 e 97). Aparece no rodapé." },
            ranking: { type: "string", enum: ["barras", "colunas", "rosca", "abc", "comparado"], description: "Forma do ranking. barras (padrão): muitos itens ou nomes longos. colunas: até 8 itens de nome curto. rosca: divisão de um todo em poucas partes (pizza). abc: curva ABC, quem concentra 80% do valor. comparado: cada item neste período e no comparado, lado a lado (exige parametrosComparacao)." },
            evolucao: { type: "string", enum: ["linha", "colunas"], description: "Forma da linha do tempo. Padrão: linha. colunas: poucos meses ou dias." },
            empilharPor: { type: "string", description: "Divide por cor as barras do ranking, ou as colunas da evolução quando não há agruparPor (ex.: Empresa.NOMEFANTASIA). Só com ranking barras ou colunas." },
            rotuloEmpilhar: { type: "string", description: "Nome dessa divisão (ex.: Empresa)" },
            meta: { type: "number", description: "Meta do total, só se a PESSOA disse o valor nesta conversa ou em lembrança dela. Nunca suponha." },
            rotuloMeta: { type: "string", description: "Nome da meta (ex.: Meta de novembro)" },
            formato: { type: "string", enum: ["imagem", "pdf", "ambos", "excel"], description: "Padrão: imagem. excel: planilha .xlsx com todos os grupos e números somáveis, sem gráfico. Use pdf quando pedirem PDF, relatório para imprimir ou a lista completa." },
            rootEntity: { type: "string", description: "Entidade raiz (ex.: CabecalhoNota, Financeiro, ItemNota)" },
            criteriaExpression: { type: "string", description: "Filtro com '?' nas datas e valores (ex.: this.DTNEG >= ? AND this.DTNEG < ? AND this.TIPMOV = 'V')" },
            parameters: { type: "array", items: { type: "object", properties: { type: { type: "string" }, value: {} } }, description: "Parâmetros dos '?' (type I, S, F, D; datas dd/mm/aaaa)" },
            agruparPor: { type: "array", items: { type: "string" }, description: "Ranking: o código e o nome, nesta ordem (ex.: [\"CODVEND\", \"Vendedor.APELIDO\"]), ou um campo só. Vazio = sem ranking." },
            somar: { type: "array", items: { type: "string" }, description: "Um campo numérico (ex.: [\"VLRNOTA\"]). Vazio = conta registros." },
            evolucaoPor: { type: "string", description: "Linha do tempo: campo de data da entidade com :dia, :mes ou :ano (ex.: DTNEG:mes)" },
            parametrosComparacao: { type: "array", items: { type: "object", properties: { type: { type: "string" }, value: {} } }, description: "Mesma lista de parameters, com as datas do período a comparar (mesmo filtro). Compare períodos de mesma duração." },
            rotuloComparacao: { type: "string", description: "Nome do período comparado (ex.: outubro de 2026)" },
            rotuloValor: { type: "string", description: "Nome do valor somado (ex.: Total vendido)" },
            rotuloRegistros: { type: "string", description: "Nome dos registros contados (ex.: Notas)" },
            rotuloGrupo: { type: "string", description: "Nome do agrupamento (ex.: Vendedor)" },
            unidade: { type: "string", enum: ["reais", "numero"], description: "Como mostrar o valor. Padrão: reais para campos VLR*." },
            limite: { type: "integer", description: "Barras do ranking (padrão 10, máximo 15); o resto vira Outros" }
        },
        required: ["titulo", "rootEntity"]
    }
},
    handler: async (args) => {
    const { _marca, ...pedido } = args ?? {}; // só o gateway preenche: marca da empresa e aviso de restrição
    // o desenho só é carregado no primeiro relatório: quem não usa não paga a memória dele
    const { montarRelatorio, validarRelatorio } = await import("../core/relatorio.js");
    const a = validarRelatorio(pedido);
    if (a.erro) return errorResult(a.erro);
    const t = await criterioComLigacoes(a.criteriaExpression, a.rootEntity);
    if (t.erro) return errorResult(t.erro);
    a.criteriaExpression = t.expressao;
    try {
        const r = await montarRelatorio(a, {
            chave: (ent) => chaveDaEntidade(ent),
            loadRecords: async (xml) => (await callXml("CRUDServiceProvider.loadRecords", xml, { module: "mge" })).data,
        }, { marca: _marca ?? null, restrito: _marca?.restrito === true });
        if (r.vazio) return { content: [{ type: "text", text: JSON.stringify({ titulo: a.titulo, registros: 0, aviso: "Nenhum registro com esse filtro; nenhum arquivo foi gerado." }) }] };
        const nome = nomeSeguro(a.titulo + (a.subtitulo ? `-${a.subtitulo}` : "")).slice(0, 70);
        const recurso = (ext, mimeType, dados) => ({ type: "resource", resource: { uri: `${ARQUIVO_URI}${nome}.${ext}`, mimeType, blob: dados.toString("base64") } });
        const content = [{ type: "text", text: JSON.stringify(r.resumo, null, 2) }];
        if (a.formato === "excel") {
            const { gerarXlsx } = await import("../core/xlsx.js");
            content.push(recurso("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", gerarXlsx(r.planilha)));
            return { content };
        }
        const { desenharImagem, desenharPdf } = await import("../core/relatorio-desenho.js");
        if (a.formato !== "pdf") content.push(recurso("png", "image/png", desenharImagem(r.desenho)));
        if (a.formato !== "imagem") content.push(recurso("pdf", "application/pdf", await desenharPdf(r.desenho)));
        return { content };
    } catch (e) {
        return errorResult(`Relatório não gerado: ${e.message}`);
    }
    }
  }
];
