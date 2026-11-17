# Instalar o ativador no Sankhya

[Início](../README.md) · [Usar pelo agente](../docs/usage.md) · [Referência técnica](../docs/activator-reference.md)

Este é o JAR que permite ao MCP conferir o carregamento dos módulos Java e limpar o cache de eventos. Instale uma vez em cada ambiente e registre novamente os nós após reiniciar o ERP.

Você vai trabalhar em dois lugares: no ERP, para instalar o JAR e criar o botão; no servidor MCP, para configurar os IDs e preparar o validador local. Na Social, o registro precisa ocorrer em cada nó do cluster. Na RM, ocorre no nó único.

## 1. Baixe e confira o arquivo

Baixe o [JAR 1.0.0](artifacts/1.0.0/dm-mcp-module-activator-1.0.0.jar) e o [checksum SHA-256](artifacts/1.0.0/dm-mcp-module-activator-1.0.0.jar.sha256). No GitHub, abra cada arquivo e use **Download raw file**. Salve os dois na mesma pasta.

No Linux, confira nessa pasta:

```bash
sha256sum -c dm-mcp-module-activator-1.0.0.jar.sha256
```

No PowerShell, calcule o hash e compare com o conteúdo do arquivo `.sha256`:

```powershell
Get-FileHash .\dm-mcp-module-activator-1.0.0.jar -Algorithm SHA256
```

O pacote foi compilado para Java 8 com bibliotecas 4.35b448 e contém somente nossas classes. Os [metadados do build](artifacts/1.0.0/build-info.json) identificam as dependências. A compatibilidade real será conferida no registro do componente; os testes locais não validam a versão do seu ERP.

## 2. Autorize os operadores nas JVMs do ERP

Peça ao administrador do ERP para configurar, em cada JVM participante, a propriedade `-Ddm.mcp.moduleActivation.allowedUsers=CODUSU1,CODUSU2`, substituindo os valores pelos códigos reais dos usuários que poderão executar o ativador, inclusive o usuário usado pelo MCP.

A propriedade precisa estar efetiva antes de executar o botão. Se a aplicação exigir reinício para recebê-la, programe esse reinício. O componente recusa usuários fora da lista. Mantenha também o controle de acesso nativo do botão.

Para a Social, obtenha os endereços diretos de todos os nós e identifique o nó de jobs. Use uma credencial administrativa válida; se o login falhar, corrija a credencial antes de tentar novamente.

## 3. Suba o JAR em um módulo próprio

Pela tela administrativa do ERP, crie um módulo separado para o ativador e envie o arquivo baixado. Anote o código desse módulo: ele será o `activatorModuleId` na configuração do MCP.

O módulo deve permanecer estável. O fluxo gerenciado recusa atualizar o próprio ativador. Os JARs das regras de negócio ficam nos módulos que já usam.

## 4. Crie o botão Java

No Construtor de Telas, abra a entidade escolhida, entre na aba **Ações** e clique no **+ da própria aba** para incluir uma ação. O botão **+ do cabeçalho** cria outro cadastro de tabela/instância.

O exemplo abaixo usa `ModuloAdicional`. Se você já cadastrou a ação em `DMEXE`, mantenha essa entidade e use `DMEXE` também no `entityName` do XML e no `masterEntity` da configuração do MCP. O código do conector recebe essa entidade pela configuração; a chamada ainda precisa ser validada no seu ERP.

Preencha os dados da ação:

| Campo | Valor |
|---|---|
| Entidade | `ModuloAdicional` |
| Descrição | Um nome que identifique a ação, por exemplo MCP Ativador |
| Tipo | Java |
| Módulo | O módulo do ativador criado no passo 3 |
| Classe | `br.com.dm.sankhya.mcp.ModuleActivationAction` |
| Transação | Automática: `txManual=false` |
| Controle de acesso | `CONTROLAACESSO=S`, restrito aos operadores autorizados |

A ação não exige linhas de negócio selecionadas. Cadastre os parâmetros com os nomes exatos abaixo; o MCP os usa para chamar o botão:

