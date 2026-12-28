# Issue #204 — Senhas, tokens e chaves guardados no ERP

### AC-01: Senha, token e chave não chegam à IA em nenhuma empresa
Com todas as opções desligadas, os campos do dicionário saem `[protegido]` em JSON, XML e resposta por posição. O gateway real confirma com e sem as opções.
**Prova:** `node tests/segredos.test.js && node tests/lgpd-protecao-gateway.test.js`

### AC-02: Trocar o nome do campo é recusado
Apelido, expressão, subconsulta, união com `*` de tabela com senha, SQL em texto montado em partes e relatório agrupado pelo campo são recusados antes de chegar ao ERP, com o nome em qualquer caixa.
**Prova:** `node tests/segredos.test.js`

### AC-03: Parâmetro de senha sai escondido, e o comum aparece
Em `TSIPAR`, `TEXTO` é escondido quando a `CHAVE` é de senha ou não é conhecida, inclusive com `OR`, junção, `LIKE` e relatório.
**Prova:** `node tests/segredos.test.js`

### AC-04: O que não é segredo continua igual
Com as opções desligadas, resposta sem senha volta idêntica. Data da senha, indicador, chave da nota e `ID_INTERNO` aparecem. `PIVOT` e `WITH` de vendas funcionam. Máscara, folha, WhatsApp e relatório seguem passando.
**Prova:** `node tests/segredos.test.js && node tests/lgpd-protecao.test.js && node tests/lgpd-folha.test.js && node tests/lgpd-channel.test.js && node tests/relatorio.test.js`

## Limites aceitos
- Nome fora do padrão, texto livre, log, código-fonte, ação agendada e `mge_dmexe` não são cobertos.
- XML escapado, erro cortado, SQL escrito de propósito para esconder o nome e união com `*` de tabela fora da lista não são cobertos.
- Filtro no `WHERE` por uma senha é permitido fora do WhatsApp.
- Coluna própria `INTERNO` com outro significado sai escondida.
