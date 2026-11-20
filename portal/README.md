# Sankhya MCP — Portal (em construção)

Portal multiusuário para cadastro seguro de clientes/credenciais e acesso ao MCP a partir de vários agentes (Codex, Claude, Cursor, Antigravity). Design completo em [`../docs/portal.md`](../docs/portal.md).

Stack: **NestJS** (API) · **React + StyleX** (web) · login usuário/senha próprio · cofre próprio **AES-256-GCM** (master key em `PORTAL_MASTER_KEY`).

## Estado (incremento 1)

- `api/` — esqueleto NestJS que sobe + `GET /health`.
- `api/src/vault/` — **cofre** (envelope AES-256-GCM) com testes.

Próximos incrementos: auth (usuário/senha + JWT), users, clients CRUD (apiType legacy/gateway), tokens + API interna para o MCP, front React/StyleX, patch no `resolveAgentProfile`.

## Rodar a API

```bash
cd portal/api
npm install
cp .env.example .env    # gere e preencha PORTAL_MASTER_KEY
npm test                # testes do cofre
npm run build && npm start
# GET http://127.0.0.1:3300/health
```
