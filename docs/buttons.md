# Criar e editar botões

[Início](../README.md) · [Ferramentas](tools.md) · [Uso pelo agente](usage.md)

`mge_dd_criar_botao` e `mge_tela_editar_botao` usam a ponte DMEXE com SQL específico para Oracle ou SQL Server. A remoção continua no serviço nativo. A ponte chama `CRUDServiceProvider.saveRecord` com `rootEntity=DMEXE`; ela não salva diretamente a entidade `BotaoAcao` nem usa `DatasetSP.save`.

## Preparar a criação

Informe a instância, a descrição, o tipo e o XML da ação. Para Java, confira primeiro a classe no JAR instalado. `entityName` deve corresponder à instância do botão.

Exemplo ilustrativo de dry-run, sem gravação:

```json
{
  "nomeInstancia": "Produto",
  "descricao": "Ação de exemplo",
  "tipo": "RJ",
  "controlaAcesso": true,
  "actionConfigXml": "<actionConfig><javaCall codModulo=\"42\" className=\"br.exemplo.Botao\" entityName=\"Produto\" refreshType=\"NONE\" txManual=\"false\"/></actionConfig>",
  "confirm": false
}
```

Substitua módulo e classe pelos valores revisados. `controlaAcesso` é booleano e tem padrão `true`; use `false` somente quando esse for o requisito autorizado do botão. O tipo mantém padrão `SP` por compatibilidade, mas deve ser informado explicitamente para ações Java, scripts ou lançadores.

O dry-run prepara o bloco; não executa o banco, não comprova que a classe está carregada e não testa a ação de negócio.

## Gravação e chave

Com a escrita autorizada e `confirm=true`, a ponte executa uma única transação:

1. Valida XML, tipo da chamada, instância e, para Java, módulo e `entityName`.
2. Obtém uma trava curta `NOWAIT` e recusa descrição já existente na instância.
3. Gera `IDBTNACAO` por `STP_KEYGEN_TGFNUM` e inclui o registro. CONFIG fica como XML cru na coluna de texto do banco.

Depois da confirmação da escrita, o conector consulta a chave pela configuração e solicita `restartEntity` da instância. O gerador nativo pode consumir números mesmo quando a inclusão posterior falha. Não há chave inventada nem fallback de escrita por outro serviço.

## Interpretar o retorno

| Resultado | Próximo passo |
|---|---|
| `gravadoNoBanco=true`, com `idBtnAcao` | Conferir o cadastro e a exibição na tela. |
| `gravadoNoBanco=true`, com erro de conferência/recarga | Corrigir a pendência sem repetir a criação. O ID pode ser `null`. |
| `gravadoNoBanco=null` | Conferir TSIBTA pela descrição/instância antes de nova tentativa. O resultado da escrita é desconhecido. |

`validacaoFuncionalConfirmada=false` permanece no retorno: criar o cadastro e reiniciar metadados não executa o botão, não confirma a propagação em cada nó e não valida a regra de negócio. O cache de eventos e o teste de clique são verificações separadas.

Antes de usar, configure o [banco do perfil](configuration.md#banco-de-dados-por-ambiente). No Oracle a validação usa `XMLTABLE`; no SQL Server usa os métodos nativos do tipo `xml`. A ponte DMEXE e o gerador nativo devem estar disponíveis na versão do cliente. Testes de geração não substituem a validação no banco real.

O dry-run informa `banco=oracle` ou `banco=sqlserver`. Sem essa configuração, a preparação falha antes de login ou gravação. Veja [a configuração por ambiente](configuration.md#banco-de-dados-por-ambiente).
