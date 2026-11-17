# Usar o MCP pelo agente

[Início](../README.md) · [Instalar o ativador](../erp-activator/README.md) · [Resolver uma falha](operations.md)

Os exemplos abaixo são pedidos para enviar ao agente que já tem o MCP conectado. Troque os campos entre colchetes pelos dados reais. O agente chama as ferramentas; você confere o plano e o resultado.

## 1. Confira a conexão

Peça:

> Liste as ferramentas disponíveis neste MCP e informe o perfil configurado. Antes de consultar o ERP, confira comigo o ambiente que vou usar. Não faça gravações.

As ferramentas dependem das permissões da sessão. Se as de escrita não aparecerem, confira a política do perfil com o administrador. Se houver falha de login, corrija a credencial antes de tentar outra vez.

Para usar a recarga por nó e o cache de eventos, conclua a [instalação do ativador](../erp-activator/README.md). Peça `mge_modulo_status_ativador` para conferir o cadastro local deste perfil: botão, módulo, URL validada e nós esperados. Se estiver ausente ou desabilitado, complete a [configuração por perfil](configuration.md#seleção-por-perfil-e-url); instalar o JAR no ERP não preenche esse cadastro automaticamente.

## 2. Prepare a alteração

Escolha o pedido abaixo que corresponde ao seu trabalho. Todos preparam a operação sem gravar.

### Subir um JAR de negócio

Tenha o arquivo, o código do módulo, o código do JAR e o SHA-256 revisado. Para conferir a nova versão pelo ativador, informe também os nomes completos das classes, incluindo o pacote.

> No ambiente [AMBIENTE], prepare somente o dry-run de mge_modulo_upload_jar para o módulo [CODMODULO] e JAR [CODJAR]. O arquivo está [NO SERVIDOR MCP / NO COMPUTADOR DO AGENTE], em [CAMINHO]. O SHA-256 revisado é [HASH COMPLETO] e as classes esperadas são [CLASSES]. Confira os vínculos com botões e eventos e informe se a ativação gerenciada está configurada para esta sessão. Não envie a escrita.

O local do arquivo muda a ferramenta usada para transmiti-lo. `caminhoArquivoLocal` é um caminho no servidor MCP. Se o arquivo estiver no computador do agente, ele precisa ser lido e enviado por esse runtime. Os atalhos locais atuais não enviam `classesEsperadas` e não concluem o fluxo gerenciado. Veja [argumentos e limites](jars.md).

### Alterar um botão

Tenha o código do botão e a alteração desejada. Para mudar uma classe Java, informe também o módulo e o nome completo da classe.

> No ambiente [AMBIENTE], leia a configuração do botão [IDBTNACAO] e prepare somente o dry-run de mge_tela_editar_botao para [ALTERAÇÃO]. Mostre a configuração atual, a proposta e as entidades que precisarão ser reiniciadas. Não execute o botão nem grave a alteração.

### Alterar um evento

Tenha o `NUEVENTO`, a entidade e os dados da alteração.

> No ambiente [AMBIENTE], leia o evento [NUEVENTO] da entidade [ENTIDADE] e prepare somente o dry-run de mge_tela_editar_evento para [ALTERAÇÃO]. Preserve os demais eventos e informe como será conferido o cache. Não grave nem altere a ativação de outro evento.

Para criar um evento, use `mge_dd_criar_evento` e informe o estado desejado. O exemplo em [eventos](events.md) prepara um evento inativo; o padrão da ferramenta é ativo quando esse campo é omitido.

## 3. Confira o plano antes de autorizar

Verifique se o dry-run aponta para o ambiente e os IDs corretos, se o arquivo/configuração corresponde à alteração e quais entidades serão afetadas. Um dry-run pode verificar o arquivo e consultar vínculos; ele não envia a escrita nem testa a regra de negócio.

Quando o plano estiver correto e a escrita estiver autorizada, peça a execução daquela operação específica. O agente precisa enviar `confirm=true`. Uma autorização para um ambiente não se estende aos outros.

## 4. Leia o resultado

| Campo da resposta | O que fazer |
|---|---|
| `dryRun=true` | Revisar o plano; a escrita ainda não foi enviada. |
| `gravadoNoBanco=true` | Considerar a gravação concluída e conferir a recarga. Não repetir a criação/upload. |
| `ativacaoRuntimeConfirmada=true` | O ativador confirmou o módulo e as classes nos nós esperados. Fazer o teste funcional. |
| `cacheEventos.confirmado=true` | O cache de eventos foi confirmado nos nós esperados. Fazer o teste da regra. |
| `isError=true` junto de `gravadoNoBanco=true` | Tratar como gravação com pendência. Retomar a recarga, sem repetir a escrita. |
| `gravadoNoBanco=null` | Conferir o estado antes de decidir por nova escrita; o resultado é desconhecido. |

O upload gerenciado também devolve `deploymentId`, o identificador usado para consultar ou retomar aquela implantação. Guarde-o com o resultado.

## 5. Se ficou pendente

Para um upload gerenciado, peça:

> Consulte o estado local do deployment [DEPLOYMENT_ID] com mge_modulo_status_deploy. Identifique a pendência e prepare a retomada com mge_modulo_ativar_jar, sem reenviar o JAR. Não execute até eu autorizar.

Se perdeu a resposta antes de receber esse ID, use `mge_modulo_listar_deploys` para localizar o registro pelo módulo/JAR e hash. Essas consultas leem o estado local; a retomada confere novamente o arquivo no ERP.

Para um evento já gravado, peça:

> Confira o evento [NUEVENTO] da entidade [ENTIDADE] e prepare somente a recarga com mge_dd_reiniciar_cache_eventos. Não crie nem edite outro evento.

A recarga depende do ativador configurado e registrado. Falta de confirmação de um nó precisa ser resolvida antes de considerar a propagação concluída. O [guia de recuperação](operations.md) explica as falhas parciais e o rollback explícito do JAR anterior.

## 6. Teste a regra no ERP

Depois da gravação e da recarga, execute o cenário funcional da demanda e registre o resultado. As ferramentas mantêm `validacaoFuncionalConfirmada=false`: elas não executam nem aprovam a regra de negócio. A confirmação do QA continua sendo uma etapa separada quando exigida pelo fluxo.
