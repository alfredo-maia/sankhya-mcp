# Gateway (Bearer Token) e consulta interna

Quando o **opcional de Gateway** está habilitado na licença do ambiente, toda chamada externa autenticada por `MobileLoginSP.login` passa a exigir um **Bearer Token gerado pelo Autenticador** no header `token`. Sem ele, o ERP responde:

> O Header 'token' deve conter um Bearer Token gerado pelo Autenticador em chamadas externas ao Sankhya.

Isso atinge as operações do MCP (ex.: `DbExplorerSP.executeQuery`). Há duas saídas, não excludentes:

- **Opção A — desligar o opcional (chamado Sankhya).** Se o seu contrato inclui a API legada, abra um chamado pedindo para revisar/desabilitar o opcional de Gateway no ambiente. Resolve sem configuração no MCP.
- **Opção C — autenticar no Gateway (este guia).** O MCP obtém o `access_token` do Gateway (OAuth 2.0) e o injeta no header `token` das chamadas. É o caminho que **você controla**.

As duas podem conviver: configure C para ficar independente; se a Sankhya desligar o opcional, o MCP segue funcionando sem anexar token (modo `reactive`).

> Por que funciona: o instance valida o token com `GatewayHelper.getPublicKey()` (um `public_key.pem` RSA). O `access_token` do `/authenticate` é um JWT RS256 assinado pela Sankhya, então passa nessa validação. O header espera o **JWT cru** (sem prefixo `Bearer `).

---

## 1. Provisionar as credenciais no Sankhya

Você precisa de **três** valores: `X-Token`, `client_id` e `client_secret`.

### 1.1. X-Token — tela Configurações Gateway (Sankhya Om)

1. O ambiente precisa estar **habilitado para o Sankhya ID**.
2. Abra **Configurações Gateway** e cadastre o ambiente:
   - **Endereço Sankhya:** a URL externa de acesso ao Sankhya Om (precisa ser acessível de fora).
   - **Nome:** tipo do ambiente (Produção, Teste, Treinamento).
   - **Aplicação:** a aplicação que será integrada.
   - **Cód. Usuário:** um usuário vinculado ao Sankhya ID.
3. Ao salvar, copie o **X-Token** gerado para esse ambiente.

### 1.2. client_id / client_secret — Área do Desenvolvedor

1. Acesse a **Área do Desenvolvedor** (Portal do Desenvolvedor Sankhya).
2. Crie um **componente de integração**.
3. Copie o **client_id** e o **client_secret** gerados.

