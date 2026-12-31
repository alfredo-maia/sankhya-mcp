# SPEC: registrar evento MD-e e excluir nota

**Situação:** issue #218, pedida em 31/12/2026.

## De onde vêm as chamadas
O Portal do Desenvolvedor não documenta estes serviços. Os nomes e os corpos vêm das telas do próprio Sankhya, versão 4.14:

| Ação | Serviço | Origem |
|---|---|---|
| MD-e | `mge@ImportacaoXMLNotasSP.registrarManifestacao` | `AcoesMDe.controller.js` |
| Excluir | `mgecom@CACSP.excluirNotas` | `CentralNotas.component.js` |

O Sankhya não devolve o `cStat`: resposta vazia é o "Ação registrada!" da tela. O resultado sai de `TGFMDELOG` (evento e XML da SEFAZ) e de `TGFMDEMSGS` (rejeições). Ele também grava com `STATUS = 'M'` as rejeições 573, 650 e 651, então só o `cStat` decide.

### AC-01: sem confirmar, só lê
Sem `confirm=true`, nada é enviado. A prévia do MD-e traz a nota, os eventos já gravados, se o pedido já existe e o aviso quando o Sankhya for tentar a ciência antes da confirmação. A da exclusão traz vínculos, títulos, livro fiscal e itens que mexem no estoque. As duas mostram cliente, ambiente, URL e `TGFEMP.NFE`, e a URL é a do cadastro. As duas conferem o cadastro do cliente no portal a cada chamada: se nome, tipo, URL ou usuário mudou depois da seleção, a chamada seguinte é recusada, sem envio, até o cliente ser selecionado de novo; aí valem os dados novos.

**Prova:** `node tests/nota-acoes.test.js previa cadastro`

### AC-02: evento registrado
Os quatro eventos vão com o código e o corpo da tela. O retorno traz `cStat`, `xMotivo`, protocolo e a linha nova de `TGFMDELOG`, sem o documento e o e-mail que vêm no XML. Só 135 e 136 valem como registrado.

**Prova:** `node tests/nota-acoes.test.js registra`

### AC-03: evento recusado antes do envio
Não envia: evento já registrado para a chave, nota inexistente, chave inválida, chave repetida em mais de uma nota recebida (pedida pela chave ou pela NUNOTA; a saída da filial que emitiu tem a mesma chave da entrada e não conta como repetição), nota emitida pela própria empresa, modelo diferente de 55, empresa sem ambiente de NF-e, desconhecimento ou não realizada sem `permitir_evento_irreversivel`, e não realizada sem justificativa de 15 a 255 caracteres.

**Prova:** `node tests/nota-acoes.test.js recusa`

### AC-04: resposta vazia não é sucesso
Depois do envio, o banco é relido. Rejeição, duplicidade na SEFAZ, erro do ERP, resposta vazia e queda de conexão voltam como erro, com a mensagem original e o que mudou. SEFAZ que não respondeu é dita como tal, porque ela pode ter registrado o evento. O evento nunca é enviado duas vezes.

**Prova:** `node tests/nota-acoes.test.js falha`

### AC-05: lote
Uma nota por vez, na ordem pedida, parando na primeira que não for registrada. O retorno diz o que foi feito e o que ficou.

**Prova:** `node tests/nota-acoes.test.js lote`

### AC-06: nota excluída
Só conta como excluída a nota que saiu de `TGFCAB`; contagem que não veio não prova nada. A confirmada (`STATUSNOTA = 'L'`) e o cupom também precisam ganhar registro novo em `TGFCAB_EXC`. A pendente não ganha: o gatilho `TRG_DLT_TGFCAB` do Sankhya só copia as outras, o que foi visto na homologação. Nesse caso o retorno avisa e traz os dados da nota antes da exclusão.

**Prova:** `node tests/nota-acoes.test.js exclui naoexclui`

### AC-07: nota não excluída
NF-e autorizada, nota com livro fiscal e perfil só de leitura não enviam nada. Se o ERP recusar, perguntar algo ou responder vazio, volta erro com a mensagem original e o estado da nota. `removeRecord` não é usado.

**Prova:** `node tests/nota-acoes.test.js naoexclui`

## Limites aceitos
- O `cliente` obrigatório e igual ao selecionado é conferido no gateway, como nas outras gravações.
- No MD-e, a tela confere os acessos do usuário aos botões; o MCP segue a concessão de escrita e o usuário do Sankhya cadastrado no cliente.
- Pergunta do ERP durante a exclusão é mostrada, não respondida: a nota fica como está.
- Duas chamadas simultâneas para a mesma nota: a SEFAZ recusa a segunda por duplicidade.
- Lote de até 50 notas; depois de 3 minutos, para antes da próxima e diz quais ficaram.
