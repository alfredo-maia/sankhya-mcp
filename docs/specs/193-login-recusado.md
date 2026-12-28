# SPEC: senha recusada pelo Sankhya não é mandada de novo a cada chamada

**Situação:** issue #193, causa "acesso não confirmado". Correção pedida em 27/12/2026.

O Sankhya bloqueia o usuário por dias após poucas senhas recusadas: o padrão é 3 (Central de Ajuda, artigo 360044109694). Em 14 dias houve 19 recusas "não foi possível confirmar agora o acesso", 13 delas num período em que o login do usuário de serviço falhava. A mensagem mandava "tentar de novo em instantes", cada tentativa mandava a senha outra vez, e uma consulta podia mandá-la duas vezes: no caminho principal e na reserva.

### AC-01: uma recusa, uma senha enviada
Depois que o Sankhya recusa o login, nenhuma chamada manda a mesma senha até a pausa acabar. Vale para consultas, estado da sessão, login manual, caminho de reserva e chamadas simultâneas, inclusive login manual. Mensagem desconhecida e HTTP 401 ou 403 contam como recusa.

**Prova:** `node tests/login-recusado.test.js para`

### AC-02: a pausa é da conta, não do processo
Processos de leitura, de escrita e de pessoas diferentes que usam a mesma conta respeitam a mesma pausa, inclusive na invalidação nó a nó do cluster. O arquivo da pausa só é lido pelo dono e não guarda a senha.

**Prova:** `node tests/login-recusado.test.js compartilha`

### AC-03: volta sozinho
A pausa dura 30 minutos, depois 60 e depois 120, com uma tentativa ao fim de cada uma. Login aceito zera a contagem. Se a gravação da nova pausa falhar, vale a que ficou na memória, não a vencida do disco. Usuário, senha ou endereço corrigido no portal vale na hora.

**Prova:** `node tests/login-recusado.test.js libera`

### AC-04: falha passageira não pausa
Licenças esgotadas, HTTP 500 e página de manutenção não são recusa da senha: a chamada seguinte tenta de novo, e a conferência de acesso não manda conferir a senha.

**Prova:** `node tests/login-recusado.test.js passageira`

### AC-05: a mensagem conta a causa
O erro traz a resposta do Sankhya, até que horas está pausado, o que conferir e a ordem de não repetir. As conferências de acesso dizem que o login foi recusado, sem mostrar o usuário de serviço. A senha não aparece em mensagem nem em log, mesmo que o Sankhya a repita na resposta: no erro HTTP do servidor sai só o código. Erro do servidor e queda de rede não travam a sessão do agente. As outras falhas de conferência continuam como antes.

**Prova:** `node tests/login-recusado.test.js motivo`

## Limites aceitos
- Usuário desbloqueado no Sankhya com a mesma senha espera o fim da pausa, de até 2 horas.
- A pausa some quando o MCP é recriado numa publicação: uma tentativa a mais por publicação.
- Dois processos que tentam no mesmo instante, antes da primeira resposta, podem mandar uma senha cada.
- Se o disco não aceitar a gravação, a pausa vale só no processo que recebeu a recusa: cada processo da conta pode mandar uma senha por pausa. Recusar todo login com disco cheio derrubaria o MCP inteiro.
- O teste de conexão e a confirmação de usuário do portal são pedidos por uma pessoa e não entram na pausa.
- Consulta enviada duas vezes por tempo esgotado e gravação sem aviso de conferência ficam para as próximas entregas da #193.
