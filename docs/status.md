# Estado da entrega e dos PRs

[Início](../README.md) · [Testes](testing.md) · [Instalação do ativador](../erp-activator/README.md)

PR #18 conferido em 14/11/2026: aberto, em rascunho e com destino `main`. As evidências de testes e do gateway abaixo são da etapa de 12/11/2026; esta revisão não repetiu testes no ERP nem conferiu uma nova instalação. Consulte os links do GitHub para mudanças posteriores.

## Integração no Git

| PR | Papel na entrega | Situação verificada |
|---|---|---|
| [#16](https://github.com/alfredo-maia/sankhya-mcp/pull/16) | DMEXE para JAR/botão e componente de ativação preparado. | Mesclado em `feat/mge-servidor-log`; isso, isoladamente, não o colocou em `main`. |
| [#17](https://github.com/alfredo-maia/sankhya-mcp/pull/17) | Integração anterior da branch de upload/sessão. | Mesclado em `main`; não continha toda a entrega posterior do #16. |
| [#18](https://github.com/alfredo-maia/sankhya-mcp/pull/18) | Consolidação da entrega DMEXE, eventos/cache e documentação. | PR de integração contra `main`, mantido em rascunho para revisão/validação. |

O histórico foi alinhado com `main` sem mudar o conteúdo do código de execução. O PR #18 reúne as mudanças que ainda não tinham chegado à branch principal, evitando depender de uma branch intermediária como destino final.

Não há workflow GitHub Actions nem merge automático configurados nesta revisão. Os resultados de testes foram obtidos localmente; não são um status de CI do GitHub. Nenhum novo release/tag é criado por esta revisão documental.

## Implementação e implantação

| Item | Evidência/estado registrado |
|---|---|
| Conector DMEXE | Código implementado para JAR, edição de botão e criação/edição/ativação de evento. |
| Gateway da implantação atual | Recarregado e conferido por listagem/dry-run na etapa anterior; esta revisão documental não reinicia serviços. |
| Testes Node | 17 execuções locais com ERP simulado passaram. |
| Componente Java | Fonte e build local preparados; compatibilidade real precisa ser validada no cliente. |
| Download do ativador | [JAR 1.0.0, checksum e metadados](../erp-activator/artifacts/1.0.0/README.md) publicados na branch do PR #18. |
| Instalação/registro Java | Pendente no plano desta entrega: exige acesso autorizado, IDs reais e registro de todos os nós. |
| Validação funcional | Não declarada aprovada pelos testes locais nem pelo dry-run do gateway. |

Os cenários previstos são Social com cluster e RM com nó único. A configuração esperada não substitui a detecção/confirmação do ERP, e nenhum desses nomes prova que o componente já esteja instalado.

## Limites conhecidos antes de habilitar o ativador

1. O resolvedor dos perfis de agente cria processos com target `AGENT_ENV`, enquanto o exemplo do ativador traz `SOCIAL`/`RM`. A seleção multicliente por perfil/URL exige integração e validação; ver [configuração](configuration.md#limite-atual-dos-perfis-agent_env).
2. A ponte local e o script de upload não encaminham `classesEsperadas` e não concluem o fluxo gerenciado atual; ver [JARs](jars.md).
3. O processador Java é registrado em memória e exige novo registro após reinício. Não há hook automático de inicialização.
4. O acesso privado ao classloader depende da versão do ERP e falha explicitamente quando incompatível.
5. DMEXE, PLSQL CLOB, XML DB e o gerador de chaves precisam existir e ser validados no cliente.

Um PR mesclado registra integração de código. Instalação no ERP, confirmação dos caches e teste funcional são etapas distintas, com evidências próprias.