Referências Sankhya: [Como gerar o TOKEN — API de Serviços Gateway](https://ajuda.sankhya.com.br/hc/pt-br/articles/12226863277591) · [Autenticação OAuth 2.0](https://developer.sankhya.com.br/reference/post_authenticate).

---

## 2. Configurar o MCP

Há dois modos. O MCP tenta o **perfil** primeiro; se não houver entrada para o perfil ativo, cai no **env**.

### 2.a. Por perfil — recomendado para multi-ambiente (uma instância, vários clientes)

Copie `gateway.config.example.json` para **`gateway.config.json`** (fora do Git) e preencha por perfil:

```json
{
  "profiles": {
    "sankhya-perfumista-producao": {
      "enabled": true,
      "baseUrl": "https://perfumistta.sankhyacloud.com.br/mge/",
      "clientId": "<client_id>",
      "clientSecret": "<client_secret>",
      "xToken": "<x_token>",
      "authUrl": "https://api.sankhya.com.br/authenticate",
      "attach": "reactive"
    }
  }
}
```

O perfil ativo é selecionado por `SANKHYA_PROFILE` (senão por `SANKHYA_TARGET` na seção `clients`) e **validado contra o `BASE_URL`** do processo — se o `baseUrl` do perfil não casar com o ambiente, o MCP recusa (evita usar credencial de outro cliente). Caminho alternativo do arquivo: `SANKHYA_GATEWAY_CONFIG=/caminho/privado/gateway.config.json`.

### 2.b. Por variáveis de ambiente — deploy instância-única

Se cada cliente roda a sua própria instância do MCP, basta o `.env`:

```bash
SANKHYA_GATEWAY_CLIENT_ID=<client_id>
SANKHYA_GATEWAY_CLIENT_SECRET=<client_secret>
SANKHYA_GATEWAY_X_TOKEN=<x_token>
# Endpoint do Autenticador (produção por padrão; use o sandbox se for o caso):
# SANKHYA_GATEWAY_AUTH_URL=https://api.sankhya.com.br/authenticate
# SANKHYA_GATEWAY_AUTH_URL=https://api.sandbox.sankhya.com.br/authenticate
```

Variáveis opcionais (padrões entre colchetes):

| Variável | Para que serve |
|---|---|
| `SANKHYA_GATEWAY_ATTACH` [`reactive`] | `reactive`: só anexa o token **quando a trava é detectada** (seguro — não encosta nas chamadas que já funcionam). `always`: anexa em toda chamada. |
| `SANKHYA_GATEWAY_TOKEN_HEADER` [`token`] | Nome do header. |
| `SANKHYA_GATEWAY_TOKEN_PREFIX` [vazio] | Prefixo do valor. Vazio = JWT cru (o que o instance espera). Use `"Bearer "` só se o seu ambiente exigir. |
| `SANKHYA_GATEWAY_SKEW_MS` [`15000`] | Margem para renovar o token antes de expirar. |

Comece com `reactive`. Depois de validar, se quiser evitar o retry do primeiro request de cada operação, mude para `always`.

---

## 3. Validar

### 3.1. Testar as credenciais (sem alterar nada)

Peça ao agente a ferramenta **`mge_gateway_probe`**. Ela força a obtenção de um `access_token` e retorna:

- `ok: true` + `tokenExpiresInMs` → credenciais válidas.
- `ok: false` + `error` → confira client_id/secret/X-Token e a `AUTH_URL`.

### 3.2. Rodar uma consulta

Peça uma **`mge_dbexplorer_query`** simples, por exemplo:

```sql
SELECT COUNT(*) AS MCP_ACESSO FROM TSIEMP WHERE CODEMP = -1
```

- Se voltar o resultado, a opção C está funcionando.
- O campo `__via` indica o caminho (`direct` ou `relay`).

### 3.3. Conferir o estado a qualquer momento

**`mge_gateway_status`** mostra: se está configurado, o modo, o token em cache (e quanto falta expirar) e **a última vez que a trava foi detectada**. É o jeito de identificar, no futuro, se o ERP voltou a exigir o Bearer.

---

## 4. (Opcional) Consulta pela ação interna (relay)

O jar do ativador **1.2.0+** inclui a ação `br.com.dm.sankhya.mcp.McpRelayAction`, que executa a consulta **dentro do ERP** (sem token por-operação). Para usar:

1. Instale/atualize o jar [1.2.0](../erp-activator/artifacts/1.2.0/README.md) no módulo.
2. Cadastre um **Botão de Ação tipo Java** apontando para `br.com.dm.sankhya.mcp.McpRelayAction` e anote o `actionId`.
3. Configure:
   ```bash
   SANKHYA_RELAY_ACTION_ID=<actionId do botão>
   # SANKHYA_RELAY_MASTER_ENTITY=DMEXE
   SANKHYA_QUERY_STRATEGY=auto   # auto | relay | direct
   ```
4. Em `auto`, o MCP tenta o relay e cai para o direto se falhar (fallback transparente; veja `__via`/`__fallbackFrom`).

> Observação: o **disparo** do relay (`ActionButtonsSP.executeJava`) também é uma chamada externa. Com o opcional ligado, ele depende do mesmo Bearer (opção C) ou do opcional desligado (opção A). O relay vale pela consolidação server-side e por rodar como o usuário interno — não substitui C/A para o disparo.

---

## 5. Diagnóstico da trava

`mge_gateway_status` / `mge_gateway_probe` e os logs classificam a trava em:

| Motivo | Significado | O que fazer |
|---|---|---|
| `TOKEN_AUSENTE` | Nenhum token foi enviado | Configure as credenciais (seção 2) ou `ATTACH=always`. |
| `TOKEN_NAO_DO_GATEWAY` | O token enviado não foi aceito pela chave do instance | Token/ambiente errado: confira se o X-Token e o client são do **mesmo ambiente** do instance; valide a `AUTH_URL` (prod vs sandbox). |
| `TOKEN_EXPIRADO` | Token válido, porém expirado | O MCP renova sozinho; se persistir, reduza `SKEW_MS`/verifique o relógio. |
| `TOKEN_INVALIDO` | Formato do token rejeitado | Garanta `TOKEN_PREFIX` vazio (JWT cru) e `TOKEN_HEADER=token`. |

---

## Segurança

- `client_secret` e `X-Token` são credenciais: mantenha no cofre/`.env` (fora do Git, como as demais credenciais do projeto).
- O modo `reactive` evita anexar token quando não é necessário, preservando as chamadas que já funcionam.
