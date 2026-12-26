# Dados pessoais e LGPD

[Início](../README.md) · [Arquitetura](architecture.md) · [Portal](portal.md)

Tudo o que o MCP responde a um agente vai para o fornecedor da IA (Claude, Codex, Cursor, Antigravity e outros). Esta página diz o que é dado pessoal, o que o MCP faz hoje e como medir.

Este texto orienta o desenvolvimento e não substitui parecer jurídico.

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

| Canal | Máscara de dados pessoais | Tabelas protegidas | Medição |
|---|---|---|---|
| WhatsApp | Sim: `core/lgpd-mask.js` | Sim: usuários, folha, contas bancárias e parâmetros, por padrão | Opcional |
| Demais agentes | **Não** | **Não**; vale a permissão de tela do usuário no Sankhya, quando ligada | Opcional |

A máscara não cobre nome nem razão social. Os agentes recebem a orientação de consultar só o necessário (`mge_guia tema="dados-pessoais"`), mas orientação não é trava.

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

## Limites da medição

- Zero não prova ausência. Uma doença escrita em texto livre não é percebida.
- Os nomes de campos sensíveis são genéricos. Confira o dicionário de cada cliente.
- `CGC_CPF` guarda CPF e CNPJ; os dois entram na mesma categoria.
- Número de 11 ou 14 dígitos que passe na conferência de CPF ou CNPJ é contado, mesmo sendo outro código.
- PDF, imagem e planilha gerados pelo MCP não são lidos; só o texto da resposta é contado.
- XML ou texto acima de 2 milhões de caracteres: só o começo é contado. JSON acima de 8 milhões: os campos **não são reconhecidos pelo nome**, então dado sensível pode aparecer como zero. Os dois casos entram em `chamadasParciais`.
- Se a pessoa troca de empresa durante a chamada, ela não é medida.
- Arquivos, prints e textos colados na conversa não passam pelo MCP e não são medidos.

## Próxima etapa

Mascarar dados pessoais e bloquear dados sensíveis para todos os agentes, por empresa. A decisão depende dos números da medição. Acompanhe na [issue #187](https://github.com/alfredo-maia/sankhya-mcp/issues/187).
