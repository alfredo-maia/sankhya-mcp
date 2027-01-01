# Dados pessoais e LGPD

[Início](../README.md) · [Arquitetura](architecture.md) · [Portal](portal.md)

Tudo o que o MCP responde a um agente vai para o fornecedor da IA (Claude, Codex, Cursor, Antigravity e outros). Esta página diz o que é dado pessoal, o que o MCP faz hoje e como medir.

Este texto orienta o desenvolvimento e não substitui parecer jurídico. A lógica e as ferramentas estão em [Proteção de dados: passo a passo](protecao-dados-passo-a-passo.md).

## Definições da lei

[Lei nº 13.709/2018](https://www2.camara.leg.br/legin/fed/lei/2018/lei-13709-14-agosto-2018-787077-normaatualizada-pl.html), art. 5º:

> I - dado pessoal: informação relacionada a pessoa natural identificada ou identificável;
>
> II - dado pessoal sensível: dado pessoal sobre origem racial ou étnica, convicção religiosa, opinião política, filiação a sindicato ou a organização de caráter religioso, filosófico ou político, dado referente à saúde ou à vida sexual, dado genético ou biométrico, quando vinculado a uma pessoa natural;

| Tipo | Exemplos no ERP |
|---|---|
| Pessoal | Nome, CPF, RG, e-mail, telefone, endereço, salário |
| Pessoal sensível | Atestado, CID, deficiência, sindicato, raça/cor, biometria do ponto |
| De empresa | CNPJ e razão social. Em regra fora da LGPD, mas podem ser sigilosos por contrato e, em MEI, identificam a pessoa |

- **CPF não é dado sensível** pela lei. É dado pessoal e também precisa de proteção.
- Dado que **revela** algo sensível segue a regra dos sensíveis (art. 11, § 1º). Exemplo: desconto sindical na folha.
- Trocar o valor por um código reversível é **pseudonimização** (art. 13, § 4º), não anonimização (art. 12). O dado continua protegido pela lei.
- Fornecedor de IA no exterior pode significar transferência internacional (art. 33).

## O que o MCP faz hoje

| Canal | Máscara de dados pessoais | Bloqueio de dados sensíveis | Tabelas protegidas | Medição |
|---|---|---|---|---|
| WhatsApp | Sempre | Por empresa | Sim: usuários, folha, contas bancárias e parâmetros, por padrão | Por empresa |
| Demais agentes | Por empresa, desligada por padrão | Por empresa, desligado por padrão | **Não**; vale a permissão de tela do usuário no Sankhya, quando ligada | Por empresa |

Os agentes recebem a orientação de consultar só o necessário (`mge_guia tema="dados-pessoais"`), mas orientação não é trava.

## Senhas, tokens e chaves

O Sankhya guarda senhas em campos comuns de tabela. O MCP as esconde **por padrão em todas as empresas**, mesmo com a máscara desligada, com os limites abaixo.

- **Opção "Proteger senhas e chaves":** na aba **Dados pessoais** da empresa. Vem ligada, inclusive em empresa nova. Só o Master liga e desliga, e cada mudança fica na auditoria (`cliente.senhas-protegidas`).
- **Desligada:** senhas, tokens e chaves daquela empresa podem aparecer na conversa, ir ao fornecedor da IA e ficar no histórico. As outras empresas e o WhatsApp continuam protegidos. Desligue só pelo tempo necessário.
- **A mudança vale na próxima conexão** ou seleção da empresa. Depois de religar, peça às pessoas para reconectarem.

- **O que é escondido:** campos de senha, token, chave de API, segredo e certificado, como `SENHASMTP`, `TOKENNFSE`, `CLIENTSECRET` e `SENCLIPIX`. `INTERNO` também: é a senha do usuário (`TSIUSU`) e a do certificado digital (`TSICDI`).
- **O que continua aparecendo:** datas e quantidades sobre a senha (`DTULTIMASENHA`), indicador `S`/`N`, `CLIENTID`, chave de acesso da nota e `ID_INTERNO`.
- **SQL que troca o nome é recusado**, como `INTERNO AS X`. União com `*` de uma tabela que guarda senha também: liste as colunas. `LENGTH` e `NVL2` sobre a senha são recusados. Para saber se há senha, use `CASE WHEN SENHASMTP IS NULL THEN 'N' ELSE 'S' END TEM_SENHA`.
- **SQL que executa outro SQL em um texto**, como `DBMS_XMLGEN`, é recusado se citar uma tabela com senhas ou se o texto for montado em partes ou vier de uma coluna. SQL com mais de 100 mil caracteres é recusado se citar o campo de senha, ou se usar `*` com união ou `WITH` em tabela que guarda senha.
- **Relatório** agrupado ou somado por um desses campos é recusado.
- **Parâmetros do sistema (`TSIPAR`):** o nome está em `CHAVE` e o valor, em `TEXTO`. `TEXTO` aparece quando a `CHAVE` vem junto, ou quando o filtro cita os parâmetros pelo nome (`CHAVE = 'X'` ou `CHAVE IN ('X', 'Y')`). `LIKE`, `OR`, `NOT`, junção e subconsulta não contam como esse filtro. Parâmetro de senha é sempre escondido. Se a consulta junta outra tabela com `*`, sai escondido. Em resposta XML, só o filtro conta, e um parâmetro de senha no pedido esconde os demais.

A regra fica em `core/segredos.js`. Coluna própria chamada `INTERNO` com outro significado também sai escondida, exceto quando o valor é `S` ou `N`. `CERTIFICADO` só é escondido com 200 caracteres ou mais. No XML de um gadget, trecho como `token = "x"` também é trocado: não regrave esse texto.

**O que isto não cobre:** senha em campo com nome fora do padrão (como `HASH` do acesso remoto ou senha de portaria em `NUMPORT`), em texto livre, em log do servidor, em código-fonte de módulo ou em ação agendada; código executado no banco por `mge_dmexe`; nome do campo só em `id` ou `codigo`; XML escapado ou mensagem de erro cortada; SQL escrito de propósito para esconder o nome do campo; união com `*` de visão ou tabela própria fora da lista; e dedução por filtro no `WHERE`. Se uma senha já foi enviada antes, esta trava não a recolhe: troque-a.

## Como proteger

No portal, como administrador: **Integrações / Recursos**, a empresa, aba **Dados pessoais**. As opções são independentes. **Quem já está conectado continua como antes até reconectar** ou selecionar a empresa de novo.

| Opção | O que faz |
|---|---|
| Mascarar dados pessoais | CPF, RG, telefone, e-mail, endereço, nascimento, documentos, salário e valores da folha por funcionário chegam como `[protegido]` a quem não tem a permissão abaixo. CNPJ aparece para todos |
| Proteger senhas e chaves | Vem ligada. Senhas, tokens e chaves guardados no ERP chegam como `[protegido]`. Só o Master muda |
| Bloquear dados sensíveis | Saúde, vida sexual, identidade de gênero, sindicato, raça, religião, biometria e política chegam como `[bloqueado]`, e o pedido que cita um desses campos é recusado |

A regra fica em `core/protecao-dados.js`; a troca do texto, em `core/lgpd-mask.js`.

**Permissão por pessoa.** Em Usuários, menu da pessoa, **Dados na conversa**, o Administrador do portal liga por cliente:

- **Pode ver dados pessoais:** telefone, e-mail, endereço, CPF e demais documentos.
- **Pode ver valores da folha:** salário e valores por funcionário.

Quem tem a permissão pede e recebe na própria conversa, também no WhatsApp. As duas começam desligadas, valem na sessão já aberta e não liberam tela negada no Sankhya, dado sensível bloqueado nem senha. Cada consulta que entrega dado liberado fica na auditoria, só com a quantidade por tipo. Detalhes: [SPEC 221](specs/221-permissao-dados-pessoais.md).

- **SQL que troca o nome é recusado**, inclusive em união, subconsulta, `PIVOT` e lista de colunas (`T(A, B)`). `SELECT TELEFONE AS X` voltaria sem ser reconhecido. O agente usa o nome original ou `COUNT`. Filtrar por dado pessoal no `WHERE` é permitido.
- **A máscara nunca é gravada.** Gravação com `[protegido]` ou `[bloqueado]` nos argumentos é recusada, mesmo com a proteção já desligada.
- **Ferramenta nova nasce protegida.** Só dicionário, telas, menus, código-fonte e ajuda ficam de fora, porque não trazem cadastro de pessoa.
- **Serviço genérico que responde só por posição:** vale a lista de campos pedida. Sem a lista, a linha inteira é escondida.
- **`PIS`:** o número do trabalhador é escondido; o valor do imposto (decimal ou número de até 8 dígitos) aparece. Número de 9 dígitos ou mais seguido de `,00` é tratado como o do trabalhador. A medição não faz essa diferença e conta os dois.
- **Troca de empresa durante a chamada:** vale a proteção mais forte das duas.

### Folha de pagamento

- **Por funcionário, o valor não sai.** Nomes que só existem na folha, como `VLREVENTO`, são escondidos sempre. Nomes comuns, como `VALOR`, `VLRMOV` e `SALANT`, só quando a consulta cita uma tabela ou entidade da folha, em SQL, JSON ou XML. Funcionário, departamento, cargo e horário não contam, porque não têm campo de valor: venda por vendedor com o nome do funcionário aparece. Venda ligada a uma tabela de valor da folha sai escondida.
- **Total sai, para grupo de 5 pessoas ou mais.** O banco confere o tamanho do grupo:

  ```sql
  SELECT CODEMP, SUM(VLREVENTO) TOTAL FROM TFPFOL
  GROUP BY CODEMP HAVING COUNT(DISTINCT CODFUNC) >= 5
  ```

- **Conte o `CODFUNC` da mesma tabela do valor.** Em `SUM(L.VLREVENTO)`, use `COUNT(DISTINCT L.CODFUNC)`, com o mesmo apelido nos dois. Contar o cadastro aceitaria um setor em que só uma pessoa recebeu.
- Contagem não é valor: `COUNT(*) TOTAL` aparece.
- O total precisa ser um `SELECT` só, com `SUM` simples. Subconsulta, `CASE`, `MAX`, `OR` no `HAVING` ou filtro por um funcionário fazem o pedido voltar à regra normal: recusado ou escondido.
- `mge_crud_resumir` e `mge_relatorio_gerar` não conferem o tamanho do grupo, então a soma da folha sai escondida na resposta à IA. A contagem aparece. O arquivo do relatório (PDF, imagem ou planilha) sai completo pelo link.

### Consultas recusadas por cautela

- União com `*`: liste as colunas.
- Expressão sobre dado pessoal, como `LENGTH(CGC_CPF)` ou `CASE WHEN EMAIL LIKE '%@%'`. `COUNT` e `IS NULL` são aceitos.
- Pedido que cita palavra de campo sensível, mesmo em comentário. Valor procurado, como o nome de um parceiro, não conta em `mge_crud_find` e `mge_crud_load_records`.

### O que a proteção não cobre

- **Nome e razão social.** Continuam aparecendo.
- **Diferença entre totais.** Quem compara o total do setor em dois meses, ou com e sem um filtro, pode deduzir o valor de uma pessoa.
- **Conta bancária e órgão emissor.** Ainda não são escondidos.
- **PDF, imagem, planilha e XML de nota** gerados pelo MCP: o arquivo sai completo pelo link.
- **Campo com nome fora do padrão**, como um `AD_CONTATO2` com telefone sem formatação, ou uma *view* que já renomeou o campo. Telefone, e-mail e CPF válidos ainda são reconhecidos pelo formato; os demais, não.
- **Doença ou sindicato escrito em texto livre.**
- **Função própria do banco** que devolva o dado, ou que receba um SQL em texto.
- **Só com o bloqueio ligado,** SQL que renomeia as colunas de um `SELECT *`, como `T(A, B)`, devolve o dado sensível com outro nome. Com a máscara também ligada, é recusado.
- **Dedução por filtro.** Quem pergunta "existe parceiro com este CPF?" recebe a resposta.
- **Código executado no banco** por `mge_dmexe`, que pode copiar o dado para outro campo. Ele exige acesso de escrita.
- **O que a pessoa cola ou anexa na conversa**, que não passa pelo MCP.

É uma redução de risco, não anonimização.

## Como medir

A medição é por empresa e vem desligada. Ela **não muda a resposta**: conta quantos valores de cada categoria foram entregues e envia só números à auditoria. Nenhum nome, documento ou nome de campo é guardado por ela.

1. No portal, como administrador, abra **Integrações / Recursos**, a empresa e a aba **Dados pessoais**. Ligue e salve. A mudança vale a partir da próxima conexão: quem já está conectado só passa a contar, ou deixa de contar, ao reconectar.
2. Use o MCP normalmente por alguns dias.
3. Veja os números na mesma aba, por 24 horas, 7 ou 30 dias. Pela API: `GET /me/consultas/dados-pessoais?empresa=<id>&de=AAAA-MM-DD&ate=AAAA-MM-DD`. Cada pessoa vê só o próprio alcance; o admin vê todas as empresas.

| Campo | Significado |
|---|---|
| `chamadasMedidas` | Chamadas com resposta normal, feitas com a medição ligada. Erros e recusas não são medidos |
| `comDadoPessoal` | Quantas entregaram dado pessoal, inclusive sensível |
| `comDadoSensivel` | Quantas entregaram dado sensível |
| `chamadasParciais` | Quantas eram grandes demais e foram contadas só em parte |
| `comuns`, `sensiveis` | Total de valores por categoria |
| `haMais` | O período tem mais de 999 chamadas; reduza o intervalo |

Dois indicadores para acompanhar: `comDadoSensivel` deve ficar em **zero**, e `comDadoPessoal ÷ chamadasMedidas` deve **cair**. O zero só vale com `chamadasParciais` também em zero.

A medição conta **depois** da proteção: o que virou `[protegido]` ou `[bloqueado]` não foi entregue e não entra na conta.

## Limites da medição

- Zero não prova ausência. Uma doença escrita em texto livre não é percebida.
- Os nomes de campos sensíveis são genéricos. Confira o dicionário de cada cliente.
- `CGC_CPF` guarda CPF e CNPJ; os dois entram na mesma categoria.
- Número de 11 ou 14 dígitos que passe na conferência de CPF ou CNPJ é contado, mesmo sendo outro código.
- PDF, imagem e planilha gerados pelo MCP não são lidos; só o texto da resposta é contado.
- XML ou texto acima de 2 milhões de caracteres: só o começo é contado. JSON acima de 8 milhões: os campos **não são reconhecidos pelo nome**, então dado sensível pode aparecer como zero. Os dois casos entram em `chamadasParciais`.
- Se a pessoa troca de empresa durante a chamada, ela não é medida.
- Arquivos, prints e textos colados na conversa não passam pelo MCP e não são medidos.

## Próximas etapas

Permissão por pessoa para ver dado pessoal na conversa: [decisão e plano](acesso-dados-pessoais.md).

Opção para nome e razão social e conferência dos campos próprios (`AD_`) de cada cliente. Histórico: issues [#187](https://github.com/alfredo-maia/sankhya-mcp/issues/187), [#191](https://github.com/alfredo-maia/sankhya-mcp/issues/191), [#194](https://github.com/alfredo-maia/sankhya-mcp/issues/194), [#196](https://github.com/alfredo-maia/sankhya-mcp/issues/196), [#202](https://github.com/alfredo-maia/sankhya-mcp/issues/202) e [#204](https://github.com/alfredo-maia/sankhya-mcp/issues/204).
