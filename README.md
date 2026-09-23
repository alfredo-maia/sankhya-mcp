# Sankhya MCP (`sankhya_mcp`)

Servidor **MCP (Model Context Protocol)** que expõe o Sankhya ERP (via `mge/service.sbr` e EJBs remotos) como um conjunto de *tools* para agentes de IA (Claude Desktop, Hermes Agent, etc.), com login automático, guard-rails de escrita e auditoria completa.

## Funcionalidades

- **Sessão/login automático** (`MobileLoginSP.login`) com re-login transparente quando a sessão expira.
- **Consultas**: `DbExplorerSP.executeQuery` (SQL livre, somente SELECT), `crud.find`, `CRUDServiceProvider.loadRecords`.
- **Escrita com guard-rail obrigatório**: toda tool de escrita é *dry-run* por padrão — só executa de fato com `confirm: true` — além de um kill-switch global (`SANKHYA_ALLOW_WRITE=false`) que desabilita todas as escritas no servidor.
- **Dicionário de Dados / Construtor de Telas**: criação/edição/remoção de tabelas e campos personalizados (`AD_*`), vínculos entre entidades.
- **Menu / Lançadores**, **Eventos Programáveis**, **Botões de Ação**, **Ações Agendadas**, **Preferências (TSIPAR)**.
- **Dashboards e Gadgets** (`DynaDashboardBuilderSP`, `DynaGadgetBuilderSP`): leitura de layout de dashboard e extração do XML de configuração de gadgets (grid, gráficos pizza/coluna/linha, cards, HTML5).
- **NFe/Sefaz**, **DMEXE** (ponte PL/SQL), e um *escape hatch* genérico (`mge_generic_raw_service`) para qualquer serviço não mapeado.
- **Log de auditoria** (JSON lines) de toda chamada de tool em `logs/audit.log`.

## Instalação

```bash
npm install
cp .env.example .env   # preencha SANKHYA_MGE_PASS e demais valores
```

## Configuração (variáveis de ambiente)

| Variável | Descrição | Default |
|---|---|---|
| `SANKHYA_BASE_URL` | URL base do Sankhya (`mge/service.sbr`) | `http://192.168.100.99:8380` |
| `SANKHYA_MGE_USER` | Usuário de login | `SUP` |
| `SANKHYA_MGE_PASS` | Senha de login (**obrigatória**, sem default — o servidor não inicia sem ela) | — |
| `SANKHYA_COOKIES_PATH` | Onde persistir o JSESSIONID entre chamadas | `/home/hermes/cookies_sankhya.json` |
| `SANKHYA_LOG_PATH` | Caminho do log de auditoria | `./logs/audit.log` |
| `SANKHYA_ALLOW_WRITE` | Kill-switch global de escrita (`false` desabilita tudo) | `true` |
| `SANKHYA_HTTP_TIMEOUT_MS` | Timeout HTTP (ms) | `20000` |

Nunca commite o `.env` (já está no `.gitignore`) nem coloque senhas/segredos hardcoded no código.

## Uso

```bash
npm start
# ou diretamente:
node index.js
```

Registre como servidor MCP stdio no seu cliente (Claude Desktop, Hermes Agent, etc.) apontando para `node /caminho/para/index.js`.

## Segurança

- Toda tool de escrita segue o padrão *dry-run first*: sem `confirm: true`, apenas retorna o payload que **seria** enviado, sem gravar nada.
- `SANKHYA_ALLOW_WRITE=false` bloqueia qualquer escrita real, mesmo com `confirm: true` — útil para ambientes de demonstração/leitura.
- Toda chamada é logada (tool, argumentos, timestamp) em `logs/audit.log`.
