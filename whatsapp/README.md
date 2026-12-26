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
  restrito às empresas escolhidas e guardado cifrado no cofre (o usuário nunca o vê); tanto o Claude
  quanto o fallback do Antigravity só recebem as ferramentas de consulta de `src/claude.js` (`READ_TOOLS`).
- **Claude e Antigravity isolados.** `claude -p` roda com `--tools ""` (não lê arquivos, não roda comandos),
  `--strict-mcp-config` (só o MCP do snkia) e hooks desligados. Quando a conta do Claude bate no
  limite ou falha, o serviço recorre automaticamente ao **Antigravity CLI** (`agy --no-server -p`,
  modelo padrão `gemini-4-carbon-medium`), também isolado (`command(*)`, `write_file(*)`,
  `read_url(*)` e leitura fora de anexos temporários negados; só `enabledTools` de `READ_TOOLS`).
- **Texto no formato do WhatsApp** (`src/formato.js`). Markdown comum (`**negrito**`, títulos, tabelas) é convertido antes do envio, e
  resposta com mais de 3.500 caracteres vai em até 4 mensagens, sem cortar linha. Código PIX, links e trechos de código não são alterados.
- **Gráficos e PDF** (opcional por empresa: Integrações > WhatsApp > *Gráficos e PDF*). A ferramenta `mge_relatorio_gerar` lê o ERP e desenha
  com os números lidos; a IA não informa valores. Formas: barras, colunas, rosca, curva ABC,
  comparado com outro período, dividido por cor e meta (só com o valor dito pela pessoa). O PNG vai como imagem na conversa e o PDF como documento.
- **Opções no fim da resposta** (`src/opcoes.js`). Depois de um relatório, o serviço oferece *Ver em gráfico*, *Receber em PDF* e
  *Salvar este relatório* (os dois primeiros só com Gráficos e PDF ligado). A decisão vem das ferramentas usadas na resposta, não da IA.
  A pessoa responde com o número, em até 30 min; vale o menu da última resposta. Após 5 relatórios sem uso, para de oferecer naquela conversa.
  No número da empresa as opções vão como **enquete** (a pessoa toca; o número digitado também vale). `WA_OPCOES=texto` volta ao menu só
  em texto (tocar outra opção do mesmo relatório vale; repetir a mesma é ignorado; enquete vencida avisa uma vez), que também é a reserva se a enquete falhar. O voto chega cifrado e é aberto aqui, com a chave que fica só no `state.json` da
  pessoa. Lista nativa e botões não servem fora da API oficial: o WhatsApp recusa a lista e os botões não abrem no WhatsApp Web.
- **Ritmo da conversa** (`src/ritmo.js`, número da empresa). Textos seguidos da mesma pessoa viram um pedido só (`WA_AGRUPAR_MS`, 1,2 s de
  espera, teto de 4 s). O "digitando" dura até a resposta; se passar de `WA_AVISO_MS` (12 s), sai um aviso com o que está sendo consultado, e
  outro em 5 vezes esse tempo. Mensagem citada vai como contexto. `/parar` (ou "para", "cancela") interrompe a consulta em andamento; uma
  correção ("não, da empresa 2") refaz o pedido; as outras mensagens esperam a vez.
- **Ajuda do Sankhya.** Dúvida de uso, conceito, tela ou erro é buscada na ajuda oficial antes de responder, com o link do artigo. Exige a
  Base de conhecimento ligada na empresa. A ferramenta é só leitura e nada do ERP vai na busca.
- **Imagem da Evolution** (`evolution/`): a 2.3.7 oficial, fixada por digest, com um acréscimo: o evento do voto leva os endereços (número e
  LID) dos dois lados, que a Evolution apaga e sem os quais o voto não abre. Se o arquivo da base mudar, o build falha.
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
  - Vídeo: além da fala, um quadro do meio vai como imagem ao assistente.
  - Imagem (foto, print): reconvertida para JPEG sem metadados (sem localização) e enviada ao assistente.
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
WhatsApp (aparelho vinculado) -> Evolution -- WebSocket --> whatsapp -> claude -p (primário, token só leitura)
                                                                     -> agy --no-server -p (fallback automático)
                                                                     -> http://mcp:3107/mcp (gateway)
                                  <- sendText (mesmo chat) <-
