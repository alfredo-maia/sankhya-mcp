# Campos do Construtor

[Início](../README.md) · [Operação](operations.md) · [Testes](testing.md)

## Tamanho físico e apresentação

O atributo `tamanho` é metadado do dicionário. A apresentação determina a capacidade usada pelo Construtor para criar uma coluna de texto:

| Tipo | Apresentação | Capacidade prevista |
|---|---|---|
| S | P, padrão | 100 |
| S | O, lista de opções | 10 |
| S | T, caixa de texto | 4000 |
| S | H, HTML | 4000 |

Para uma mensagem longa, use `tipoCampo=S`, `tipoApresentacao=T` e `tamanho=4000` em `mge_dd_criar_campo`. Em `mge_tela_criar_tabela`, o campo equivalente usa `tipo=S`, `apresentacao=T` e `tamanho=4000`.

As duas ferramentas recusam um tamanho acima da capacidade prevista antes de consultar ou gravar o ERP. O dry-run mostra `colunaPlanejada` ou `colunasPlanejadas`. Campos calculados não geram coluna física. A validação de criação não é aplicada ao registro de colunas físicas já existentes; nesse caso, os metadados precisam corresponder à estrutura lida do banco.

## Recusa ao salvar Campo

`mge_dd_criar_campo` e `mge_dd_editar_campo` usam `CRUDServiceProvider.saveRecord` na entidade `Campo`. Algumas instalações recusam essa gravação com “Erro interno. Não autorizado.”, inclusive para um usuário administrativo. Essa mensagem é diferente do problema de tamanho e da comparação da chave do ativador.

A ferramenta sinaliza `isError=true`, decodifica a mensagem e não repete login ou gravação. Respostas incompletas também não são tratadas como sucesso. O cadastro não é transferido automaticamente para SQL ou para outro serviço.

Confira a coluna física e o dicionário antes de agir. Revise a autorização do serviço com o administrador ou conclua pelo Construtor com os metadados revisados. A ferramenta `mge_tela_importar_metadados` importa todo o conteúdo informado, inclusive outros objetos presentes no XML; ela exige revisão própria e não deve ser usada como fallback automático. Não remova e recrie um campo para resolver uma recusa de autorização.

A correção do MCP melhora a validação e o retorno; não concede permissões no ERP. Os testes usam HTTP simulado e não criam colunas reais.

### Causa na 4.36 e o caminho relay

Desde a 4.36, `ValidadorAcessosCrud.checkSaveAcess` recusa gravar 4 entidades de dicionário — `Campo`, `BotaoAcao`, `EventoProgramavel` e `ArquivoModulo` — **apenas quando a sessão é mobile** (`AuthenticationInfo.isMobileLogin()==true`) e a flag de JVM `snk.block.create.btn.action.api` está ligada. Essa flag é `static final`, lida no boot, com **default `true`** na 4.36b145 (confirmado no bytecode de `mge-modelcore-4.36b145.jar`). O MCP autentica tudo por `MobileLoginSP.login`, que marca a sessão como mobile incondicionalmente; o antigo login não-mobile `mge.login` foi removido na 4.36. Por isso o `saveRecord` externo de `Campo` bate na trava.

O único contexto não-mobile da 4.36 é o `ServiceCaller` (chamada interna). O ativador 1.3.0 expõe a operação `SAVE_RECORD` (`McpRelayAction`), que grava por dentro do ERP via `ServiceCaller` (`mobileLogin=false`), passando limpo pela validação — sem desligar o controle do Sankhya.

No MCP, `SANKHYA_WRITE_STRATEGY` escolhe o caminho da escrita de dicionário:

| Valor | Comportamento |
|---|---|
| `auto` (default) | relay só para as entidades travadas, quando `SANKHYA_RELAY_ACTION_ID` está configurado; senão `saveRecord` direto. |
| `relay` | sempre relay (erro se não configurado/falhar). |
| `direct` | sempre `saveRecord` direto (comportamento antigo; bate na trava 4.36). |

O relay reaproveita o botão do `McpRelayAction` (`SANKHYA_RELAY_ACTION_ID`). As validações do lado Node (`ddl-guard`, `colunaPlanejada`, dry-run) e a conferência pós-escrita continuam no MCP, antes e depois do relay.

**Onde configurar:** essas variáveis são lidas pelo **processo do servidor MCP** (o gateway `sankhya-mcp-http.service`, via `EnvironmentFile=.env`), herdadas por cada filho `index.js`. **Não** são variáveis do agente no Multica — o Multica só envia a identidade (url, usuário, senha, `X-Sankhya-Allow-Write`). Como o gateway é multi-target, cada chave aceita um override por target, com fallback para a global: `SANKHYA_<TARGET>_RELAY_ACTION_ID`, `SANKHYA_<TARGET>_WRITE_STRATEGY` (ex.: `SANKHYA_SOCIAL_RELAY_ACTION_ID`). Use a forma por-target para não misturar o botão de um ERP com o de outro.
