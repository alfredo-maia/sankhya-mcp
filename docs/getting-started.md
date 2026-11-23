# Instalar e conectar o servidor MCP

[Início](../README.md) · [Configuração](configuration.md) · [Ferramentas](tools.md)

Se o MCP já aparece no seu agente, vá para [Usar o MCP pelo agente](usage.md). Para subir o JAR do ativador nos ambientes, siga [Instalar o ativador no Sankhya](../erp-activator/README.md).

## Pré-requisitos

- Node.js 18 ou superior e npm, conforme o SDK presente no lockfile.
- Conectividade com a URL autorizada do Sankhya e credenciais do ambiente escolhido.
- Para operações DMEXE: Oracle, ponte DMEXE existente e permissões correspondentes.
- Para ativação gerenciada: componente Java instalado e configurado separadamente.

As consultas e os serviços nativos não dependem do ativador Java. Compilar o ativador também não o instala no ERP.

## 1. Baixe o projeto e instale as dependências

```bash
git clone https://github.com/alfredo-maia/sankhya-mcp.git
cd sankhya-mcp
git switch feat/dmexe-module-activation
npm ci
cp .env.example .env
```

Edite o `.env` local. A URL de exemplo é fictícia, a senha fica em branco e `SANKHYA_ALLOW_WRITE=false` inicia o projeto em modo somente leitura. Não envie valores reais ao Git.

O comando `git switch` seleciona a entrega do PR #18, que ainda está em rascunho. Confira o [estado de integração](status.md) se o PR já tiver mudado de situação.

## 2. Escolha como conectar o agente

Use stdio quando o cliente iniciar o processo Node.js. Use o gateway HTTP quando o MCP rodar como um serviço acessado pelo cliente. Escolha uma dessas formas para a sua instalação.

### Stdio: o cliente inicia o processo

Quando as variáveis estão no `.env` do diretório atual:

```bash
node -r dotenv/config index.js
```

Quando o cliente MCP já fornece as variáveis ao processo:

```bash
npm start
```

`npm start` executa `node index.js`; não lê o `.env` automaticamente. O transporte usa stdin/stdout para JSON-RPC e stderr para mensagens operacionais. Iniciar o processo não é um teste de autenticação no ERP.

Exemplo de cadastro em um cliente que aceite `mcpServers`:

```json
{
  "mcpServers": {
    "sankhya": {
      "command": "node",
      "args": ["/caminho/absoluto/sankhya-mcp/index.js"],
      "env": {
        "SANKHYA_TARGET": "SOCIAL",
        "SANKHYA_BASE_URL": "https://erp.example.invalid",
        "SANKHYA_MGE_USER": "SEU_USUARIO",
        "SANKHYA_ALLOW_WRITE": "false"
      }
    }
  }
}
```

Disponibilize `SANKHYA_MGE_PASS` pelo gerenciador de segredos/ambiente do cliente; ela foi omitida do exemplo. Sem senha resolvida, o processo encerra. Use caminhos privados e graváveis para cookies e logs. A configuração exata do cliente pode variar.

### HTTP: o cliente se conecta ao gateway

Defina `PORTAL_URL` e `PORTAL_INTERNAL_KEY` (o gateway autentica só pelo portal) e inicie:

```bash
node http-server.js
```

Este processo carrega o `.env` automaticamente. Endereços locais padrão:

| Endpoint | Uso |
|---|---|
| `http://127.0.0.1:3107/mcp` | Transporte MCP Streamable HTTP; `Authorization: Bearer <token do portal>`. |
| `http://127.0.0.1:3107/health` | Saúde do gateway; não chama o ERP. |

```bash
curl --fail http://127.0.0.1:3107/health
```

O cliente MCP precisa iniciar uma sessão pelo protocolo antes de chamar ferramentas. Um GET comum em `/mcp` não substitui essa negociação. O gateway usa Bearer token e não implementa OAuth; publique-o atrás de TLS quando houver acesso remoto.

Para acessos por agente, use os perfis aprovados e as variáveis `SNK_*` descritas em [configuração](configuration.md). Não substitua credenciais enviando usuário/senha nos argumentos de ferramentas.

## 3. Confira a conexão

1. Confirme que o cliente negocia a sessão e consegue listar ferramentas e recursos.
2. Confira o perfil, o ambiente, a URL e o usuário antes de qualquer consulta ao ERP.
3. Para escrita autorizada, comece pelo dry-run. A leitura desse resultado não aprova a operação nem valida uma regra de negócio.

Em caso de falha de login, pare e corrija a credencial antes de iniciar outra sessão. Não repita tentativas para descobrir a senha correta.

## Próximos guias

- [Usar pelo agente, com exemplos de pedidos](usage.md)
- [Configuração e seleção de ambiente](configuration.md)
- [Upload de JAR](jars.md)
- [Eventos programáveis](events.md)
- [Instalação do ativador Java](../erp-activator/README.md)
