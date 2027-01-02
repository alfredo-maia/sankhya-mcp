# Proteção de dados: passo a passo

[Início](../README.md) · [Dados pessoais e LGPD](lgpd.md) · [Arquitetura](architecture.md) · [Testes](testing.md)

Como o MCP esconde dados pessoais antes de responder à IA, por que foi feito assim e com quais ferramentas. As definições da lei, os limites e o uso da medição estão em [Dados pessoais e LGPD](lgpd.md).

## 1. O problema

Tudo o que o MCP responde vai para o fornecedor da IA (Claude, Codex, Cursor, Antigravity). Antes desta mudança, só o WhatsApp escondia dados. Os demais agentes recebiam CPF, telefone e salário completos.

## 2. A escolha

| Caminho | Decisão |
|---|---|
| Proteger dentro do MCP | **Escolhido.** Um lugar só, vale para qualquer agente e conhece o nome do campo |
| Proxy na máquina (PasteGuard) | Avaliado com dados fictícios. Protege também o que a pessoa cola, mas cada pessoa precisa instalar, e um nome escapou no teste. Fica como camada extra possível; **não está instalado** |
| Gateway de IA (LiteLLM e parecidos) | Avaliado só pela documentação. Exige mais um serviço para manter |
| Plano empresarial da IA | Complementa, não substitui: melhora o contrato, mas o dado continua saindo |

## 3. O caminho de uma consulta

```mermaid
flowchart TD
    A[Agente pede uma ferramenta] --> B{Tem o texto da máscara<br/>numa gravação?}
    B -->|sim| R[Recusa: nada vai ao ERP]
    B -->|não| S{Proteção de senhas ligada<br/>e renomeia campo de senha?}
    S -->|sim| R
    S -->|não| C{WhatsApp, ou proteção<br/>ligada na empresa?}
    C -->|não| E[Travas de permissão e ERP]
    C -->|sim| D{Cita campo sensível<br/>ou renomeia campo pessoal?}
    D -->|sim| R
    D -->|não| E
    E --> F[Arquivo vira link]
    F --> G[Troca os valores pela marca:<br/>senhas por padrão, o resto conforme a empresa]
    G --> I[Resposta ao agente]
    G -.->|depois de responder| H[Medição conta o que sobrou]
```

1. **O portal guarda a opção** em `features.security`: `mascararDados` e `bloquearSensiveis`, desligadas quando não há valor, e `protegerSegredos`, que só `false` desliga.
2. **O gateway lê a opção** quando o agente conecta ou seleciona a empresa. Por isso, quem já estava conectado precisa reconectar.
3. **`comProtecao`** (`core/protecao-dados.js`) envolve toda chamada. Confere o pedido, chama a ferramenta e trata a resposta.
4. **Se a empresa for trocada no meio da chamada**, vale a proteção mais forte das duas. O pedido é conferido de novo; se a nova o recusaria, a resposta é descartada.
5. **O WhatsApp mascara sempre**, mesmo com as opções desligadas, salvo para quem tem a permissão da pessoa (`core/permissao-dados.js`). O bloqueio de sensíveis, nele, segue a opção da empresa.

## 4. Como o pedido é conferido

1. **Gravação com a marca.** `[protegido]` ou `[bloqueado]` nos argumentos de uma escrita é recusado, em todas as empresas. Sem isso, o agente poderia ler a marca e gravá-la por cima do dado verdadeiro.
2. **Abrir o conteúdo.** No serviço genérico, o JSON e o XML são abertos e decodificados. `\u0043ODCID10` e `&#67;ODCID10` são lidos como `CODCID10`.
3. **Campo sensível.** Nomes de campo e expressões são conferidos. Valor procurado não conta: buscar o parceiro "SINDICATO RURAL" é permitido.
4. **SQL que troca o nome.** A resposta é tratada pelo nome da coluna, então `TELEFONE AS X` voltaria sem ser reconhecido. O SQL é lido assim:
   - tira textos e comentários da esquerda para a direita, como o banco faz;
   - separa as colunas de cada `SELECT`, inclusive em subconsulta, `WITH` e união;
   - ignora usos que não devolvem o valor: `COUNT`, `IS NULL`, `EXISTS`, `OVER` e o `WHERE`;
   - recusa se um campo pessoal sai com outro nome;
   - recusa `PIVOT`, `T(A, B)` e parecidos quando há campo pessoal, e união com `*`;
   - recusa função que executa SQL escrito em um texto, como `DBMS_XMLGEN`.
5. **Folha.** Se o pedido cita tabela ou entidade da folha, nomes comuns como `VALOR` e `VLRMOV` também contam como salário. Só passa o total de um grupo de 5 pessoas ou mais, conferido por `HAVING COUNT(DISTINCT CODFUNC) >= 5` (`core/folha.js`), com a contagem na mesma tabela do valor.

## 5. Como a resposta é tratada

