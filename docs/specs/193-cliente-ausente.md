# SPEC: sem cliente selecionado, a recusa ajuda a escolher

**Situação:** issue #193, primeira causa. Correção pedida em 26/12/2026.

Em 7 dias, 54 das 163 falhas do MCP foram "nenhum cliente selecionado". Em 41, o agente nunca tinha escolhido; em 13, a escolha se perdeu, porque a sessão expira após 30 minutos parada e recomeça a cada publicação. Depois da recusa, 17 seleções ainda falharam por nome errado ou ambíguo: produção e homologação podem ter o mesmo nome.

### AC-01: a recusa traz os clientes liberados
Mostra nome, ambiente, acesso e código dos clientes que a pessoa pode usar, lidos na hora, e manda perguntar quando o pedido não diz qual. Quem não pode listar clientes não recebe a lista. A auditoria registra a recusa sem copiar os nomes.

**Prova:** `node tests/cliente-ausente.test.js recusa`

### AC-02: nome errado ou ambíguo mostra as opções
A seleção recusada traz as mesmas informações. No nome ambíguo, só os clientes com aquele nome.

**Prova:** `node tests/cliente-ausente.test.js nome`

### AC-03: guia e estado da sessão respondem sem cliente
`mge_guia` entrega o guia. `mge_session_status` diz que não há cliente, que o ERP não foi consultado e quais são as opções. Nenhum dos dois é erro.

**Prova:** `node tests/cliente-ausente.test.js consulta`

### AC-04: nada é escolhido sozinho
Nenhuma dessas respostas seleciona cliente. Gravação sem cliente selecionado, ou com cliente diferente do selecionado, continua recusada.

**Prova:** `node tests/cliente-ausente.test.js trava`

## Limites aceitos
- A escolha perdida não é refeita automaticamente: seria escolher pela pessoa, com risco de gravar na empresa errada.
- A primeira consulta sem escolha continua contando como falha. O ganho esperado é uma chamada a menos e menos erros em seguida.
- `mge_session_status` sem cliente deixa de contar como erro: 17 dos 54 casos. A medição seguinte deve descontar isso antes de falar em melhora.
- Tempo esgotado, acesso não confirmado, conexão caída e JAR não descompilado ficam para outras entregas.
