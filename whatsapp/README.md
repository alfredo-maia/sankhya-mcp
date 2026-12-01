# Assistente Sankhya no WhatsApp

O usuário manda mensagem **para ele mesmo** no WhatsApp (chat "Você") e o assistente responde no
mesmo chat, consultando o ERP pelo snkia-mcp. Fase atual: experimento, com vínculos configurados no
`.env`. Próxima fase: vínculo feito pelo próprio usuário na aba Conectar do portal.

## Garantias

- **Sempre reativo.** Não há agendamento nem envio por iniciativa própria. Só responde a uma mensagem
  de texto que o dono mandou no chat consigo mesmo; outros chats, grupos e mídia são ignorados.
- **Só leitura, em duas camadas.** O token do vínculo é de agente **só leitura** (gerado na aba
  Conectar) e o Claude só recebe as ferramentas de consulta de `src/claude.js` (`READ_TOOLS`).
- **Claude isolado.** `claude -p` roda com `--tools ""` (não lê arquivos, não roda comandos),
  `--strict-mcp-config` (só o MCP do snkia) e hooks desligados.
- **Sem loop.** As respostas começam com 🤖 e o serviço ignora as próprias mensagens (pelo id e pela marca).
- Limite diário por vínculo (`WA_MAX_PER_DAY`, padrão 60). A conversa continua por 30 min; `/novo` reinicia.

## Como funciona

```
WhatsApp (aparelho vinculado) -> Evolution API -- WebSocket --> whatsapp (este serviço)
                                                                 -> claude -p --mcp-config (token só leitura)
                                                                 -> http://mcp:3107/mcp (gateway)
                                         <- sendText (mesmo chat) <-
```

O serviço não publica porta: conecta no WebSocket da instância no Evolution (`evolution-api:8080`, rede
`evolution_evolution_net`). O Evolution só cria o canal da instância no primeiro evento dela; até lá o
serviço tenta de novo a cada 5 s.

## Subir

1. `cp whatsapp/.env.example whatsapp/.env` e preencha:
   - `CLAUDE_CODE_OAUTH_TOKEN` (experimento: `claude setup-token`, usa a assinatura) **ou**
     `ANTHROPIC_API_KEY` (para clientes);
   - `EVOLUTION_API_KEY`;
   - `WA_LINKS` com o número do dono (DDI+DDD+número, só dígitos) e um token só leitura.
2. Em `deploy/compose.env`: `COMPOSE_PROFILES=whatsapp`.
3. Crie a instância no Evolution (`instanceName` igual ao do vínculo), ligue o WebSocket dela para
   `MESSAGES_UPSERT` e `CONNECTION_UPDATE` e pareie o número (código de pareamento ou QR).
4. Deploy normal (`deploy/deploy.sh`).

## Riscos conhecidos

Evolution usa o protocolo do WhatsApp Web (API não oficial): existe risco de bloqueio do número.
O uso restrito ao chat consigo mesmo, reativo e sem disparos reduz esse risco, mas não o elimina.
