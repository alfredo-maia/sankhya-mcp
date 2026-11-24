# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Two primary audiences, with equal weight:

- **DM's internal team** (Sankhya consultants and developers) who serve several Sankhya ERP clients. They sign in to generate an agent token, connect their AI agent and switch between the clients they have been granted.
- **Client IT teams** (Sankhya ERP customers) who connect their own agents to their own ERP through the same portal.

Portal roles: `admin` (registers clients, credentials, users and grants), `operador`, and `leitor`. Non-admins see only the clients granted to them and their own tokens.

## Product Purpose

Sankhya MCP lets an AI agent query the Sankhya ERP and make controlled changes to it: upload JARs, edit buttons and events, use the Screen Builder, dashboards, menus, preferences, logs and routines. The portal is the secure front door. Here an admin registers clients and environments (URL, user, password, API type `legacy` | `gateway` and Gateway keys) and grants users `read` or `write` access. Each user then gets a scoped, revocable token to paste into their agent.

Success means a user can go from "I have access" to "my agent is talking to the right ERP" without ever handling an ERP password. Every write to the ERP is verifiable and reversible.

## Positioning

All four of these are true, and future work should keep them visible:

1. **Secrets never reach the agent.** The portal's own vault (envelope AES-256-GCM, master key only on the host) holds passwords and Gateway keys. The agent config contains only the MCP URL and a token. The MCP fetches secrets just in time. Secrets are write-only in the UI.
2. **Multi-client per session.** One token covers several granted clients and environments. The client is chosen inside the session (`selecionar_cliente`), and a write lock applies.
3. **Safe writes to the ERP.** The activator adds a backup, a check of the written file, per-node confirmation, resume and rollback. Writing to any client, production included, requires an explicit write grant in the portal; there is no separate default lock on production (since PR #35, the grant is the only write control), so the portal's confirmation before granting write on production is the main safeguard. A token (or OAuth connector) can sit below the grant: read-only even where the person has write, and the portal suggests read-only by default when production write is in reach.
4. **Any MCP agent.** Codex, Claude (Desktop/Code), Cursor and Antigravity connect with the same token and a per-agent config snippet.

## Operating Context

- Users switch between their AI agent, the portal and the Sankhya ERP itself (Screen Builder, modules, scheduled actions).
- Real flows: register a client → grant access → generate a token → copy the agent snippet → connect → pick a client in the session → query or write → confirm the result (`gravadoNoBanco`, `dryRun`).
- Environments are production or homologation. The ERP may use Oracle or SQL Server. Some licenses require a Gateway Bearer token.
- Existing portal screens: Login, Clientes, Usuários, Meus tokens, Conectar, Guia, Treinamentos, Ativador, Redes VPN, Segurança, and OAuth consent.

## Capabilities and Constraints

- Stack in place: React 18 + StyleX + Vite (`portal/web`), NestJS API (`portal/api`), JWT login. Light and dark themes come from `prefers-color-scheme` tokens.
- Terminology to keep: cliente/ambiente, concessão (`read`/`write`), token de agente (`smcp_…`), ativador, Gateway, legado, dry-run, produção/homologação.
- Secrets are never shown back after being saved. A token's plaintext is shown only once.
- Audit log records actor, token, client, action and result, never secrets.
- **Language: pt-BR only.**

## Brand Commitments

- **Use DM's identity.** The product belongs to DM Tech. Its identity comes from dmtecnologia.com.br: the "DM" monogram (mint → cyan gradient), brand teal `#4FD1C5`, near-black graphite backgrounds and Work Sans. In the portal it is applied with restraint (see `DESIGN.md`): teal for action, focus and selection only; the monogram via `DmMark`; no neon glow on controls.
- The current product name in the UI is "Sankhya MCP" / "Sankhya MCP — Portal".
- Sankhya is the integrated ERP. Name it as the system it connects to.

## Evidence on Hand

- Product docs: `README.md`, `docs/*.md` (usage, gateway, jars, fields, buttons, events, operations, status), `docs/portal.md` (portal architecture).
- Published activator artifact: `erp-activator/artifacts/1.2.0/` (JAR + checksum).
- No testimonials, customer logos, metrics or case studies exist. Do not fabricate them.
- DM brand assets: taken from dmtecnologia.com.br (logo `LOGO_DM_ICON.svg`, CSS variables `--brand-color`, `--bg-*`, `--font-main`).

## Product Principles

1. **The secret stays behind the portal.** No design may lead a user to copy, display or paste an ERP password or Gateway key into an agent.
2. **The state of every write must be explicit.** Show plainly whether something was written, simulated (dry-run), confirmed per node or rolled back. Ambiguity here costs production incidents.
3. **Least privilege is visible.** Users should see which client and environment they are on, whether they can write, and when production is involved.
4. **Agent-neutral.** Connection guidance treats every supported agent as first-class.
5. **Serve both audiences.** Internal consultants and client IT teams both have to succeed without DM's help.
