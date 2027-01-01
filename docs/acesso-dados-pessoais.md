# Acesso a dados pessoais na conversa: decisão e plano

[Início](../README.md) · [Dados pessoais e LGPD](lgpd.md) · [Proteção de dados: passo a passo](protecao-dados-passo-a-passo.md)

**Situação em 31/12/2026:** etapas 1 e 3 implementadas; as demais estão no plano abaixo. O que vale hoje está em [Dados pessoais e LGPD](lgpd.md).

## O problema

O MCP é um assessor para diretores e equipe: consulta dados, relatórios, indicadores e erros do Sankhya. Cada pessoa tem cadastro, cliente autorizado e usuário do ERP. Mesmo assim, com a máscara ligada, o dado pessoal some para todos, inclusive para quem pode vê-lo no Sankhya.

## A decisão

Quem tem permissão recebe o dado **na própria mensagem**, sem link nem arquivo.

| Dado | Quem recebe na conversa |
|---|---|
| Vendas, financeiro, estoque, indicadores, erros, nomes e totais | Todos os autorizados no cliente |
| CNPJ | Todos os autorizados no cliente |
| Telefone, e-mail, endereço e CPF | Quem tem **"Pode ver dados pessoais"** naquele cliente |
| Salário e valores da folha por funcionário | Quem tem a permissão de folha, separada da anterior |
| Saúde, sindicato, raça, religião e demais sensíveis | Ninguém (a confirmar com o responsável) |
| Senha, token e chave | Ninguém, por padrão. O Master pode desligar a proteção em um cliente; no WhatsApp, nunca aparecem |

Quem não tem a permissão recebe a resposta normal, com `[protegido]` só nesses campos e o aviso de quem pode liberar.

### As três conferências, nesta ordem

1. **A pessoa pode abrir essa tela no Sankhya?** O MCP confere, porque o ERP não aplica isso nas leituras pela API.
2. **Quais linhas ela pode ver?** Regras da Central de Certificações, aplicadas pelo MCP pelo mesmo motivo.
3. **Ela pode ver dado pessoal na conversa?** A opção do cliente continua sendo o padrão; a permissão da pessoa naquele cliente abre a exceção.

Uma não substitui a outra: a permissão de dado pessoal não libera tela nem linha que o Sankhya nega.

### Regras

- Se a pessoa tem o acesso e pede, a IA consulta e entrega, sem recusar nem pedir confirmação.
- A permissão é por pessoa e por cliente e **começa desligada**. Master e Administrador ligam no portal.
- Vale também no WhatsApp, que hoje esconde sempre.
- Cada consulta que entrega dado pessoal fica registrada: quem, quando e de qual cliente, sem o conteúdo.
- `CGC_CPF` guarda os dois documentos: o CNPJ aparece e o CPF segue a permissão. O CNPJ de MEI pode identificar a pessoa; o risco foi considerado baixo.

## Como outros sistemas fazem

Pesquisa de 30/12/2026, em páginas dos próprios fornecedores.

| Sistema | Como trata |
|---|---|
| [Omie](https://ajuda.omie.com.br/pt-BR/articles/17173343-conectando-o-omie-a-um-assistente-de-ia-mcp) | A IA só consulta o que o usuário já pode ver. Avisa que as respostas vão ao provedor de IA e ficam no histórico |
| [NetSuite](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/article_9002708453.html) | Usa a permissão do usuário, registra todo uso e não aceita perfil de administrador |
| [Dynamics 365](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/copilot/copilot-mcp) | A IA trabalha com o mesmo acesso de segurança da pessoa |
| [Salesforce](https://www.salesforce.com/blog/?p=115410) | Desligou a máscara nos agentes porque as respostas pioravam. Manteve controle de acesso e acordo de não retenção com os provedores de IA |

Não encontramos documentação clara da TOTVS nem da BIA, da Sankhya, sobre esse ponto.

### Alternativas descartadas

- **Esconder de todos:** protege, mas impede o trabalho de quem tem acesso.
- **Entregar o completo por link com login:** o dado não passaria pela IA, mas tira a pessoa da conversa. Recusada pelo responsável.
- **Liberar para todos:** ignora que nem toda pessoa do cliente precisa do dado.

## O risco aceito

O dado mostrado a quem tem permissão **passa pelo provedor de IA e fica no histórico da conversa**. Por isso a permissão começa desligada e é dada só a quem precisa. As orientações da lei estão em [Dados pessoais e LGPD](lgpd.md).

## Plano

Cada etapa que muda o sistema tem SPEC, QA e autorização de publicação próprias.

### Etapa 1: senhas protegidas (issue #204, PR #205)

- [ ] Atualizar o PR com o `main` e incluir a prova campo a campo como teste permanente.
- [ ] Criar a opção "Proteger senhas e chaves" por cliente, ligada por padrão e só do Master, com registro.
- [ ] QA até aprovar, publicar e repetir a prova em produção, sem exibir valores.

### Etapa 2: trocar senhas que podem ter sido expostas

- [ ] Entregar ao responsável a lista por cliente, sem valores e fora do repositório.
- [ ] Trocar as senhas no Sankhya, só depois da etapa 1.

### Etapa 3: permissão por pessoa

- [x] Criar "Pode ver dados pessoais" e a permissão de folha, por pessoa e por cliente.
- [x] Aplicar a permissão na conversa e no WhatsApp, e mostrar o CNPJ a todos.
- [x] Registrar as consultas que entregam dado pessoal.
- [ ] Ligar a conferência de tela por pessoa no cliente em que está desligada.
- [ ] Provar com perfis fictícios: diretor vê telefone e folha; vendedor vê telefone e não vê folha; sem permissão, `[protegido]`; sem a tela no Sankhya, recusado.
- [x] Atualizar [Dados pessoais e LGPD](lgpd.md) com o que passou a valer.

### Etapa 4: cliente desativado perde a conexão na hora

- [ ] Abrir a issue e provar de ponta a ponta. Hoje o portal responde "não existe" e a sessão aberta continua.
- [ ] Corrigir sem derrubar ninguém quando o portal estiver fora do ar.

### Etapa 5: conferir o restante

- [ ] Conferir os critérios de #187, #189, #191, #194, #196 e #202 e fechar as cumpridas.
- [ ] Levar ao responsável os números da #161, sobre as linhas que cada pessoa pode ver.

## Decisões em aberto

- Dados sensíveis bloqueados para todos na conversa: confirmar.
- Quem recebe a permissão primeiro, em cada cliente.
- Quem troca as senhas da etapa 2: o responsável ou o cliente.