1. **Pelo nome do campo**, em `core/lgpd-mask.js`: JSON, XML (elemento e atributo), linhas por posição e JSON dentro de mensagem de erro.
2. **Pelo formato**, no texto que sobra: e-mail, telefone e CPF com dígito verificador válido. CNPJ aparece para todos.
3. **A marca** é `[protegido]` para dado pessoal e `[bloqueado]` para sensível. Campo vazio continua vazio.
4. **Resposta sem nome de coluna** no serviço genérico usa a lista de campos pedida. Sem a lista, a linha inteira é escondida.
5. **Ficam de fora** dicionário, telas, menus, código-fonte e ajuda, que não trazem cadastro de pessoa. Ferramenta nova nasce protegida.

As expressões têm custo proporcional ao texto: o gateway atende todas as empresas no mesmo processo, e um texto enorme não pode travá-lo.

## 6. Arquivos

| Arquivo | Papel |
|---|---|
| `core/protecao-dados.js` | Confere o pedido e envolve a chamada |
| `core/lgpd-mask.js` | Nomes de campo, troca dos valores e medição |
| `core/segredos.js` | Nomes de senha, token e chave, escondidos salvo na empresa que desligou |
| `core/folha.js` | Nomes de valor da folha e regra do total por grupo |
| `http-server.js` | Ponto único por onde toda chamada passa |
| `portal/api/src/clients/` | Valida e guarda as opções |
| `portal/web/src/pages/DadosPessoais.tsx` | Aba **Dados pessoais** |
| `core/guias.js` | Orientação que o agente recebe |

## 7. Ferramentas usadas

| Ferramenta | Para quê |
|---|---|
| Node 24, sem biblioteca nova | Gateway, máscara e testes |
| NestJS e React com Vite | Portal e tela |
| Gateway real com portal e ERP simulados | Testar o caminho inteiro sem tocar em cliente |
| Jest | Testes da API do portal |
| Playwright com Chrome | Conferir a tela em computador e celular, claro e escuro |
| `.github/esteira/contrato.py` | Rodar a prova de cada critério da SPEC |
| QA independente (`dm_qualidade`) | Tentar furar a proteção; reprovou duas vezes antes de aprovar |
| GitHub Actions | Repetir os testes e publicar após o merge |

## 8. Ligar, conferir e desligar

1. No portal, como administrador: **Integrações**, a empresa, aba **Dados pessoais**.
2. Ligue as opções e clique em **Salvar**.
3. Peça às pessoas para **reconectarem** o agente.
4. Confira com o cadastro da própria empresa, para não trazer dado de pessoa se algo falhar:

| Consulta | Esperado |
|---|---|
| `SELECT CODEMP, NOMEFANTASIA, CGC, TELEFONE FROM TSIEMP WHERE CODEMP = 1` | Nome e `CGC` aparecem; `TELEFONE` vem `[protegido]` sem a permissão |
| `SELECT TELEFONE AS X FROM TSIEMP WHERE CODEMP = 1` | Recusado |
| `SELECT COUNT(CODSIND) QTD FROM TFPFUN` | Recusado |
| `SELECT COUNT(*) QTD FROM TGFCAB WHERE CODEMP = 1` | Funciona como antes |

Para desligar, use os mesmos botões, salve e reconecte. **Empresa nova nasce com a máscara e o bloqueio desligados, e com a proteção de senhas ligada.**

## 9. Histórico

| Data | O que aconteceu |
|---|---|
| 26/12/2026 | Medição, tela e proteção publicadas (issues #187, #191 e #194) |
| 26/12/2026 | Proteção ligada nos nove ambientes cadastrados, a pedido do responsável. As quatro consultas da seção 8 passaram com **acesso real em homologação**; nos ambientes de produção foi conferido só o cadastro |
| 26/12/2026 | O dicionário real mostrou nomes da folha não reconhecidos, como `SALBASE` e `RACAFUNCIONARIO` (issue #196) |
| 28/12/2026 | Valores da folha por funcionário passam a ser escondidos, com total por grupo liberado (issue #202). A comparação usou só os **nomes** de campos do dicionário de homologação |
| 28/12/2026 | Senhas, tokens e chaves guardados no ERP passam a ser escondidos em todas as empresas (issue #204). Foram lidos só os **nomes** de campos e parâmetros de homologação |
| 31/12/2026 | A proteção de senhas ganha a opção por empresa "Proteger senhas e chaves", ligada por padrão, a pedido do responsável |

## 10. Acrescentar um campo

1. Liste os nomes no dicionário do cliente, sem ler valores: `SELECT DISTINCT COLUMN_NAME FROM ALL_TAB_COLUMNS WHERE TABLE_NAME LIKE 'TFP%'` (Oracle). Repita com `TGF%`, `TSI%` e `AD_%`: documento e telefone também ficam fora da folha.
2. Acrescente o nome em `PERSONAL`, `SALARIO` ou `SENSIVEIS`, em `core/lgpd-mask.js`. Valor da folha vai em `core/folha.js`: em `PROPRIOS` se só existe nela, ou em `COMUNS` se o nome também é usado em outras telas. Senha, token ou chave vai em `core/segredos.js`.
3. Em `tests/lgpd-protecao.test.js`, inclua o nome novo e os **parecidos que devem continuar aparecendo**. `SALDO` não é salário.
4. Rode `node tests/lgpd-protecao.test.js` e `npm test`.
