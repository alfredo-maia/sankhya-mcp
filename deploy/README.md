# CI/CD do snkia (Docker)

**Fluxo:** `.github/workflows/ci-cd.yml`
- **CI** (runner do GitHub, em todo PR e push): `mcp` (testes MCP+ativador), `portal-api`
  (jest + build), `portal-web` (typecheck + build).
- **CD** (runner self-hosted nesta máquina, só no push da `main`, só após CI verde):
  job `deploy` → roda `deploy/deploy.sh` (build + `docker compose up -d`).

PRs **nunca** tocam esta máquina (só o `deploy` usa o self-hosted, e só em push na `main`).

---

## Arquitetura em produção (depois do cutover)
Tudo em Docker, com o **Caddy do host** como borda (TLS + domínio):

| Serviço     | Container      | Porta (127.0.0.1) | Observação                         |
|-------------|----------------|-------------------|------------------------------------|
| Postgres    | `postgres`     | 15433 (debug)     | volume `snkia_pg_data`             |
| Portal API  | `portal-api`   | 3400              | `PORTAL_DATABASE_URL` → postgres   |
| Portal Web  | `portal-web`   | 3480              | nginx servindo a SPA               |
| MCP         | `mcp`          | 3107              | `PORTAL_URL` → portal-api          |

Segredos: `portal/api/.env` (API) e `./.env` (MCP). Coordenadas do Postgres:
`deploy/compose.env` (gitignored; modelo em `deploy/compose.env.example`).

---

## Setup (uma vez, nesta máquina)

### 1) Credenciais do Postgres
```bash
cp deploy/compose.env.example deploy/compose.env
# edite deploy/compose.env e defina POSTGRES_PASSWORD forte
```

### 2) Deixar o hermes usar Docker sem sudo
```bash
sudo usermod -aG docker hermes    # depois, reabra a sessão do hermes
```
(O CD roda `docker compose` como hermes; não precisa de sudo.)

### 3) Cutover do systemd (JSON) para Docker (Postgres) — passo único
```bash
bash deploy/cutover-to-docker.sh
```
Ele para o MCP (serviço de usuário), pede para você parar a API via sudo, sobe o
Postgres, **migra os dados JSON → Postgres**, builda e sobe o stack, e mostra o
ajuste final do Caddy (use `deploy/caddy-snkia-docker.conf`).

### 4) Runner self-hosted (como hermes)
GitHub → **Settings → Actions → Runners → New self-hosted runner** (Linux x64):
```bash
cd ~ && mkdir -p actions-runner && cd actions-runner
curl -o runner.tar.gz -L https://github.com/actions/runner/releases/latest/download/actions-runner-linux-x64.tar.gz
tar xzf runner.tar.gz
./config.sh --url https://github.com/alfredo-maia/sankhya-mcp \
  --token <TOKEN_DO_GITHUB> --labels snkia --name snkia-host --unattended
sudo ./svc.sh install hermes && sudo ./svc.sh start
```
Os labels `self-hosted, snkia` casam com o `runs-on` do job `deploy`.

### 5) Mergear o portal na main
A partir daí, todo merge na `main` que passar na CI faz `docker compose up -d`.

> ⚠️ O CD faz `git reset --hard origin/main`. **Mergeie o portal na `main` antes**
> de ligar o runner, senão um deploy o apagaria do diretório de produção.

## Deploy manual
```bash
bash deploy/deploy.sh
```

## Rollback
```bash
git -C /home/hermes/sankhya_mcp reset --hard <sha_bom>
bash deploy/deploy.sh
```
Os dados persistem no volume `snkia_pg_data` (independem do rollback de código).

## Observação
`deploy/setup-host.sh` é do modelo **systemd** (anterior ao Docker). Com o stack em
Docker ele não é mais necessário.
