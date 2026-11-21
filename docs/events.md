# Eventos programáveis

[Início](../README.md) · [Ferramentas](tools.md) · [Operação](operations.md)

Para pedir uma alteração ao agente, siga o [exemplo de uso](usage.md#alterar-um-evento). Abaixo estão as ferramentas, o formato da configuração e como interpretar uma gravação com cache pendente.

## Caminhos de escrita

| Ferramenta | Operação |
|---|---|
| `mge_dd_criar_evento` | Inclui um novo registro em `TSIEVP` pela DMEXE. |
| `mge_tela_editar_evento` | Atualiza somente o `NUEVENTO` informado. |
| `mge_dd_ativar_desativar_evento` | Altera `ATIVO` somente no evento informado. |
| `mge_dd_reiniciar_cache_eventos` | Retoma a recarga; não cria/edita eventos. |
| `mge_dd_remover_evento` | Continua usando o serviço nativo de remoção. |

O conector não copia/desativa eventos em lote nem troca o JAR do módulo durante essas operações.

## Criar sem executar a escrita

Exemplo de dry-run para preparar um evento Java inicialmente inativo:

```json
{
  "nomeInstancia": "ItemNota",
  "descricao": "[Exemplo] Trava de item — módulo 42",
  "tipo": "RJ",
  "configXml": "<eventConfig><javaCall codModulo=\"42\" className=\"br.exemplo.TravaItem\" entityName=\"ItemNota\"/></eventConfig>",
  "ativo": false
}
```

Substitua nomes, IDs e classe pelos dados revisados da demanda. O exemplo não envia a gravação. O schema mantém `ativo=true` como padrão quando omitido; informe o estado desejado explicitamente.

Uma criação confirmada usa `STP_KEYGEN_TGFNUM` para gerar a chave e depois consulta o registro pela instância, descrição e configuração. Não usa `MAX+1` para `NUEVENTO`. A descrição deve ser única na instância para permitir essa conferência.

A operação usa uma trava curta `NOWAIT` em `TSIEVP`: se o recurso estiver ocupado, falha sem esperar indefinidamente ou repetir a escrita. A numeração nativa é autônoma e pode consumir números mesmo se a inclusão posterior falhar. Não há fallback para um ID inventado.

## Configuração e edição

CONFIG é XML cru em CLOB (Oracle) ou texto Unicode (SQL Server), sem base64 persistido. Tipos aceitos:

- `RJ`: `<eventConfig><javaCall codModulo="42" className="br.exemplo.TravaItem"/></eventConfig>`.
- `SP`: `<eventConfig><dbCall name="STP_EXEMPLO"/></eventConfig>`.

O bloco Oracle valida XML, tipo da chamada e existência do módulo Java. DTD e entidades externas são recusadas. Isso não prova que uma classe ou procedure execute corretamente. A compatibilidade do XML DB e do gerador de chaves precisa ser validada no banco do cliente.

Na edição, os campos aceitos são `DESCRICAO`, `TIPO`, `CONFIG`, `ATIVO`, `RESOURCEID`, `ORDEM` e `NOMEINSTANCIA`. `NUEVENTO` não é alterável; `CODMODULO` pertence ao XML, não é uma coluna editável de `TSIEVP`.

Em `mge_dd_ativar_desativar_evento`, `ativo` é booleano (`true`/`false`). Na edição genérica, `campos.ATIVO` usa `S`/`N`. A string `"false"` não equivale ao booleano `false`.

## Por que reiniciar a entidade não basta

O `EventoProgramavelListener` nativo chama `EntityListenerDelegator.resetListeners`. Uma gravação SQL não dispara esse listener. No fonte local 4.14, `restartEntity` recarrega metadados, mas não executa essa limpeza explícita do cache de eventos.

Por isso o novo fluxo separa:

1. Gravar o evento e conferir a chave.
2. Reiniciar a entidade anterior/nova, se necessário.
3. Solicitar `RESET_EVENTS` ao componente Java, exigindo confirmação dos nós esperados.
4. Validar o comportamento da regra no fluxo funcional/QA da demanda.

## Interpretar sucesso parcial

| Campo | Interpretação |
|---|---|
| `gravadoNoBanco=true` | A escrita foi confirmada; não repetir a criação. |
| `nuEvento` | Chave identificada após a inclusão; pode ser `null` se a conferência falhar. |
| `cacheEventos.confirmado=false` | A ativação do cache ainda não foi confirmada. |
| `naoRepetirGravacao=true` | Corrigir/conferir o estado sem reenviar a operação de escrita. |
| `validacaoFuncionalConfirmada=false` | A regra de negócio não foi exercitada pela ferramenta. |

Sem componente instalado/configurado ou com qualquer nó pendente, a ferramenta pode devolver `isError=true` junto com `gravadoNoBanco=true`. Isso não significa que a transação foi desfeita.

Para retomar somente a recarga, use `mge_dd_reiniciar_cache_eventos` com `nomeInstancia` e, quando autorizado, `confirm=true`. Não desative os eventos antigos com base apenas no `ATIVO` do banco ou na listagem de classes de um módulo.

O dry-run informa `banco=oracle` ou `banco=sqlserver`. Sem essa configuração, a preparação falha antes de login ou gravação. Veja [a configuração por ambiente](configuration.md#banco-de-dados-por-ambiente).
