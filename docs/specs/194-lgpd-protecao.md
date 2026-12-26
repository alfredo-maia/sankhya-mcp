# Issue #194 — Máscara de dados pessoais e bloqueio de sensíveis, por empresa

### AC-01: Com a opção ligada, o dado não chega ao agente
CPF, telefone, e-mail, endereço e salário viram `[protegido]`; saúde, sindicato, raça, religião, biometria e política viram `[bloqueado]`, em JSON, XML e serviço genérico. SQL que troca o nome do campo pessoal e pedido que cita campo sensível são recusados. Texto longo não trava o gateway.
**Prova:** `node tests/lgpd-protecao.test.js`

### AC-02: Cada opção age sozinha, só na empresa escolhida, e desligada nada muda
Com o gateway real e portal e ERP simulados: as quatro combinações, a troca de empresa na mesma sessão, a recusa que não chega ao ERP e a medição que conta depois da proteção.
**Prova:** `node tests/lgpd-protecao-gateway.test.js && node tests/lgpd-medir-gateway.test.js`

### AC-03: A máscara nunca é gravada, e o WhatsApp continua mascarando
Gravação com o texto da máscara é recusada, com a proteção ligada ou não.
**Prova:** `node tests/lgpd-protecao.test.js && node tests/lgpd-channel.test.js && node tests/relatorio.test.js`

### AC-04: O administrador liga e desliga no portal, e uma empresa não afeta a outra
As opções nascem desligadas, são salvas com o cadastro e não mexem nas outras. Quem não é administrador não liga. A tela avisa que é preciso reconectar.
**Prova:** `node tests/portal-dados-pessoais.test.js && cd portal/web && npm run build && cd ../api && npm run build && cd ../.. && node tests/e2e/tenant-isolation.e2e.js`

## Limites aceitos
- Nome e razão social, arquivos gerados (PDF, imagem, planilha, XML), texto livre e o que é colado na conversa não são protegidos.
- O reconhecimento é pelo nome do campo e pelo formato; view ou campo próprio com outro nome pode escapar.
- A opção vale a partir da próxima conexão ou seleção da empresa.
- As provas usam ERP simulado. A aparência é conferida por imagem, à mão.
