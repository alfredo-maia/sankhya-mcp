// Guia MCP do Construtor de Telas (sankhya://guides/construtor-telas).
export const construtorTelasGuide = {
    uri: "sankhya://guides/construtor-telas",
    name: "construtor-telas",
    description: "Construtor de Telas (TelasAdicionais): ordem correta para criar tabela/tela AD_, campos e ligações; o que cada ferramenta mge_tela_*/mge_dd_* faz; como cadastrar tabela criada por DDL.",
    mimeType: "text/markdown"
};

export const construtorTelasGuideText = `# Construtor de Telas pelo MCP Sankhya

Tela no Sankhya: Configurações » Avançado » Construtor de Telas
(resource br.com.sankhya.core.cfg.TelasPersonalizadas, serviço TelasAdicionais).
Uma tabela AD_ só funciona como tela e como entidade (JapeFactory.dao("AD_X"),
eventos, botões) se estiver no Dicionário de Dados: TDDTAB, TDDINS e TDDCAM.

## Regra principal

Tabela e colunas de tela nascem pelo Construtor, não por DDL solto.
O próprio Sankhya executa o CREATE TABLE e os ALTER TABLE quando você grava o
dicionário. CREATE TABLE por mge_dmexe deixa a tabela fora do dicionário.

## Criar tabela nova (caminho certo)

1. mge_dd_criar_tabela_personalizada: grava o dicionário e faz CREATE TABLE AD_<NOME>
   só com a PK. Devolve o número da instância (NUINSTANCIA).
2. mge_dd_criar_campo, uma vez por coluna: grava TDDCAM e faz ALTER TABLE ADD.
   Tipos: S texto, I inteiro, F decimal, D data, H data e hora, T hora, C CLOB, B BLOB.
3. mge_dd_criar_vinculo: ligação com outra entidade (TDDLIG) e FK física.
   mge_tela_importar_campo_ligado faz o campo e a ligação de uma vez (ex.: CODPARC
   ligado a Parceiro), mas não aceita CLOB/BLOB e a coluna não pode existir.
4. Ajustes: mge_tela_salvar_atributos_campo (visível, obrigatório, aba, grupo,
   NOT NULL), mge_tela_salvar_campo_apresentacao_ligacao, mge_tela_salvar_atributos_tabela,
   mge_tela_definir_opcao_padrao, mge_tela_salvar_painel_filtros, mge_tela_salvar_config_pesquisa.
5. mge_tela_reiniciar_entidade para o servidor recarregar a definição.
6. Confira com mge_dd_listar_tabelas e mge_dd_listar_campos.

Só depois disso crie Módulo Java, botões (mge_dd_criar_botao) e eventos que usam a tabela.

## A tabela já foi criada por DDL

createUserTable recusa (CORE_E03093, a tabela já existe). importarCamposAdicionais
(mge_tela_importar_campos_fisicos) também não resolve: ele só importa colunas que têm
cadastro legado em TSICOL e devolve importado="false" numa tabela de DDL.

Use mge_tela_registrar_tabela_existente:
1. Leia a estrutura: mge_dbexplorer_query em USER_TAB_COLUMNS (colunas e tipos) e
   USER_CONSTRAINTS/USER_CONS_COLUMNS (PK e FKs).
2. Chame sem confirm, com todas as colunas e a PK completa, e revise o metadata.xml.
3. Chame com confirm=true. O Sankhya confere a PK, não recria a tabela e só acrescenta
   colunas listadas que faltarem. Grava TDDTAB, TDDINS, TDDCAM, TDDPCO e TDDOPC.
4. FK já criada pelo DDL: não mande em ligacoes (o Sankhya tentaria criar outra FK e o
   Oracle recusaria com ORA-02275). Crie a ligação no dicionário depois.
5. mge_tela_reiniciar_entidade e mge_dd_listar_campos para conferir.

Alternativa: remover a tabela vazia (DROP TABLE) e refazê-la pelo caminho certo.

## Levar uma tela de uma base para outra

mge_tela_exportar_entidade (devolve o metadata.xml) na origem e
mge_tela_importar_metadados no destino. Revise o XML antes: ele pode trazer botões,
eventos, triggers e procedures junto.

## Ferramentas destrutivas

- mge_dd_remover_tabela_personalizada: apaga o dicionário e faz DROP TABLE.
- mge_tela_converter_para_view: faz DROP TABLE CASCADE CONSTRAINTS e cria uma VIEW. Os dados se perdem.
- mge_tela_definir_valor_padrao_not_null: altera as linhas nulas da tabela.
- mge_tela_salvar_painel_filtros: substitui todos os filtros da tela.

## Mapa de serviços TelasAdicionais

| Serviço | Ferramenta | Efeito |
|---|---|---|
| createUserTable | mge_dd_criar_tabela_personalizada | dicionário + CREATE TABLE |
| createUserTableFormulariosProcesso | mge_tela_criar_formulario_processo | idem, formulário de processo (Flow) |
| importarEntidade | mge_tela_registrar_tabela_existente, mge_tela_importar_metadados | dicionário a partir de metadata.xml |
| exportarEntidade | mge_tela_exportar_entidade | gera metadata.xml (leitura) |
| createUserRelationship | mge_dd_criar_vinculo | TDDLIG + FK |
| importField | mge_tela_importar_campo_ligado | campo + ligação + ALTER ADD |
| importarCamposAdicionais | mge_tela_importar_campos_fisicos | colunas legadas TSICOL, sem DDL |
| removerCamposSemTabela | mge_tela_checar_integridade_campos | remove do dicionário colunas que sumiram |
| removeUserTable | mge_dd_remover_tabela_personalizada | dicionário + DROP TABLE |
| restartEntity | mge_tela_reiniciar_entidade | recarrega a entidade |
| verificaSeEhView | mge_tela_verificar_view | leitura |
| converterTabelaParaView | mge_tela_converter_para_view | DROP TABLE + CREATE VIEW |
| definirCampoComoPK / removerCampoPK | mge_tela_definir_campo_pk / mge_tela_remover_campo_pk | PK lógica de VIEW |
| carregarCamposTabela | mge_tela_carregar_campos_tabela | leitura |
| buscaAtributosCamposAdicionais / salvaAtributosCamposAdicionais | mge_tela_buscar_atributos_campo / mge_tela_salvar_atributos_campo | TDDPCO; nullable faz ALTER |
| saveDefaultValueAndSetNotNull | mge_tela_definir_valor_padrao_not_null | UPDATE + ALTER NOT NULL |
| carregarCamposApresentacao / salvarCampoApresentacaoRelacionamento | mge_tela_carregar_campos_apresentacao / mge_tela_salvar_campo_apresentacao_ligacao | campo mostrado na ligação |
| saveAtributosTabelaPersonalizada | mge_tela_salvar_atributos_tabela | expressão e campo de apresentação |
| setOpcaoPadrao | mge_tela_definir_opcao_padrao | opção padrão |
| buscarAtributosFiltro / salvarAtributosFiltro | mge_tela_buscar_painel_filtros / mge_tela_salvar_painel_filtros | painel de filtros |
| managesInstanceProperties | mge_tela_ler_config_pesquisa / mge_tela_salvar_config_pesquisa | ordenação e limite da pesquisa |
| buscarInstanciasByPk / salvarLigacaoInstancias | mge_tela_buscar_filtro_formulario / mge_tela_salvar_filtro_formulario | filtro entre formulários |
| getCategories / getCategoriesFormulariosProcesso | mge_tela_listar_categorias | leitura |
| HelpTelasAdicionaisSP.abreArquivo / salvaArquivo / deletaPasta | mge_tela_ajuda_abrir / mge_tela_ajuda_salvar / mge_tela_ajuda_remover | PDF de ajuda da tela |

## Funções da tela gravadas pelo CRUD do dicionário

| Função na tela | Ferramentas | Guia (mge_guia tema=) |
|---|---|---|
| Lista e cabeçalho das telas | mge_tela_listar_telas, mge_tela_editar_tela | telas |
| Campos: ordem | mge_tela_ordenar_registros | campos |
| Lista de opções do campo | mge_tela_listar_opcoes, mge_tela_salvar_opcao, mge_tela_remover_opcao, mge_tela_definir_opcao_padrao | opcoes |
| Propriedades do campo | mge_tela_listar_propriedades_campo, mge_tela_salvar_atributos_campo, mge_tela_remover_propriedade_campo | propriedades |
| Ligações | mge_tela_listar_ligacoes, mge_dd_criar_vinculo, mge_tela_editar_ligacao, mge_tela_remover_ligacao | ligacoes |
| Botões e eventos | mge_tela_editar_botao, mge_tela_editar_evento, mge_tela_listar_classes_modulo, mge_tela_criar_procedure_padrao, mge_tela_procedure_existe, mge_tela_apagar_procedure | botoes-eventos |
| Lançador no menu | mge_menu_listar_pastas, mge_menu_criar_lancador_tela_adicional, mge_menu_localizar_lancador, mge_menu_renomear_item, mge_menu_remover_item | telas |

Detalhes, regras e erros de cada assunto: ferramenta mge_guia com o tema, ou o resource
sankhya://guides/construtor-telas/<tema>.

Toda escrita começa em dry-run: chame sem confirm, revise o XML e só então confirm=true.
`;
