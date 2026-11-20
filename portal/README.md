# Sankhya MCP — Portal (em construção)

Portal multiusuário para cadastro seguro de clientes/credenciais e acesso ao MCP a partir de vários agentes (Codex, Claude, Cursor, Antigravity). Design completo em [`../docs/portal.md`](../docs/portal.md).

Stack: **NestJS** (API) · **React + StyleX** (web) · login usuário/senha próprio · cofre próprio **AES-256-GCM** (master key em `PORTAL_MASTER_KEY`).

## Estado

**Incremento 1** — `api/` NestJS que sobe + `GET /health`; `api/src/vault/` **cofre** (envelope AES-256-GCM) com testes.

**Incremento 2** — autenticação e usuários:
- `api/src/store/` — persistência JSON atômica (sem dependência nativa; trocável por SQLite/PG).
- `api/src/users/` — usuários com papéis `admin | operador | leitor`, senha com **scrypt** (nativo). Admin inicial semeado do ambiente (`PORTAL_ADMIN_USER`/`PORTAL_ADMIN_PASSWORD`) no primeiro boot.
- `api/src/auth/` — login usuário/senha → **JWT** (`@nestjs/jwt`), `JwtAuthGuard` (revalida ativo a cada request) e `RolesGuard` (RBAC).
- Rotas: `POST /auth/login`, `GET /auth/me`; `GET/POST /users`, `PATCH /users/:id/active`, `PATCH /users/:id/password`, `DELETE /users/:id` (admin).

**Incremento 3** — clientes e concessões:
- `api/src/clients/` — CRUD de clientes/ambientes (`name`, `environment`, `baseUrl`, `apiType` `legacy|gateway`). Segredos (`erpUser`/`erpPassword` e, no gateway, `gwClientId`/`gwClientSecret`/`gwToken`) são **cifrados no cofre** e **nunca devolvidos** em claro (write-only); só `resolveSecrets()` (uso interno) decifra. Admin-only.
- `api/src/grants/` — concessões usuário↔cliente (`read`/`write`), upsert sem duplicar. Admin-only.
- `GET /me/clients` — o usuário logado vê só os clientes concedidos (admin vê todos), sem segredos.
- Cascata: excluir cliente/usuário limpa as concessões órfãs.

Próximos incrementos: tokens de agente + API interna para o MCP (resolve segredos just-in-time), front React/StyleX, patch no `resolveAgentProfile`.

## Rodar a API

```bash
cd portal/api
npm install
cp .env.example .env    # gere e preencha PORTAL_MASTER_KEY
npm test                # testes do cofre
npm run build && npm start
# GET http://127.0.0.1:3300/health
```
