# Estado da entrega e dos PRs

[Início](../README.md) · [Testes](testing.md) · [Instalação do ativador](../erp-activator/README.md)

Estado conferido em 18/11/2026. O PR #18 foi integrado em `main`; as correções posteriores estão no PR #19, em rascunho. As verificações locais e de compilação abaixo não constituem aprovação funcional no ERP.

## Integração no Git

| PR | Papel na entrega | Situação verificada |
|---|---|---|
| [#16](https://github.com/alfredo-maia/sankhya-mcp/pull/16) | DMEXE para JAR/botão e componente de ativação preparado. | Mesclado em `feat/mge-servidor-log`; isso, isoladamente, não o colocou em `main`. |
| [#17](https://github.com/alfredo-maia/sankhya-mcp/pull/17) | Integração anterior da branch de upload/sessão. | Mesclado em `main`; não continha toda a entrega posterior do #16. |
| [#18](https://github.com/alfredo-maia/sankhya-mcp/pull/18) | Consolidação da entrega DMEXE, eventos/cache e documentação. | Mesclado em `main` em 14/11/2026. |
| [#19](https://github.com/alfredo-maia/sankhya-mcp/pull/19) | Permissões/cache por perfil, autorização nativa do ativador, criação de botões e SQL por banco. | Aberto em rascunho; sem merge automático. |

O PR #18 integrou a entrega que antes estava em uma branch intermediária. Integração no Git não confirma instalação do ativador ou validação funcional no ERP.

O workflow [Testes MCP](../.github/workflows/tests.yml) executa a suíte nos PRs e em `main`. O status de cada execução deve ser conferido no GitHub; resultados locais não provam aprovação no CI. Não há merge automático ou release/tag criado por esse workflow.

## Implementação e implantação

| Item | Evidência/estado registrado |
|---|---|
| Conector DMEXE | Código implementado para JAR, criação/edição de botão e criação/edição/ativação de evento, com Oracle e SQL Server selecionados explicitamente. |
| Gateway da implantação atual | Seleção por perfil, diagnóstico local do ativador e seleção de banco; reconecte o cliente após atualização do gateway. |
| Testes Node | 24 cenários locais com ERP simulado; incluem dois dialetos e ativação/rollback com e sem cluster. Veja [evidências](testing.md). |
| Componente Java | Fonte e build local preparados; compatibilidade real precisa ser validada no cliente. |
| Download do ativador | [JAR 1.1.1, checksum e metadados](../erp-activator/artifacts/1.1.1/README.md); versões anteriores preservadas. |
| Instalação/registro Java | O operador já confirmou a versão 1.1.0 em um cluster; isso não confirma outros clientes. A 1.1.1 foi compilada, mas não instalada nesta revisão. |
| Validação funcional | Não declarada aprovada pelos testes locais nem pelo dry-run do gateway. |

Os cenários previstos são Social com cluster e RM com nó único. A configuração esperada não substitui a detecção/confirmação do ERP, e nenhum desses nomes prova que o componente já esteja instalado.

## Limites conhecidos antes de habilitar o ativador

1. A seleção agora usa o perfil completo e confere a URL. Cada ambiente ainda precisa ter seu cadastro preenchido e habilitado; consulte [configuração](configuration.md#seleção-por-perfil-e-url). Esse cadastro não confirma o estado do registro no ERP.
2. O conector local v2.0.0 e o script com `--classes` encaminham as classes ao fluxo gerenciado. Cópias embutidas no cadastro dos agentes precisam ser atualizadas e reconectadas; ver [JARs](jars.md).
3. O processador Java é registrado em memória e exige novo registro após reinício. Não há hook automático de inicialização.
4. O acesso privado ao classloader depende da versão do ERP e falha explicitamente quando incompatível.
5. DMEXE, campo de texto grande, suporte XML e gerador de chaves precisam existir na versão do cliente. O Oracle passou por compilação dos cinco blocos sem executá-los. SQL Server ainda exige homologação real.
6. Cada perfil precisa do tipo de banco confirmado; sem isso os caminhos DMEXE param antes de gravar.

Um PR mesclado registra integração de código. Instalação no ERP, confirmação dos caches e teste funcional são etapas distintas, com evidências próprias.
