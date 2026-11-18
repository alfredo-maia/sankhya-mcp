# Estado da entrega e dos PRs

[Início](../README.md) · [Testes](testing.md) · [Instalação do ativador](../erp-activator/README.md)

PR #18 conferido em 17/11/2026: mesclado em `main` em 14/11/2026. A suíte completa foi repetida em 17/11 com a seleção do ativador por perfil. As evidências anteriores do gateway são de 12/11; elas não comprovam uma nova instalação do ativador. Consulte os links do GitHub para mudanças posteriores.

## Integração no Git

| PR | Papel na entrega | Situação verificada |
|---|---|---|
| [#16](https://github.com/alfredo-maia/sankhya-mcp/pull/16) | DMEXE para JAR/botão e componente de ativação preparado. | Mesclado em `feat/mge-servidor-log`; isso, isoladamente, não o colocou em `main`. |
| [#17](https://github.com/alfredo-maia/sankhya-mcp/pull/17) | Integração anterior da branch de upload/sessão. | Mesclado em `main`; não continha toda a entrega posterior do #16. |
| [#18](https://github.com/alfredo-maia/sankhya-mcp/pull/18) | Consolidação da entrega DMEXE, eventos/cache e documentação. | Mesclado em `main` em 14/11/2026. |

O PR #18 integrou a entrega que antes estava em uma branch intermediária. Integração no Git não confirma instalação do ativador ou validação funcional no ERP.

Não há workflow GitHub Actions nem merge automático configurados nesta revisão. Os resultados de testes foram obtidos localmente; não são um status de CI do GitHub. Nenhum novo release/tag é criado por esta revisão documental.

## Implementação e implantação

| Item | Evidência/estado registrado |
|---|---|
| Conector DMEXE | Código implementado para JAR, edição de botão e criação/edição/ativação de evento. |
| Gateway da implantação atual | Atualização de 17/11: seleção por perfil e diagnóstico local do ativador; a conferência local não comprova registro dos nós no ERP. |
| Testes Node | 21 execuções locais com ERP simulado passaram em 18/11/2026, incluindo criação de botões por DMEXE, seleção multicliente e RM em nó único. |
| Componente Java | Fonte e build local preparados; compatibilidade real precisa ser validada no cliente. |
| Download do ativador | [JAR 1.1.0, checksum e metadados](../erp-activator/artifacts/1.1.0/README.md) preparados nesta revisão; a versão 1.0.0 permanece preservada no histórico. |
| Instalação/registro Java | A versão 1.1.0 com autorização nativa está preparada; falta substituir o JAR 1.0 instalado e conferir a versão/registro em cada nó. Não foi enviada ao ERP nesta revisão. |
| Validação funcional | Não declarada aprovada pelos testes locais nem pelo dry-run do gateway. |

Os cenários previstos são Social com cluster e RM com nó único. A configuração esperada não substitui a detecção/confirmação do ERP, e nenhum desses nomes prova que o componente já esteja instalado.

## Limites conhecidos antes de habilitar o ativador

1. A seleção agora usa o perfil completo e confere a URL. Cada ambiente ainda precisa ter seu cadastro preenchido e habilitado; consulte [configuração](configuration.md#seleção-por-perfil-e-url). Esse cadastro não confirma o estado do registro no ERP.
2. A ponte local e o script de upload não encaminham `classesEsperadas` e não concluem o fluxo gerenciado atual; ver [JARs](jars.md).
3. O processador Java é registrado em memória e exige novo registro após reinício. Não há hook automático de inicialização.
4. O acesso privado ao classloader depende da versão do ERP e falha explicitamente quando incompatível.
5. DMEXE, PLSQL CLOB, XML DB e o gerador de chaves precisam existir e ser validados no cliente.

Um PR mesclado registra integração de código. Instalação no ERP, confirmação dos caches e teste funcional são etapas distintas, com evidências próprias.