| Nome | Tipo | Obrigatório |
|---|---|---|
| `OPERACAO` | Texto (`S`) | Sim |
| `CODMODULO` | Inteiro (`I`) | Não |
| `CODJAR` | Inteiro (`I`) | Não |
| `SHA256` | Texto (`S`) | Não |
| `CLASSES` | Texto (`S`) | Não |
| `ENTITIES` | Texto (`S`) | Não |
| `EXPECTED_NODES` | Texto (`S`) | Não |

Salve a ação e confira na lista seu código, o tipo Rotina Java e **Controla Acesso = Sim**. Libere o acesso aos operadores autorizados. Criar o botão com acesso irrestrito não substitui a autorização exigida na JVM.

<details>
<summary>XML equivalente da ação</summary>

Substitua `CODMODULO_DO_ATIVADOR` pelo código real do módulo e ajuste `entityName` se escolheu outra entidade:

```xml
<actionConfig>
  <javaCall codModulo="CODMODULO_DO_ATIVADOR"
            className="br.com.dm.sankhya.mcp.ModuleActivationAction"
            entityName="ModuloAdicional" refreshType="NONE" txManual="false"/>
  <params>
    <promptParam name="OPERACAO" label="Operação" paramType="S" required="true"/>
    <promptParam name="CODMODULO" label="Módulo alvo" paramType="I" required="false"/>
    <promptParam name="CODJAR" label="JAR alvo" paramType="I" required="false"/>
    <promptParam name="SHA256" label="SHA-256 esperado" paramType="S" required="false"/>
    <promptParam name="CLASSES" label="Classes esperadas (CSV)" paramType="S" required="false"/>
    <promptParam name="ENTITIES" label="Entidades para RESET_EVENTS (CSV)" paramType="S" required="false"/>
    <promptParam name="EXPECTED_NODES" label="Nós esperados (CSV)" paramType="S" required="false"/>
  </params>
</actionConfig>
```

</details>

Anote o código exibido na lista de ações e a entidade onde cadastrou o botão. O código será o `actionId`; a entidade será o `masterEntity`. O código do módulo que contém o JAR será o `activatorModuleId`. São três dados distintos, e o MCP não descobre esse cadastro automaticamente.

## 5. Registre os nós com REGISTER

Acesse o ERP pelo endereço direto do nó, abra o botão e informe `OPERACAO=REGISTER`. Os parâmetros de módulo/JAR alvo podem ficar vazios nessa operação.

Se preferir registrar pelo MCP, prepare primeiro o cadastro local do passo 6 com URL, botão, módulo e entidade. Pode manter `enabled=false` e `expectedNodes=[]`: `mge_modulo_registrar_ativador` permite descobrir/registrar o nó antes de habilitar ativação e cache. Comece pelo dry-run e use `confirm=true` somente para o registro autorizado. A ferramenta não envia JAR, não grava eventos e não habilita o cadastro automaticamente.

| Ambiente | Onde executar | O que conferir no retorno |
|---|---|---|
| Social | Uma vez em cada nó do cluster | `registered=true`, `cluster=true`, `node` e a lista `nodes` |
| RM | No nó único | `registered=true`, `cluster=false` e `node` |

Guarde o retorno de cada nó, incluindo `javaVersion` e `capabilities`. A lista de capacidades deve incluir `RESET_EVENTS`. Os valores de `node`/`nodes` serão usados em `expectedNodes` no passo seguinte.

Uma chamada pelo balanceador pode atingir sempre o mesmo nó. Ela não registra o restante do cluster. Falta de permissão ou incompatibilidade nessa etapa precisa ser resolvida antes de habilitar o fluxo no MCP.

O registro fica em memória. Repita-o após reiniciar cada nó; esta versão não tem registro automático na inicialização. Para atualizar o próprio ativador, planeje a remoção dos processadores antigos da memória por reinício e novo registro.

## 6. Prepare o servidor MCP

Este passo acontece no servidor onde o Node.js executa o MCP. Mantenha `enabled=false` enquanto preenche a configuração.

