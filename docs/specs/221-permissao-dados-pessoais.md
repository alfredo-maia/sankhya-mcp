# Permissão por pessoa para ver dados pessoais e folha na conversa

**Issue:** #221. **Decisão:** [Acesso a dados pessoais](../acesso-dados-pessoais.md), etapa 3.

## Problema

Com a máscara ligada na empresa, o dado pessoal some para todos na conversa, inclusive para quem pode vê-lo. E as instruções do MCP levam a IA a evitar o dado mesmo quando a pessoa pede.

## Regra

Se a pessoa tem o acesso e pede, a IA consulta e entrega na própria mensagem.

- Duas permissões por pessoa e por cliente, desligadas no início: **Pode ver dados pessoais** (telefone, e-mail, endereço, CPF e demais documentos) e **Pode ver valores da folha** (salário e valor por funcionário).
- Master e Administrador ligam no portal, dentro do próprio alcance. Ninguém as ganha pelo perfil.
- Elas não dão acesso ao cliente, não liberam tela nem linha negada no Sankhya e não mudam o bloqueio de dado sensível nem a proteção de senha, token e chave.
- CNPJ válido aparece para todos. Em `CGC_CPF`, o CPF segue a permissão.

## Critérios de aceite

### AC-01: quem tem a permissão recebe o dado

No MCP e no WhatsApp: com dados pessoais, telefone, e-mail, endereço e CPF saem completos e o salário não; com folha, o contrário; com as duas, tudo. Senha continua escondida. A consulta com apelido passa a ser aceita para o que a pessoa pode ver.

**Prova:** `node tests/permissao-dados.test.js libera canal`

### AC-02: quem não tem continua sem o dado

Sem a permissão, com resposta incompleta do portal ou com valor que não seja `true`, sai `[protegido]` e o aviso de quem libera. Uma permissão não abre a outra, nem por apelido ou subconsulta. Sensível bloqueado e senha seguem recusados.

**Prova:** `node tests/permissao-dados.test.js esconde`

### AC-03: CNPJ para todos

CNPJ com dígito verificador válido aparece, em texto, número ou coluna. CPF, CNPJ inválido e texto com CPF junto, não, inclusive em texto livre, com qualquer pontuação em volta ou no meio (até três sinais entre os grupos). Só a fração que começa por `0.` fica de fora. Número de 14 dígitos sem formatação que não é CNPJ não é tratado como documento, nem data com hora nem valor com centavos. Na mensagem de erro, telefone com ou sem DDD, com até três sinais entre os grupos, também é escondido de quem não tem a permissão. Oito dígitos juntos são tratados como número de nota ou código; separados por vírgula ou ponto e vírgula, como lista; e dois anos, como período.

**Prova:** `node tests/permissao-dados.test.js cnpj`

### AC-04: a mudança vale na sessão aberta

Permissão retirada no portal vale na sessão já aberta, na reconferência seguinte. Com o portal fora do ar, a sessão segue, mas o dado sai escondido até ele responder. Com chamadas ao mesmo tempo, a resposta atrasada do portal pode tirar a permissão, mas não devolver. Se ela ou a empresa muda durante a chamada, vale a regra que esconde mais.

Com portal e MCP reais, ligar libera e desligar esconde na mesma sessão, no agente e no WhatsApp.

**Prova:** `node tests/permissao-dados.test.js sessao && node tests/permissao-gateway.test.js`

A parte de ponta a ponta roda no teste de isolamento do CI (`node tests/e2e/tenant-isolation.e2e.js`).

### AC-05: consulta com dado liberado fica registrada

A auditoria da chamada guarda quem, quando, cliente e a quantidade por categoria, com a marca de liberado, sem nome de campo nem valor. Dado pedido com apelido conta valor por valor, na categoria `OUTROS`; quando não dá para saber qual coluna é, contam todas as de nome desconhecido. A resposta com dado liberado só sai depois de registrada: se o registro falha, a pessoa recebe o aviso para tentar de novo, sem o dado. Isso vale também para a mensagem de erro do ERP que traz o dado, e a auditoria guarda só o código desse erro, sem o texto. Todo erro de quem tem a permissão espera o registro e segue a mesma regra do texto. Para quem tem a permissão, isso vale também no cliente com a proteção de dados pessoais desligada. Consulta sem nenhum valor entregue não conta como liberada, nem a que só traz CNPJ. Erro em consulta com apelido conta como um valor, porque não dá para saber se o texto o cita.

**Prova:** `node tests/permissao-dados.test.js registro && node tests/permissao-gateway.test.js`

### AC-06: a IA é instruída a atender

As instruções do MCP e o guia dizem para consultar e entregar quando a pessoa pede, sem recusar nem pedir confirmação.

**Prova:** `node tests/permissao-dados.test.js instrucao`

### AC-07: só quem administra liga, no próprio alcance

Operador e Leitor não ligam. O Administrador não alcança Cliente Especial nem Master, que respondem como inexistentes. Quem não tem acesso ao cliente não recebe a permissão, e a permissão pertence àquela concessão: retirado o acesso, conceder de novo não a devolve, mesmo que a limpeza tenha parado no meio. Cada mudança é registrada na auditoria antes de valer: sem o registro, a permissão não muda.

**Prova:** `npm --prefix portal/api test -- permissao-dados`

### AC-08: tela

Em Usuários, a ação **Dados na conversa** abre as duas opções por cliente, com o aviso de que o dado passa pelo provedor de IA. Salva só o que mudou.

**Prova:** `npm --prefix portal/web test -- DadosDaPessoa`

## Limites

- A folha no WhatsApp também depende das tabelas bloqueadas na empresa, que por padrão incluem as da folha.
- O relatório em imagem ou PDF não agrupa nem soma por dado pessoal.
- O dado entregue passa pelo provedor de IA e fica no histórico da conversa.
