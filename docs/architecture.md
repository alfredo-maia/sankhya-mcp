# Arquitetura

[Início](../README.md) · [Configuração](configuration.md) · [Operação](operations.md)

```mermaid
flowchart LR
    C["Cliente MCP"] -->|stdio| S["index.js"]
    C -->|HTTP com Bearer| G["http-server.js"]
    G -->|processo upstream| S
    S --> N["Serviços nativos do Sankhya"]
    S --> D["Ponte DMEXE"]
    D --> B[(Oracle)]
    S --> A["Ativador Java opcional"]
    A --> B
    A --> V["Confirmação local ou por nó"]
```

## Responsabilidades

| Componente | Responsabilidade |
|---|---|
| [index.js](../index.js) | Agrega ferramentas/recursos e aplica a política de chamadas. |
| [http-server.js](../http-server.js) | Autentica o transporte HTTP e gerencia sessões e upstreams. |
| [core/](../core/) | Credenciais, sessão, HTTP, política de escrita, DMEXE, estados e recuperação. |
| [tools/](../tools/) | Schemas e operações de cada família de ferramentas. |
| [transports/](../transports/) | Autenticação e respostas do transporte. |
| [erp-activator/](../erp-activator/) | Componente Java executado dentro do ERP, separado do MCP. |
| [whatsapp/](../whatsapp/) | Assistente somente consulta no WhatsApp (Evolution WebSocket + Claude Code CLI com fallback automático para Antigravity CLI). |
| [tests/](../tests/) | Testes locais com dados e HTTP simulados. |

## Serviços nativos e ponte DMEXE

As operações nativas chamam serviços de `mge/service.sbr` e módulos relacionados. As escritas especializadas de JAR, criação/edição de botão e criação/edição/ativação de evento usam `CRUDServiceProvider.saveRecord` **da entidade DMEXE**, que executa o bloco PL/SQL preparado pelo conector.

Ver `saveRecord` no endpoint, portanto, não basta para identificar o caminho: a entidade raiz distingue a ponte de uma gravação nativa de `ArquivoModulo`, `BotaoAcao` ou `EventoProgramavel`.

SQL direto não dispara os listeners Jape dessas entidades. Por isso a confirmação da escrita, o reinício de metadados e a invalidação dos caches Java/eventos são tratados separadamente.

## Isolamento de acesso

No gateway, cada chave de acesso tem um processo upstream e arquivos de sessão próprios. Para perfis de agente, URL e usuário são comparados com o cadastro antes do login. A autorização de escrita considera o perfil e o pedido do agente.

O stdio direto e os acessos legados por target têm seu próprio resolvedor de credenciais. O ativador usa o perfil completo preservado pelo gateway e confere a URL. Conexões diretas sem perfil mantêm a seleção por target. Veja [configuração](configuration.md).

## Caches distintos

| Estado/cache | Mecanismo |
|---|---|
| Arquivo persistido | BLOB de `TSIJAR`, conferido por tamanho ou SHA-256 conforme o fluxo. |
| Metadados da entidade | `TelasAdicionais.restartEntity`. |
| Módulo Java | `CustomModuleLoader.invalidateModule`, por nó, no ativador. |
| Eventos programáveis | `EntityListenerDelegator.resetListeners`, por nó, em `RESET_EVENTS`. |
| Ações agendadas | Tratamento específico pelas APIs nativas no fluxo de ativação de módulo. |

O ativador confere o JAR de origem das classes selecionadas no classloader real, sem executar seus blocos estáticos. Isso usa APIs privadas da versão instalada e exige teste de compatibilidade. Não troca objetos já em execução nem valida toda a lógica de negócio.

## Detecção e configuração do cluster

O componente consulta `ClusterFactory.isClusterConfigured()` e informa a topologia em `REGISTER`. O operador ainda precisa configurar os nós esperados. A confirmação exige correspondência de topologia e resposta de cada nó; não depende de várias chamadas aleatórias ao balanceador.

O registro do processador é em memória e deve ser refeito após reinício do ERP. Não há hook automático de inicialização nesta entrega. Topologias sem identidade única por host são recusadas. Veja o [manual do ativador](../erp-activator/README.md).
