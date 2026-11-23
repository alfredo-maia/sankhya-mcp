# Portal de Acesso ao Sankhya MCP (design)

> Documento de **arquitetura/proposta**. Descreve um portal multiusuário para cadastrar clientes/credenciais de forma segura e liberar o acesso ao MCP a partir de vários agentes (Codex, Claude, Cursor, Antigravity). Ainda **não implementado** — ver [Plano de implementação](#9-plano-de-implementação) e [Decisões a confirmar](#10-decisões-a-confirmar).

## 1. Objetivo

- Cadastrar, por cliente/ambiente: **URL**, **usuário**, **senha**, **tipo de API** (legada ou nova/Gateway) e, quando nova, as **chaves do Gateway** (`client_id`, `client_secret`, `X-Token`).
- Guardar os segredos **com segurança** (nunca no config do cliente, nunca no Git).
- Dar acesso a **vários usuários**, cada um enxergando só os clientes autorizados.
- Conectar o MCP a partir de **qualquer agente** com suporte a MCP: Codex, Claude (Desktop/Code), Cursor, Antigravity.

## 2. O que já existe (reaproveitar, não reinventar)

| Peça atual | Papel no portal |
|---|---|
| `http-server.js` (Streamable HTTP + Bearer + sessões) | Endpoint que os agentes consomem. Ganha autenticação **por usuário**. |
| `agent-profiles.json` | Registro **não-secreto** por cliente (company, environment, url, user, databaseType, prefix). Passa a ser escrito pelo portal. |
| `resolveAgentProfile(req)` | Resolve o perfil e a credencial por conexão. Passa a buscar a senha/chaves no **cofre**, não em header. |
| Infisical (self-hosted) | **Indisponível no ambiente.** O `config.js` já cai para `.env` quando o Infisical falha, então nada quebra hoje — mas o portal **não** dependerá dele: terá **cofre próprio com criptografia em repouso** (ver §5). |
| `gateway.config.js` / `gateway-config.js` | Consome `client_id/secret/X-Token` por perfil. O portal popula essa fonte. |
| `prod-write-agents.json` + `allowWrite()` | Controle de escrita em produção. Vira regra de **papel/permissão** por usuário. |

O portal é, essencialmente: **UI + API de gestão** sobre o cofre (Infisical) e o registro de perfis, mais **autenticação de usuários** e **emissão de tokens** para os agentes.

## 3. Arquitetura

```
┌────────────┐   configura    ┌──────────────────────────┐
│  Agentes   │  (url+token)   │        Portal (web)       │
│ Codex /    │───────────────▶│  - login de usuários      │
│ Claude /   │                │  - cadastro de clientes   │
│ Cursor /   │                │  - permissões de acesso   │
│ Antigravity│                │  - emissão de tokens      │
└─────┬──────┘                └───────────┬──────────────┘
      │ MCP (HTTPS, Bearer=token do usuário)│ grava segredos/metadados
      ▼                                     ▼
┌───────────────────────────┐  busca  ┌───────────────────────┐   ┌──────────────────┐
│  sankhya-mcp (http-server)│ segredo │  Cofre do portal       │   │ agent-profiles.* │
│  valida token do usuário  │────────▶│  (cripto em repouso,   │   │ metadados (não    │
│  resolve perfil + segredo │  (API   │   AES-256-GCM)         │   │ secreto)          │
│  fala com o ERP do cliente│ interna)└───────────────────────┘   └──────────────────┘
└───────────────────────────┘   O MCP nunca guarda a master key; pede o segredo just-in-time.
```

Fluxo em uma frase: **o usuário cadastra o cliente no portal → o portal guarda o segredo no cofre e o metadado no registro → o usuário recebe um token → configura o agente com `url + token` → o MCP valida o token, descobre os perfis permitidos, busca os segredos no cofre e fala com o ERP** (legado ou via Bearer do Gateway, conforme o tipo cadastrado).

## 4. Modelo de dados

**Cliente/Ambiente** (metadado não-secreto → registro de perfis):
`id` (ex.: `sankhya-amsouza-producao`), `company`, `environment` (produção/homologação), `url`, `user`, `databaseType` (oracle/sqlserver), `apiType` (`legacy` | `gateway`).

Config operacional do MCP, também no cadastro (metadado, não-segredo), injetada na env do processo do cliente:
- **Relay de escrita de dicionário:** `relayActionId` (IDBTNACAO do `McpRelayAction`) + `writeStrategy` (`auto`|`relay`|`direct`) → `SANKHYA_RELAY_ACTION_ID`/`SANKHYA_WRITE_STRATEGY` (ver [Campos](fields.md)).
- **Ativador de eventos (cache):** `activator` = `{actionId, moduleId, masterEntity, cluster, enabled, attempts}` → documento de um perfil só em `SANKHYA_MODULE_ACTIVATION_INLINE` (lido por `core/activation-config.js`). Os nós do cluster (`expectedNodes`) **não são digitados**: o `REGISTER` os descobre e o MCP grava de volta via `POST /internal/clients/:id/activator-nodes`.

**Segredos do cliente** (cofre):
- Sempre: `password`.
- Se `apiType = gateway`: `gateway.clientId`, `gateway.clientSecret`, `gateway.xToken` (+ opcional `authUrl`, `attach`).

**Usuário** (portal): `id`, `nome`, `email`, `hash de senha`/SSO, `papel` (admin | operador | leitor).

**Concessão de acesso** (quem vê o quê): `userId` × `clientId` × `permissão` (`read` | `write`). Produção-escrita herda o rigor do `prod-write-agents.json`.

**Token de agente**: emitido por usuário (ou por par usuário+cliente), com validade e escopo (perfis permitidos, read/write). É o `Bearer` que vai no agente. Revogável.

## 5. Segurança

- **Cofre próprio, cripto em repouso (Infisical indisponível).** Senhas e chaves do Gateway são cifradas com **AES-256-GCM** (envelope encryption): cada segredo tem sua chave de dados, cifrada por uma **master key** que vive só no host (variável de ambiente/arquivo com permissão restrita, ou KMS) — **nunca no Git nem no banco**. O registro de perfis guarda apenas metadado. O config do agente (Codex/Claude/…) **nunca** contém senha — só a URL do MCP e o token do usuário.
- **Segredo buscado just-in-time.** O `http-server` do MCP pede o segredo ao portal por uma **API interna autenticada** (token de serviço/mTLS), já resolvido para o `(token-do-usuário, perfil)` autorizado. O MCP **não** guarda a master key; a UI **escreve** segredo mas nunca o lê de volta (rota write-only).
- **Token por usuário, escopado e revogável.** Substitui o Bearer único atual do `http-server.js`. Cada token mapeia para um usuário e seus perfis. Logout/revogação invalida na hora.
- **Binding preservado.** Mantém a checagem de `url`/`user` contra o cadastro (como `resolveAgentProfile` já faz) para impedir apontar um perfil para outro ambiente.
- **Escrita em produção** continua negada por padrão; liberada só para usuário/papel autorizado (evolução do `prod-write-agents.json`).
- **Auditoria.** Log por `(usuário, cliente, operação, resultado)` — quem acessou o quê e quando. Sem credenciais no log.
- **Transporte.** HTTPS obrigatório no endpoint do MCP e no portal. Tokens com expiração e rotação.
- **Rotação.** Trocar senha/chave no portal reescreve o cofre; o MCP relê na próxima sessão (o cache de token do Gateway expira sozinho).

## 6. Fluxos do portal

1. **Admin cadastra um cliente:** informa company/ambiente/URL/usuário, escolhe **tipo de API**; se *nova*, cola `client_id`/`client_secret`/`X-Token`; cola a senha. O portal grava segredos no cofre e metadado no registro.
2. **Admin concede acesso:** vincula usuários ao cliente com `read` ou `write`.
3. **Usuário pega seu token:** entra no portal, vê os clientes liberados, gera/copia o token e o snippet de configuração do seu agente.
4. **Usuário conecta o agente** (seção 8) e passa a consultar/operar via MCP.
5. **Rotação/offboarding:** trocar segredo ou revogar token/acesso — efeito imediato.

## 7. API do portal (esboço)

- `POST /auth/login` → sessão do portal (ou SSO/OIDC).
- `GET/POST/PUT/DELETE /clients` → CRUD de cliente/ambiente (metadado); segredos via subrota dedicada que só **escreve** no cofre (`POST /clients/:id/secret`), nunca lê de volta.
- `GET/POST/DELETE /users`, `POST /grants` → usuários e concessões.
- `POST /tokens` / `DELETE /tokens/:id` → emitir/revogar token de agente.
- `GET /me/clients` → o que o usuário logado pode acessar + snippets de config.
- `GET /audit` → trilha de acesso (admin).

## 8. Conectando os agentes

Todos falam com o **mesmo endpoint** (`https://<host>/mcp`) usando `Authorization: Bearer <token-do-usuário>`. O perfil-alvo vai em `?profile=<id>` (ou embutido no token). Os formatos exatos variam por versão do cliente — confirme na doc de cada um.

**Claude (Desktop/Code)** — `mcpServers` por HTTP:
```json
{ "mcpServers": { "sankhya": {
  "type": "http",
  "url": "https://<host>/mcp?profile=sankhya-amsouza-producao",
  "headers": { "Authorization": "Bearer <token>" }
} } }
```

**Cursor** — `.cursor/mcp.json`:
```json
{ "mcpServers": { "sankhya": {
  "url": "https://<host>/mcp?profile=sankhya-amsouza-producao",
  "headers": { "Authorization": "Bearer <token>" }
} } }
```

**Codex (CLI)** — `~/.codex/config.toml` (HTTP nativo ou via `mcp-remote` quando a versão só aceitar stdio):
```toml
[mcp_servers.sankhya]
url = "https://<host>/mcp?profile=sankhya-amsouza-producao"
http_headers = { Authorization = "Bearer <token>" }
```

**Antigravity** — configuração MCP no formato `mcpServers` (igual ao Cursor/Claude): `url` + header `Authorization`.

> Para clientes que ainda só suportam **stdio**, usa-se a ponte `npx -y mcp-remote https://<host>/mcp --header "Authorization: Bearer <token>"`. O portal gera o snippet pronto por agente.

## 9. Plano de implementação

- **Fase 0 — token por usuário:** trocar o Bearer único do `http-server.js` por validação de token emitido (tabela de tokens + escopo). Já habilita multiusuário com os perfis atuais.
- **Fase 1 — cofre próprio:** implementar o cofre cifrado (AES-256-GCM + master key no host) e a API interna de leitura. `resolveAgentProfile` passa a buscar senha/chaves nesse cofre em vez do header `X-Sankhya-Password`. (Se um dia o Infisical voltar, vira só mais um backend plugável.)
- **Fase 2 — portal CRUD:** UI/API de clientes, usuários e concessões; emissão de token e snippets por agente.
- **Fase 3 — governança:** auditoria, rotação, papéis de escrita em produção, SSO.

## 10. Decisões a confirmar

1. **Cofre:** ~~Infisical~~ **indisponível** → cofre próprio com cripto em repouso (AES-256-GCM). Decidir **onde fica a master key**: variável de ambiente no host, arquivo com permissão `600`, ou um KMS/secrets manager da sua infra (se houver).
2. **Login do portal:** usuário/senha próprio, ou **SSO/OIDC** (Google/Microsoft) já que serão vários usuários?
3. **Hospedagem:** onde o portal e o `http-server` do MCP ficam expostos (HTTPS/domínio)?
4. **Stack do portal:** aproveitar Node/Express (como o `http-server.js`) + um front simples, ou um framework (ex.: Next.js)?
5. **Escopo do token:** por **usuário** (vê todos os seus clientes) ou por **usuário+cliente** (um token por cliente)?

Confirmadas 1, 2 e 5, dá para começar pela **Fase 0** sem bloquear o resto.

---

## 11. Integração portal ↔ MCP (implementada — incremento 6)

O `http-server.js` resolve a credencial **só no portal** (`core/portal-resolve.js`). O caminho legado (perfis estáticos, token fixo do servidor) foi descontinuado:

- `PORTAL_URL` + `PORTAL_INTERNAL_KEY` são obrigatórios; a conexão traz `Authorization: Bearer <token de agente>` (emitido em `/me/tokens`). Com `?profile=<clientId>` a sessão fica presa ao cliente; sem ele, é multi-cliente.
- O MCP chama `POST {PORTAL_URL}/internal/resolve` com `X-Internal-Key: <PORTAL_INTERNAL_KEY>` e `{ agentToken, clientId }`. O portal valida token + usuário ativo + escopo + concessão e devolve `baseUrl`, `apiType`, `access` e os **segredos**.
- O MCP monta o `env` do upstream a partir disso: `SANKHYA_BASE_URL`, `SANKHYA_MGE_USER`, `SANKHYA_MGE_PASS`, `SANKHYA_DB_TYPE` (= `databaseType` do cliente), `SANKHYA_ALLOW_WRITE` (= `access === 'write'`) e, quando `apiType = gateway`, `SANKHYA_GATEWAY_CLIENT_ID/SECRET/X_TOKEN` (o Gateway do child os lê automaticamente).
- Token ausente, que não seja do portal, ou recusado pelo portal → HTTP 401.

A `PORTAL_INTERNAL_KEY` vive só no host do MCP (nunca vai ao agente). O agente guarda apenas a URL do MCP e seu token do portal.

### Configuração do agente (exemplo)

```
SANKHYA_MCP_URL = https://<host-do-mcp>/mcp            # multi-cliente
# ou https://<host-do-mcp>/mcp?profile=<clientId>      # cliente fixo
# header por conexão (único):
Authorization: Bearer smcp_<id>_<secret>
```

(o snippet exato sai pronto na tela **Meus tokens** do portal.)
