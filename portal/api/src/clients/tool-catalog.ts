/**
 * Catálogo das ferramentas (tools) expostas pelo MCP Sankhya, espelhando a
 * política central `core/tool-policy.js` (READ_TOOLS = leitura; o resto grava
 * ou executa rotina). Serve ao teste de conexão para validar, de forma NÃO
 * destrutiva, quais tools ficam disponíveis para o cliente:
 *
 *   - tools de LEITURA  -> exercidas pelo canal que elas usam (login/SQL/CRUD),
 *                          sem gravar nada na base do cliente;
 *   - tools de ESCRITA  -> listadas como presentes, porém NÃO exercidas (não
 *                          podem ser testadas sem alterar dados do cliente).
 *
 * `probe` indica qual sonda de leitura valida o grupo:
 *   auth    -> MobileLoginSP.login (sessão MGE)
 *   sql     -> DbExplorerSP.executeQuery (SELECT somente leitura)
 *   dataset -> CRUDServiceProvider.loadRecords (leitura via dataSet)
 *   local   -> ferramenta local do MCP / diagnóstico (independe do ERP)
 */
export type ProbeKey = 'auth' | 'sql' | 'dataset' | 'local';
export type ToolAccess = 'read' | 'write' | 'local';

export interface ToolGroup {
  id: string;
  label: string;
  probe: ProbeKey;
  read: string[];
  write: string[];
}

