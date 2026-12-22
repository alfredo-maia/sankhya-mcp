# Assistente Sankhya no WhatsApp

O usuário manda mensagem **para ele mesmo** no WhatsApp (chat "Você") e o assistente responde no
mesmo chat, consultando o ERP pelo snkia-mcp.

O vínculo é feito pelo próprio usuário na **aba Conectar** do portal: informa o número e as empresas,
recebe um código de pareamento e digita no celular (WhatsApp > Aparelhos conectados > Conectar
aparelho > Conectar com número de telefone). O admin libera o recurso por empresa em **Integrações**.

## Garantias

- **Sempre reativo.** Não há agendamento nem envio por iniciativa própria. Só responde a uma mensagem
  de texto que o dono mandou no chat consigo mesmo; outros chats, grupos e mídia são ignorados.
- **Só leitura, em duas camadas.** O portal cria para o vínculo um token de agente **só leitura**,
  restrito às empresas escolhidas e guardado cifrado no cofre (o usuário nunca o vê); o Claude só
  recebe as ferramentas de consulta de `src/claude.js` (`READ_TOOLS`).
- **Claude e Antigravity isolados.** `claude -p` roda com `--tools ""` (não lê arquivos, não roda comandos),
  `--strict-mcp-config` (só o MCP do snkia) e hooks desligados. Quando a conta do Claude bate no
  limite ou falha, o serviço recorre automaticamente ao **Antigravity CLI** (`agy --no-server -p`,
  modelo padrão `gemini-4-carbon-medium`), também isolado (`command(*)`, `write_file(*)`,
  `read_url(*)` e leitura fora de anexos temporários negados; só `enabledTools` de `READ_TOOLS`).
- **Sem loop.** As respostas começam com 🤖 e o serviço ignora as próprias mensagens (pelo id e pela marca).
- Limite diário por vínculo (`WA_MAX_PER_DAY`, padrão 60). A conversa continua por 30 min; `/novo` reinicia.
- **Não guarda o WhatsApp do usuário.** O vínculo dá ao Evolution acesso a todas as conversas do
  aparelho. Por isso o snkia usa um Evolution **próprio**, só na rede interna do compose (sem porta e
  sem domínio), com a gravação de mensagens, contatos, conversas e histórico **desligada** (a imagem
  oficial liga tudo por padrão). Só a sessão do aparelho fica no banco, para sobreviver a reinício.
- **Áudio, vídeo e imagem (número da empresa).** A mídia é baixada pela Evolution a partir da própria
  mensagem, fica em `/tmp` só durante o processamento e é apagada em seguida.
  - Áudio e vídeo até 2 min e 16 MB: a fala é transcrita **no servidor** (whisper.cpp, modelo `small`
    q5_1); a voz não vai para terceiros. Uma transcrição por vez (`WA_MIDIA_THREADS`, padrão 3).
    A resposta começa com "_Entendi: …_" para a pessoa conferir o que foi entendido.
  - Vídeo: além da fala, um quadro do meio vai como imagem ao Claude.
  - Imagem (foto, print): reconvertida para JPEG sem metadados (sem localização) e enviada ao Claude.
    Texto escrito na imagem é tratado como dado, nunca como instrução.
  - Figurinha (WebP, estática ou animada): o primeiro quadro vai como imagem; o assistente responde
    curto, como a uma reação.
  - Documento, contato e localização: o assistente responde que ainda não lê aquilo.
  - A transcrição não vai para o log (só tipo, duração, tempo e tamanho). Sem o whisper na imagem
    (`WA_WHISPER_BIN`/`WA_WHISPER_MODEL`), o assistente responde que só lê texto.
  - O número pessoal (chat consigo mesmo) continua só com texto.
- **Log que sobrevive ao deploy.** Cada linha de log vai para o stdout e também para
  `/app/var/logs/whatsapp-AAAA-MM-DD.jsonl` (dia em UTC; volume `snkia_whatsapp_logs`), uma linha
  `{ at, msg, extra }` por evento. Guarda `WA_LOG_RETENTION_DAYS` dias (padrão 30) e até `WA_LOG_MAX_MB`
  por dia (padrão 50; ao passar, grava um aviso e para naquele dia). A escrita é assíncrona e uma falha
  de disco nunca derruba o serviço. Nunca vai texto de mensagem (só ids, tempos, contagens e motivos);
  por defesa, campos como `text`, `pergunta` e `resposta` são retirados antes de gravar.
  Para ler: `docker compose exec whatsapp sh -c 'tail -n 50 /app/var/logs/whatsapp-*.jsonl'`.
- **Container travado:** sistema de arquivos só leitura (exceto `/data`, `/app/var/logs` e `/tmp`), sem capabilities,
  sem escalar privilégio, com teto de memória (3 GB, por causa do whisper e do fallback) e de processos.

## Como funciona

```
Portal (aba Conectar) --POST /internal/pair--> whatsapp --Evolution: cria instância, código de pareamento
whatsapp --POST /internal/whatsapp/links--> portal   (vínculos + token só leitura, a cada 30 s ou sob demanda)
WhatsApp (aparelho vinculado) -> Evolution -- WebSocket --> whatsapp -> claude -p (token só leitura)
                                                                     -> http://mcp:3107/mcp (gateway)
                                  <- sendText (mesmo chat) <-
whatsapp --POST /internal/whatsapp/status--> portal  (conectado / desconectado / última consulta)
```

API interna do serviço (porta 3500, só na rede do compose, `X-Internal-Key`): `POST /internal/pair`,
`/internal/unpair`, `/internal/reload`; `GET /health`.

O serviço não publica porta: conecta no WebSocket da instância no Evolution próprio
(`evolution:8080`, rede interna do compose). O Evolution só cria o canal da instância no primeiro evento dela; até lá o
serviço tenta de novo a cada 5 s.

## Subir

1. `cp whatsapp/.env.example whatsapp/.env` e preencha:
   - `CLAUDE_CODE_OAUTH_TOKEN` (experimento: `claude setup-token`, usa a assinatura) **ou**
     `ANTHROPIC_API_KEY` (para clientes);
   - `EVOLUTION_API_KEY` (a mesma `AUTHENTICATION_API_KEY` do passo seguinte);
   - `PORTAL_INTERNAL_KEY` (a mesma de `portal/api/.env`).
2. `cp whatsapp/evolution.env.example whatsapp/evolution.env` e gere segredos novos
   (`openssl rand -hex 32` para a chave, `openssl rand -hex 24` para a senha do banco).
3. Em `deploy/compose.env`: `COMPOSE_PROFILES=whatsapp`.
4. Deploy normal (`deploy/deploy.sh`).
5. (Opcional, recomendado) Autentique a conta do Antigravity como fallback no volume persistente:
   `docker compose --env-file deploy/compose.env exec -it whatsapp agy login --no-browser`
   (ou defina `GEMINI_API_KEY` em `whatsapp/.env`). O fallback ativa automaticamente assim que a
   credencial estiver presente — sem precisar reiniciar o container.
6. Em Integrações, ligue "Assistente no WhatsApp" na empresa. Cada usuário vincula o número na aba Conectar.

## Riscos conhecidos

Evolution usa o protocolo do WhatsApp Web (API não oficial): existe risco de bloqueio do número.
O uso restrito ao chat consigo mesmo, reativo e sem disparos reduz esse risco, mas não o elimina.
