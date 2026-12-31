# SPEC: gravação sem resposta não é enviada de novo

**Situação:** issue #193, item "tempo esgotado", parte das gravações. Pedida em 29/12/2026.

Quando o Sankhya demora mais de 20 s, o MCP desiste de esperar, mas a gravação pode ter sido concluída. Dois defeitos:
- Ao gravar no dicionário de dados, o MCP mandava a mesma gravação pelo caminho direto depois de o caminho interno (ação no ERP) ficar sem resposta. Reproduzido em teste: dois envios, e a resposta final era de sucesso.
- Nas demais, o agente recebia só "timeout" e tendia a repetir, o que pode duplicar uma nota.

### AC-01: a gravação sem resposta é enviada uma vez só
O caminho direto só é usado com prova de que nada foi gravado: o próprio Sankhya negou o acesso à ação interna (resposta identificada como dele, com uma recusa de acesso conhecida), ou a ação recusou o pedido ao validar, antes de gravar. Qualquer outra falha encerra ali: tempo esgotado, conexão que cai, erro HTTP, resposta vazia, em HTML, ilegível ou desconhecida (mesmo com HTTP 200), ou erro no meio da ação.

A repetição automática por sessão vencida ou token recusado também exige prova: a recusa precisa vir do próprio Sankhya (status 3 com a mensagem de sessão) ou do API Gateway (com o código dele). Sem prova, a gravação não é reenviada, e a sessão (ou o token) posta em dúvida é renovada para a próxima chamada. As ferramentas que já desligavam a renovação automática (ponte DMEXE, eventos, botões) seguem sem renovar. Quando o Sankhya pede o token do Gateway, a gravação também não é reenviada: a próxima chamada já sai com o token. Leituras continuam como antes.

**Prova:** `node tests/gravacao-sem-resposta.test.js uma-vez`

**Prova:** `node tests/gravacao-sem-resposta.test.js sessao`

**Prova:** `node tests/gateway-transport.test.js`

**Prova:** `node tests/relay-write.test.js`

### AC-02: o aviso diz o que fazer
O erro informa o serviço, o motivo, que a gravação pode ter sido concluída, que não deve ser repetida e que é preciso consultar o registro antes. Vale para qualquer serviço que não seja leitura conhecida. Recusa clara do Sankhya continua com a mensagem dele.

**Prova:** `node tests/gravacao-sem-resposta.test.js aviso`

### AC-03: sem aviso falso
Ferramenta de leitura, consulta feita por ferramenta que grava, login que demora, Sankhya fora do ar e desvio recusado para outro servidor não recebem o aviso: nada foi gravado.

**Prova:** `node tests/gravacao-sem-resposta.test.js leitura`

**Prova:** `node tests/consulta-lenta.test.js`

### AC-04: o gateway não corta a gravação no meio
Ferramenta que grava tem até 300 s no gateway, porque faz vários envios de até 20 s. Se ainda assim o prazo acabar ou o processo do cliente cair, a gravação confirmada recebe o mesmo aviso. Prévia (sem `confirm`) e leitura seguem como antes.

**Prova:** `node tests/gravacao-sem-resposta.test.js gateway`

## Limites aceitos
- Recusa do Sankhya à ação interna (status 0) é tratada como prova de que ela não rodou: a ação captura os próprios erros e responde pelo protocolo dela.
- O MCP não confere sozinho se a gravação foi concluída: a chave do registro varia por serviço.
- O aviso orienta, não bloqueia uma nova tentativa.
- Cada envio continua com 20 s. Botão de ação que demora mais recebe o aviso.
- O programa do agente pode ter um prazo próprio, menor que o do gateway.
