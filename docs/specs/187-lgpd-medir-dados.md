# Issue #187 — Medir os dados pessoais que o MCP entrega à IA

Primeira etapa: documentar, orientar e medir. Nenhuma resposta do MCP muda. Desligado por padrão, por empresa.

### AC-01: Contar por categoria, sem guardar valores
O gateway conta dados pessoais e sensíveis pelo nome do campo e pelo formato, em JSON e XML. O resultado tem só categorias e números. Valor vazio ou já mascarado não conta. Vale para os formatos das ferramentas, inclusive campo de ligação (`Parceiro.NOMEPARC`).
**Prova:** `node tests/lgpd-medir.test.js`

### AC-02: Observar não muda a resposta
Com `security.dadosPessoais = observar`, a resposta é idêntica à da empresa sem a opção, e a auditoria recebe a contagem. Sem a opção, nada é contado. O custo é proporcional ao tamanho do texto, mesmo sem quebras. Se a empresa muda durante a chamada, ela não é medida.
**Prova:** `node tests/lgpd-medir-gateway.test.js`

### AC-03: O portal guarda só números conhecidos
A auditoria aceita só categorias conhecidas e números inteiros. A opção é preservada quando a tela salva a segurança sem enviá-la.
**Prova:** `cd portal/api && npm test -- dados-pessoais`

### AC-04: Resumo respeita o alcance de cada pessoa
`GET /me/consultas/dados-pessoais` soma por empresa. Quem não tem acesso à empresa recebe "não encontrada", e os números dela não aparecem, nem os das próprias chamadas antigas.
**Prova:** `cd portal/api && npm test -- dados-pessoais`

## Limites aceitos
- Texto livre (observação, histórico) só é contado pelo formato: CPF, CNPJ, e-mail e telefone. Doença escrita em frase não é percebida.
- Campo renomeado no SQL (`CGC_CPF AS X`) só é contado se o valor tiver formato conhecido.
- Os nomes de campos sensíveis são genéricos e precisam ser conferidos no dicionário de cada cliente.
- CPF e CNPJ dividem a categoria, porque o Sankhya usa o mesmo campo (`CGC_CPF`).
- O resumo soma até 999 chamadas por consulta e avisa quando houver mais.
- PDF, imagem e planilha gerados, erros e recusas não são medidos. XML ou texto acima de 2 milhões de caracteres é contado só no começo. JSON acima de 8 milhões não é contado pelo nome do campo, e o dado sensível pode sair como zero. O resumo mostra quantas chamadas ficaram assim em `chamadasParciais`.
- Sem tela nesta etapa: a opção é ligada pela API do portal.