export const TOOL_GROUPS: ToolGroup[] = [
  {
    id: 'sessao',
    label: 'Sessão & login',
    probe: 'auth',
    read: ['mge_mobile_login', 'mge_session_status'],
    write: [],
  },
  {
    id: 'consulta-sql',
    label: 'Consulta SQL (DbExplorer)',
    probe: 'sql',
    read: ['mge_dbexplorer_query', 'mge_certificacao_regras'],
    write: [],
  },
  {
    id: 'registros',
    label: 'Leitura de registros (CRUD / dataSet)',
    probe: 'dataset',
    read: ['mge_crud_find', 'mge_crud_load_records'],
    write: [],
  },
  {
    id: 'dicionario',
    label: 'Dicionário de dados',
    probe: 'sql',
    read: ['mge_dd_listar_tabelas', 'mge_dd_listar_campos'],
    write: [
      'mge_dd_criar_tabela_personalizada',
      'mge_dd_remover_tabela_personalizada',
      'mge_dd_criar_campo',
      'mge_dd_editar_campo',
      'mge_dd_remover_campo',
      'mge_dd_criar_vinculo',
    ],
  },
  {
    id: 'eventos',
    label: 'Eventos',
    probe: 'sql',
    read: ['mge_dd_listar_eventos'],
    write: [
      'mge_dd_criar_evento',
      'mge_dd_ativar_desativar_evento',
      'mge_dd_remover_evento',
      'mge_dd_reiniciar_cache_eventos',
    ],
  },
  {
    id: 'botoes',
    label: 'Botões de ação',
    probe: 'sql',
    read: ['mge_dd_listar_botoes'],
    write: [
      'mge_dd_criar_botao',
      'mge_dd_remover_botao',
      'mge_executar_botao_acao',
      'mge_action_button',
    ],
  },
  {
    id: 'acoes-agendadas',
    label: 'Ações agendadas',
    probe: 'sql',
    read: ['mge_aag_listar'],
    write: ['mge_aag_criar', 'mge_aag_ativar_desativar', 'mge_aag_remover'],
  },
  {
    id: 'construtor-telas',
    label: 'Construtor de telas',
    probe: 'sql',
    read: [
      'mge_tela_buscar_atributos_campo',
      'mge_tela_buscar_painel_filtros',
      'mge_tela_carregar_campos_apresentacao',
      'mge_tela_carregar_campos_tabela',
      'mge_tela_listar_categorias',
      'mge_tela_buscar_filtro_formulario',
      'mge_tela_ler_config_pesquisa',
      'mge_tela_exportar_entidade',
      'mge_tela_ajuda_abrir',
      'mge_tela_listar_telas',
      'mge_tela_listar_opcoes',
      'mge_tela_listar_propriedades_campo',
      'mge_tela_listar_ligacoes',
      'mge_tela_listar_classes_modulo',
      'mge_tela_procedure_existe',
    ],
    write: [
      'mge_tela_salvar_painel_filtros',
      'mge_tela_salvar_atributos_campo',
      'mge_tela_definir_valor_padrao_not_null',
      'mge_tela_salvar_campo_apresentacao_ligacao',
      'mge_tela_salvar_atributos_tabela',
      'mge_tela_definir_opcao_padrao',
      'mge_tela_definir_campo_pk',
      'mge_tela_remover_campo_pk',
      'mge_tela_converter_para_view',
      'mge_tela_importar_campo_ligado',
      'mge_tela_salvar_filtro_formulario',
      'mge_tela_salvar_config_pesquisa',
      'mge_tela_criar_formulario_processo',
      'mge_tela_ajuda_remover',
      'mge_tela_registrar_tabela_existente',
      'mge_tela_criar_tabela',
      'mge_tela_importar_metadados',
      'mge_tela_ajuda_salvar',
    ],
  },
  {
    id: 'telas-entidades',
    label: 'Telas / entidades',
    probe: 'sql',
    read: ['mge_tela_verificar_view'],
    write: [
      'mge_tela_reiniciar_entidade',
      'mge_tela_checar_integridade_campos',
      'mge_tela_importar_campos_fisicos',
    ],
  },
  {
    id: 'menu',
    label: 'Menu',
    probe: 'sql',
    read: ['mge_menu_listar_pastas', 'mge_menu_localizar_lancador'],
    write: [
      'mge_menu_criar_pasta',
      'mge_menu_criar_lancador_tela_adicional',
      'mge_menu_criar_lancador_dashboard',
      'mge_menu_remover_item',
    ],
  },
  {
    id: 'modulos',
    label: 'Módulos (JAR)',
    probe: 'sql',
    read: [
      'mge_modulo_listar',
      'mge_modulo_baixar_jar',
      'mge_modulo_descompilar_jar',
      'mge_modulo_ler_classe',
      'mge_modulo_buscar_codigo',
      'mge_modulo_status_deploy',
      'mge_modulo_status_ativador',
      'mge_modulo_listar_deploys',
    ],
    write: [
      'mge_modulo_salvar',
      'mge_modulo_remover_jar',
      'mge_modulo_remover',
      'mge_modulo_upload_jar',
    ],
  },
  {
    id: 'preferencias',
    label: 'Preferências',
    probe: 'sql',
    read: ['mge_pref_ler'],
    write: ['mge_pref_salvar', 'mge_pref_remover'],
  },
  {
    id: 'dashboards',
    label: 'Dashboards & gadgets',
    probe: 'sql',
    read: ['mge_dashboard_get_layout', 'mge_gadget_download_xml'],
    write: [],
  },
  {
    id: 'vendas',
    label: 'Vendas / faturamento',
    probe: 'dataset',
    read: ['mge_consulta_produtos', 'mge_kardex_gerar', 'mge_simular_valores_nota'],
    write: ['mge_cac_incluir_nota', 'mge_cac_confirmar_nota', 'mge_faturar_nota'],
  },
  {
    id: 'nfe',
    label: 'NF-e / DMEXE',
    probe: 'sql',
    read: [],
    write: ['mge_nfe_gerar_lote', 'mge_dmexe'],
  },
  {
    id: 'servidor-log',
    label: 'Servidor / log',
    probe: 'sql',
    read: ['mge_servidor_log'],
    write: [],
  },
  {
    id: 'guias',
    label: 'Guias',
    probe: 'local',
    read: ['mge_guia'],
    write: [],
  },
  {
    id: 'gateway',
    label: 'Gateway (diagnóstico)',
    probe: 'local',
    read: ['mge_gateway_status', 'mge_gateway_probe'],
    write: [],
  },
  {
    id: 'generico',
    label: 'Serviço genérico (escape hatch)',
    probe: 'sql',
    read: [],
    write: ['mge_generic_raw_service'],
  },
];
