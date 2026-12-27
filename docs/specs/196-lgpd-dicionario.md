# Issue #196 — Campos reais da folha na proteção de dados

### AC-01: Os nomes reais são reconhecidos, e os parecidos não
Salário, documentos, sindicato, raça, afastamento e exame, com os nomes do dicionário padrão, são escondidos. `SALDO`, `CODCID`, `OPERACAO` e outros do dia a dia continuam aparecendo.
**Prova:** `node tests/lgpd-protecao.test.js && node tests/lgpd-medir.test.js`

### AC-02: Nada do que já funcionava muda
WhatsApp, relatório e gateway seguem passando.
**Prova:** `node tests/lgpd-channel.test.js && node tests/relatorio.test.js && node tests/lgpd-protecao-gateway.test.js && node tests/lgpd-medir-gateway.test.js`

## Documentação
`docs/protecao-dados-passo-a-passo.md` descreve a lógica, as ferramentas, como ligar, conferir e acrescentar campo.

## Limites aceitos
- Campos próprios de cada cliente (`AD_`) com nome fora do padrão precisam ser conferidos um a um.
- Afastamento e exame passam a ser sempre bloqueados, mesmo quando o motivo não é doença.
