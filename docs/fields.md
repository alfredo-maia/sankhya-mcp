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