whatsapp --POST /internal/whatsapp/status--> portal  (conectado / desconectado / última consulta)
```

## Fallback automático (Antigravity CLI)

Quando o Claude Code falha por limite de cota (ex.: limite de 5h ou semanal, HTTP `429`/`529`,
`usage_limit_reached`, saldo esgotado), erro de credencial (`401`/`403`, token revogado) ou falha
de execução/timeout, o serviço encaminha a mesma pergunta automaticamente para o **Antigravity CLI**
(`agy`, implementado em `src/antigravity.js`) sem expor erro técnico ao usuário.

- **Pausa compartilhada do Claude:** após `limite-do-claude` ou `credencial-do-claude`, o serviço
  evita novas tentativas no Claude por `WA_CLAUDE_COOLDOWN_MS` (padrão `300000` ms = 5 min) e envia
  as perguntas diretamente ao Antigravity; ao vencer o prazo, volta a testar o Claude automaticamente.
- **Sessões independentes:** cada pessoa mantém `sessionId` (Claude) e `fallbackSessionId`
  (Antigravity) separados em `state.json`. Enviar `/novo` ou trocar de empresa/token limpa ambos.
- **Isolamento equivalente:** o `agy` roda em um subdiretório dedicado `agy/` com `AGENTS.md`
  (mesmo `systemPrompt`), `.agents/mcp_config.json` (`0600`) restrito a `READ_TOOLS` (`enabledTools`
  + `eager: true`) e `--settings` negando `command(*)`, `write_file(*)`, `read_url(*)`,
  `execute_url(*)`, `download_url(*)` e `read_file(*)`. Quando há imagem/vídeo/figurinha, o arquivo
  JPEG temporário é liberado apenas naquela pasta temporária e removido no `finally`.
- **Variáveis de ambiente (em `whatsapp/.env`):**

| Variável | Padrão | Efeito |
|---|---|---|
| `WA_ANTIGRAVITY_FALLBACK` | `auto` | `auto` (ativa quando há login OAuth ou `GEMINI_API_KEY`), `true` (força) ou `false` (desliga). |
| `WA_ANTIGRAVITY_MODEL` | `gemini-4-carbon-medium` | Slug do modelo no `agy` (use modelos Gemini da sua cota Antigravity). |
| `WA_CLAUDE_COOLDOWN_MS` | `300000` | Tempo de pausa do Claude (ms) após erro de limite ou credencial (`0` desliga a pausa). |
| `GEMINI_API_KEY` | _(vazio)_ | Alternativa sem OAuth: usa a chave diretamente com `modelProvider: "gemini"`. |

- **Operação e diagnóstico:**
  - Autenticar conta Antigravity (persistida no volume `snkia_whatsapp_data`):
    `docker compose --env-file deploy/compose.env exec -it whatsapp agy login --no-browser`
  - Conferir se o login está ativo:
    `docker compose --env-file deploy/compose.env exec whatsapp agy login --status`
  - Nos logs (`docker logs snkia-whatsapp-1` ou `/app/var/logs/whatsapp-*.jsonl`), os eventos
    `provedores`, `fallback para antigravity` e o campo `provedor` (`claude` ou `antigravity`) em
    `resposta` mostram qual provedor atendeu cada pergunta.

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

## Memória que aprende (número da empresa)
Com a memória ligada na empresa, 30 minutos depois da última mensagem a IA relê a conversa (mínimo de 2
respostas) e ajusta até 3 lembranças da pessoa. Roda numa cópia descartável da sessão, sem ferramentas; nada é
enviado à pessoa. Se ela voltar a escrever, a revisão para. `/esquecer` também começa uma conversa nova.
O mesmo relatório pedido em 3 dias diferentes faz o menu sugerir salvar, uma vez (só o hash fica no estado).
`WA_REVISAR_MS` (padrão 60000) é o intervalo de procura; 0 desliga a revisão.

## Arquivos
- **Recebidos:** PDF, `.xlsx`, CSV, XML e TXT de até 16 MB, lidos no servidor e apagados em seguida. PDF sem texto
  (escaneado) vai como imagem, até 3 páginas. Planilha chega à IA com a soma de cada coluna já calculada por código.
  O histórico guarda só o nome do arquivo e o pedido.
- **Enviados:** `mge_relatorio_gerar` com `formato: "excel"` (planilha com todos os grupos e totais em fórmula).

## Agendados e alertas
- A pessoa pede na conversa ("todo dia útil às 8h me mande as vendas de ontem", "me avise se..."), vê o resumo e
  confirma. Até 5 por pessoa. `/agenda` lista e `/agenda cancelar 1` cancela.
- Na hora, o pedido roda com a sessão e o acesso da própria pessoa. Login vencido: avisa uma vez e manda o link.
  Outra empresa ativa: não roda. Serviço fora do ar por mais de 2 horas: espera a próxima vez.
- Alerta é conferido no horário marcado, no máximo uma vez por dia. `WA_AGENDA_MS=0` desliga tudo.

## Resposta em áudio
- Só para quem pede: "me responde em áudio" vale para aquela resposta; `/voz ligar` e `/voz desligar` valem para todas.
- O texto vai sempre junto. A voz é gerada no servidor (Piper, voz "faber"), até uns 50 segundos por resposta.

## Conversa fluida: critérios de aceite
A enquete só aparece quando a conversa precisa de uma escolha: cliente ou nota entre vários, formato de um arquivo
pedido sem formato, confirmação de agendamento. As regras de escrita seguem a skill humanizer.

| | Critério | Meta |
|---|---|---|
| C1 | Enquete depois de número, lista, arquivo ou conversa | 0 |
| C2 | Enquete quando falta uma escolha | todas |
| C3 | Pergunta de um número: até 200 caracteres, com o número certo | todas |
| C4 | Arquivo pedido: enviado, com texto de até 160 caracteres | todas |
| C5 | Resposta que termina em pergunta sem precisar | 0 |
| C6 | Código interno (TIPMOV...) ou linha de filtros por hábito | 0 |
| C7 | Pedido com várias partes: todas respondidas, ou dito o que faltou | todas |
| C8 | Lista com todos os itens e valores certos | todas |

Régua: `tests/regua-conversa/` (`extrair.mjs`, `rodar.mjs`, `medir.mjs`), com a IA real e um ERP fictício. Usa a cota da
IA, por isso não roda no CI. Em produção, `producao.mjs` mede pelo log: enquetes em até 10% das respostas, perguntas no
fim em até 20%, código interno em 0% e tamanho mediano de até 250 caracteres, em pelo menos 30 respostas.

## Caderno de aprendizados da empresa
Quando uma consulta falha e outra da mesma entidade traz dados na mesma resposta, o serviço guarda os campos que
funcionaram (`src/caderno.js`) e os mostra à IA nas próximas perguntas de qualquer pessoa daquela empresa.
- O código tira os campos da própria chamada ao MCP. Texto da IA ou da pessoa, valores e condições nunca entram.
- Recusa por falta de acesso ou tabela protegida nunca vira aprendizado. As travas de cada pessoa não mudam.
- Até 20 por empresa; cheio, sai o menos usado. O que volta a falhar é descartado.
- Vale com a memória do WhatsApp ligada (`features.whatsapp.memoria`). O admin vê e apaga na aba **Aprendizados**.

Medição: `tests/regua-conversa/caderno.mjs` (IA real, ERP fictício). O log 'resposta' traz `falhas`, só a contagem.
