# SPEC: consulta lenta é enviada ao Sankhya uma vez só

**Situação:** issue #193, causa "tempo esgotado". Correção pedida em 29/12/2026.

A consulta SQL sai pelo caminho principal (a ação interna) e, se ele falhar, pela reserva (DbExplorer). Tempo esgotado contava como falha: aos 20 s o MCP mandava a mesma consulta de novo, com a primeira ainda rodando no Sankhya, e desistia aos 40 s. Foram 24 casos em 14 dias, todos cortados em 40 s. O agente recebia só "timeout" e tendia a repetir.

### AC-01: uma consulta sem resposta não é enviada de novo
Tempo esgotado, ou HTTP 408, 504 e 524, no caminho principal não aciona a reserva. Sem caminho principal, também é um envio só.

**Prova:** `node tests/consulta-lenta.test.js uma-vez`

### AC-02: o mesmo prazo de antes, para um envio só
A consulta tem 40 s no total, somados os dois caminhos. Uma que leva 30 s agora termina, em vez de ser cortada aos 20 s. A reserva usa só o tempo que sobrou, e não é acionada se sobrou menos de meio segundo. O tempo de login não gasta esse prazo, nem quando a sessão vence no meio. O gateway espera 90 s, para a mensagem chegar mesmo com login lento.

**Prova:** `node tests/consulta-lenta.test.js prazo`

### AC-03: a reserva continua para as outras falhas
Erro do servidor e recusa da ação interna seguem para o DbExplorer, com a indicação do desvio na resposta.

**Prova:** `node tests/consulta-lenta.test.js reserva`

### AC-04: a mensagem diz o que fazer
O erro informa quanto tempo esperou, que a consulta ainda pode estar rodando no Sankhya, que não deve ser repetida igual e como deixá-la menor. Não trava a sessão do agente. Se quem demorou foi o login, a mensagem não culpa a consulta.

**Prova:** `node tests/consulta-lenta.test.js mensagem`

## Limites aceitos
- O MCP não cancela no Sankhya a consulta que passou do prazo.
- O agente ainda pode insistir: a mensagem orienta, não bloqueia.
- `SANKHYA_QUERY_TIMEOUT_MS` muda o prazo; somado a dois logins, precisa ficar abaixo dos 90 s do gateway.
- Gravação sem resposta fica para a próxima entrega da #193.