Na raiz do repositório, copie o exemplo para um arquivo privado:

```bash
cp module-activation.config.example.json module-activation.config.json
```

No objeto `profiles`, escolha o nome completo do perfil deste ambiente, conforme o exemplo. Cada cliente/ambiente tem sua própria entrada. Preencha os campos com os dados coletados nos passos anteriores:

| Campo | O que informar |
|---|---|
| `stateDir` | Caminho privado e gravável para os backups e estados. Ajuste o caminho do exemplo ao seu servidor. |
| `baseUrl` | URL exata usada por esse processo MCP para acessar o ERP |
| `actionId` | Código do botão do passo 4 |
| `activatorModuleId` | Código do módulo do passo 3 |
| `masterEntity` | Nome da instância onde a ação foi cadastrada: `ModuloAdicional` no exemplo ou `DMEXE` se cadastrou nela |
| `cluster` | Valor confirmado pelo `REGISTER`: `true` na Social e `false` na RM, nos cenários previstos |
| `expectedNodes` | Identidades exatas devolvidas pelo registro: todos os nós da Social ou o único nó da RM |
| `activationAttempts` | Mantenha `2`, como no exemplo |

O arquivo é ignorado pelo Git. Ele contém o vínculo com o botão e a configuração dos nós; não coloque senhas nele. As credenciais do ERP continuam nas variáveis do ambiente do agente, conforme o modelo atual. Se o arquivo ficar em outro caminho, defina `SANKHYA_MODULE_ACTIVATION_CONFIG` no ambiente do processo MCP. A URL e os IDs são específicos de cada ERP.

Para conferir os próximos JARs antes da gravação, o MCP também precisa de Java disponível e de uma cópia local do ativador em `erp-activator/dist/`. Em um clone desta branch, prepare essa cópia com:

```bash
mkdir -p erp-activator/dist
cp erp-activator/artifacts/1.0.0/dm-mcp-module-activator-1.0.0.jar erp-activator/dist/
java -version
```

Se o executável tiver outro caminho, configure `SANKHYA_ACTIVATOR_JAVA`. O envio do JAR ao ERP não cria essa cópia no servidor MCP.

O gateway seleciona o cadastro por `SANKHYA_PROFILE`, mesmo quando o target interno é `AGENT_ENV`, e confere a URL. Por exemplo, `profiles["sankhya-social-producao-interno"]` vale para esse perfil da Social; `profiles["sankhya-mota-producao"]` tem os dados da RM/Mota. Veja [seleção por perfil e URL](../docs/configuration.md#seleção-por-perfil-e-url). Conexões diretas sem perfil podem manter o formato anterior `clients.SOCIAL`/`clients.RM`.

Habilite apenas uma configuração que corresponda ao processo e à URL reais. Ative `enabled=true` depois de conferir a seleção, o registro dos nós e as permissões de escrita. Peça ao agente `mge_modulo_status_ativador` para conferir o cadastro local selecionado, sem chamar o ERP. Alterações nas variáveis de ambiente exigem recarregar o processo responsável pelo MCP.

## 7. Confira em um módulo de teste

Use um módulo controlado, com classe conhecida, e siga [Usar o MCP pelo agente](../docs/usage.md). Comece pelo dry-run; para o teste de escrita autorizado, confira o arquivo gravado e a confirmação de todos os nós. Valide também o backup e o rollback antes de habilitar outros módulos.

A ponte local e o script de upload ainda não enviam `classesEsperadas`. Para o upload gerenciado, use um cliente que envie esse campo pelo schema completo da ferramenta. Esse limite continua registrado nas [pendências](../docs/status.md).

Ao concluir, guarde por ambiente: códigos do módulo e botão, retorno do registro de cada nó e resultado do teste controlado. A confirmação do ativador precisa ser acompanhada do teste funcional da regra.

Para consultar o protocolo, os métodos internos, o build ou os detalhes do cluster, abra a [referência técnica](../docs/activator-reference.md).
