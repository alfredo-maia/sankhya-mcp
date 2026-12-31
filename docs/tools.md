# Ferramentas e recursos

[Início](../README.md) · [JARs](jars.md) · [Eventos](events.md)

`tools/list` é a fonte da lista disponível para uma sessão. Ferramentas de escrita são ocultadas/bloqueadas quando a política do processo é somente leitura.

## Famílias

| Família | Exemplos | Implementação |
|---|---|---|
| Consulta | `mge_dbexplorer_query`, `mge_crud_find`, `mge_crud_load_records` | [Consultas](../tools/dbexplorer-crud.js) |
| Construtor de Telas | Tabelas, campos, opções, propriedades e vínculos | [Construtor](../tools/construtor-telas.js), [CRUD do dicionário](../tools/construtor-telas-crud.js) |
| Módulos Java | Listagem, upload e gerenciamento de módulos | [Módulos](../tools/modulos.js), [upload](../tools/modulo-java.js) |
| Ativação/recuperação | Estados, retomada e rollback de JAR | [Ativação](../tools/module-activation.js) |
| Botões | Listagem, criação, execução e remoção | [Botões](../tools/botoes.js) |
| Eventos | Listagem, criação, ativação e recuperação do cache | [Eventos](../tools/eventos.js) |
| Dashboards/gadgets | Layout e XML de configuração | [Dashboards](../tools/dashboard-gadget.js) |
| Menu e preferências | Lançadores, pastas e parâmetros | [Menu](../tools/menu.js), [preferências](../tools/preferencias.js) |
| Rotinas específicas | Vendas, NF-e e ações agendadas | [Vendas](../tools/vendas.js), [NF-e/DMEXE](../tools/nfe-dmexe.js), [agendador](../tools/acoes-agendadas.js) |
| Diagnóstico | `mge_servidor_log` | [Log do ERP](../tools/servidor-log.js) |
| Serviços não mapeados | `mge_generic_raw_service` | [Serviço genérico](../tools/generic.js) |

## Operações de implantação

| Ferramenta | Finalidade |
|---|---|
| `mge_certificacao_regras` | Regras da Central de Certificações de um usuário e o filtro que elas gerariam numa tabela (somente leitura). |
| `mge_modulo_upload_jar` | Preparar/gravar um JAR; pode usar ativação gerenciada quando configurada. |
| `mge_modulo_baixar_jar` | Baixar o JAR gravado no ERP por link temporário (somente leitura). |
| `mge_modulo_descompilar_jar` | Descompilar o JAR com o JADX: resumo do módulo e link do fonte (somente leitura). |
| `mge_modulo_ler_classe` | Ler uma classe ou recurso do JAR descompilado (somente leitura). |
| `mge_modulo_buscar_codigo` | Procurar um texto no JAR descompilado (somente leitura). |
| `mge_modulo_listar_deploys` | Recuperar IDs de registros locais recentes. |
| `mge_modulo_status_deploy` | Ler o estado local de um deployment. |
| `mge_modulo_status_ativador` | Conferir o cadastro local selecionado por perfil/URL, sem chamar o ERP. |
| `mge_modulo_ativar_jar` | Conferir o BLOB e retomar ativação, sem reenviar o arquivo. |
| `mge_modulo_reverter_jar` | Restaurar explicitamente o backup anterior e ativá-lo. |
| `mge_modulo_registrar_ativador` | Registrar o processador no nó que atender a chamada. |
| `mge_modulo_invalidar_cache` | Invalidar o cache do módulo SOMENTE no nó atendente (local, confirmado). Para nó único ou diagnóstico. |
| `mge_modulo_invalidar_cluster` | Invalidar o cache em CADA nó por chamada direta ao IP, com confirmação por nó. Exige expectedNodes e que o MCP alcance os nós (VPN). |
| `mge_modulo_invalidar_cluster_interno` | Igual, SEM VPN: uma chamada pela URL pública e o ERP faz o fan-out interno na LAN. Requer ativador 1.8.0+; o MCP envia a credencial que já tem (sem -D, sem reiniciar nós). |
| `mge_dd_reiniciar_cache_eventos` | Retomar o reset dos eventos sem repetir a escrita. |

As ferramentas de estado local não consultam o ERP e não provam que outra implantação não tenha mudado o banco depois. As demais operações acima estão sujeitas à política de escrita, mesmo quando alteram apenas caches.

## Quais escritas usam DMEXE

| Operação | Caminho atual |
|---|---|
| Upload de JAR | DMEXE → `TSIJAR`. |
| Criação/edição de botão | DMEXE → `TSIBTA`. |
| Criação/edição/ativação de evento | DMEXE → `TSIEVP`. |
| Remoção de botão | Serviço nativo existente. |
| Remoção de evento | Serviço nativo existente. |

Isso não converte todo CRUD em SQL. Campos e tabelas adicionais continuam seguindo o Construtor de Telas para manter o Dicionário de Dados coerente.

## Guias disponíveis ao agente

Use `mge_guia` para obter orientações do conector por assunto. `resources/list` e `resources/read` também publicam, entre outros:

- `sankhya://guides/upload-jar`
- `sankhya://guides/save-record`
- `sankhya://guides/construtor-telas/<tema>`

Ler um guia não grava dados. O cliente decide quando ler recursos; informações essenciais também estão nas descrições das ferramentas.

## Corpo dos serviços nativos

Para `CRUDServiceProvider.saveRecord`, o guia de runtime documenta `entity/fieldset`, chave de alteração e retorno das PKs. A grafia nativa `foreingKey` não é equivalente a `foreignKey`. Já `DatasetSP.save` tem outro formato de corpo/retorno.

Consulte o guia e o dry-run em vez de adaptar um payload de outro serviço. Enviar base64 diretamente ao campo BLOB não substitui o upload especializado.

## Ações em nota: MD-e e exclusão

- `mge_mde_registrar_evento`: registra ciência, confirmação, desconhecimento ou operação não realizada, como o botão "MD-e" da Central de Notas. Aceita uma nota, uma lista ou a chave. Envia evento à SEFAZ do ambiente configurado em `TGFEMP.NFE`.
- `mge_nota_excluir`: exclui a nota pela rotina da Central de Notas. Recusa NF-e autorizada e nota com livro fiscal.

As duas mostram a prévia sem `confirm=true` e conferem o banco depois de executar. Detalhes: [SPEC 218](specs/218-mde-excluir-nota.md).
