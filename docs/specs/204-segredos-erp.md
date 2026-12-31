# Issue #204 — Senhas, tokens e chaves guardados no ERP

### AC-01: Senha, token e chave não chegam à IA, salvo na empresa que desligou
Sem nenhuma opção gravada, os campos do dicionário saem `[protegido]` em JSON, XML, par de nome e valor e resposta por posição. Se o pedido cita um segredo fora de uma lista reconhecida, nenhum valor sem nome passa. O gateway real confirma em sete cadastros do ERP, com e sem as opções.
**Prova:** `node tests/segredos.test.js && node tests/segredos-formatos.test.js && node tests/segredos-aleatorio.test.js && node tests/lgpd-protecao-gateway.test.js`

### AC-02: Trocar o nome do campo é recusado
Apelido, expressão, subconsulta, união com `*` de tabela com senha, SQL em texto montado em partes e relatório agrupado pelo campo são recusados antes de chegar ao ERP, com o nome em qualquer caixa.
**Prova:** `node tests/segredos.test.js`

### AC-03: Parâmetro de senha sai escondido, e o comum aparece
Em `TSIPAR`, `TEXTO` é escondido quando a `CHAVE` é de senha, vem vazia ou não é conhecida, inclusive em linha de total, com `OR`, junção, `LIKE` e relatório.
**Prova:** `node tests/segredos.test.js && node tests/segredos-formatos.test.js`

### AC-04: O que não é segredo continua igual
Com as opções desligadas, resposta sem senha volta idêntica. Data da senha, indicador, chave da nota e `ID_INTERNO` aparecem. `PIVOT` e `WITH` de vendas funcionam. Máscara, folha, WhatsApp e relatório seguem passando.
**Prova:** `node tests/segredos.test.js && node tests/segredos-formatos.test.js && node tests/lgpd-protecao.test.js && node tests/lgpd-folha.test.js && node tests/lgpd-channel.test.js && node tests/relatorio.test.js`

### AC-05: A opção por empresa desliga só naquela empresa
`protegerSegredos: false` devolve a senha e aceita o apelido só ali, sem desligar a máscara de dados pessoais. Sem empresa, sem a opção ou com outro valor, protege. No WhatsApp nunca desliga. Se a empresa muda no meio da chamada, vale a mais forte, inclusive para o apelido já aceito.
**Prova:** `node tests/segredos.test.js && node tests/lgpd-protecao-gateway.test.js`

### AC-06: Só o Master liga e desliga, com registro
Vem ligada em cliente atual e novo, sem gravar nada. O Administrador recebe 403 por qualquer caminho, sem o Master ser citado, e salva as outras opções. A mudança vai à auditoria antes; sem registro, não muda.
**Prova:** `npm --prefix portal/api test -- proteger-segredos`

### AC-07: A tela mostra a opção e avisa do risco
O Master vê a opção ligada, e ao desligar lê o risco antes de salvar. O Administrador vê como está, sem poder mudar.
**Prova:** `npm --prefix portal/web test -- segredos && node tests/portal-dados-pessoais.test.js`

## Limites aceitos
- Quem já está conectado segue com a opção anterior até reconectar ou selecionar a empresa de novo, inclusive depois de religar.
- Nome fora do padrão, texto livre, log, código-fonte, ação agendada e `mge_dmexe` não são cobertos.
- Tabela em texto (CSV), valor em XML sem nome nem posição (`<c>v</c>`), valor em JSON sob chave desconhecida quando o pedido também não traz lista reconhecida, nome do campo só em `id` ou `codigo` (identificador de tela), XML escapado, erro cortado, SQL escrito de propósito para esconder o nome e união com `*` de tabela fora da lista não são cobertos.
- Filtro no `WHERE` por uma senha é permitido fora do WhatsApp.
- Coluna própria `INTERNO` com outro significado sai escondida.
