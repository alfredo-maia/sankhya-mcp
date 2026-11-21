# CI/CD do portal snkia

**Fluxo:** `.github/workflows/ci-cd.yml`
- **CI** (runner do GitHub, em todo PR e push): job `mcp` (testes do MCP + ativador), `portal-api` (jest + build), `portal-web` (typecheck + build).
- **CD** (runner self-hosted nesta máquina, só no push da `main`, só depois da CI verde): `deploy` → roda `deploy/deploy.sh`.

PRs **nunca** tocam esta máquina — o `deploy` só usa o runner self-hosted e só em `push` na `main`.

---

## Pré-requisito importante
O CD **espelha a `main`** (`git reset --hard origin/main`) no diretório de produção
`/home/hermes/sankhya_mcp`. Portanto **o portal precisa estar mergeado na `main`**
antes de ligar o runner. Caso contrário, um deploy apagaria o portal do diretório.

## Setup (uma vez, nesta máquina)

### 1) Preparar o host (privilégio mínimo)
```bash
sudo bash /home/hermes/sankhya_mcp/deploy/setup-host.sh
```
Isso dá o diretório estático do Caddy ao `hermes` (publica o front sem sudo) e
autoriza **apenas** `systemctl restart snkia-portal` via sudo sem senha.

### 2) Instalar o runner self-hosted (como hermes)
No GitHub: **Settings → Actions → Runners → New self-hosted runner** (Linux x64).
Copie o token mostrado lá e rode:
```bash
cd ~ && mkdir -p actions-runner && cd actions-runner
curl -o runner.tar.gz -L https://github.com/actions/runner/releases/latest/download/actions-runner-linux-x64.tar.gz
tar xzf runner.tar.gz
./config.sh --url https://github.com/alfredo-maia/sankhya-mcp \
  --token <TOKEN_DO_GITHUB> \
  --labels snkia --name snkia-host --unattended
sudo ./svc.sh install hermes   # roda como serviço, usuário hermes
sudo ./svc.sh start
```
Os labels `self-hosted, snkia` casam com o `runs-on` do job `deploy`.

### 3) Mergear o portal na main
Depois disso, todo merge na `main` que passar na CI publica automaticamente.

## Deploy manual (sem esperar push)
```bash
bash /home/hermes/sankhya_mcp/deploy/deploy.sh
```

## Observações
- O CD **não** reinicia o MCP (`sankhya-mcp-http`); isso segue manual, por ser mais sensível.
- Rollback: `git -C /home/hermes/sankhya_mcp reset --hard <sha_bom>` e rode `deploy.sh`,
  ou reverta o commit na `main` (o CD republica).
- Variáveis de ambiente (ex.: `SNKIA_HEALTH`, `SNKIA_SERVICE`) permitem ajustar portas/nomes.
