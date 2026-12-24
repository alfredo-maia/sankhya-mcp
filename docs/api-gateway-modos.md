# Modos de acesso ao ERP e matriz das ferramentas

O cadastro do cliente no portal define o **Tipo de API**:

| Modo | Como o MCP entra no ERP | Cadastro pede |
|---|---|---|
| `legacy` | login `MobileLoginSP.login`, sessão JSESSIONID | URL do ERP, usuário, senha |
| `legacy_token` | o mesmo login, com o token do Gateway anexado quando o ERP exige (ver [gateway.md](gateway.md)) | URL, usuário, senha, client_id, client_secret, X-Token |
| `gateway` | só o API Gateway: `https://api.sankhya.com.br/gateway/v1/<mge\|mgecom>/service.sbr` com `Authorization: Bearer` | client_id, client_secret, X-Token |

No modo `gateway`:
- quem age no ERP é o **usuário de integração** ligado ao X-Token (tela Configurações Gateway);
- o token dura 300 s e o MCP o renova sozinho;
- o MCP pergunta ao ERP quem é esse usuário (`STP_GET_CODUSULOGADO`) e o mostra no `sankhya_selecionar_cliente` e no `mge_session_status`;
- o Gateway limita a 2.000 chamadas por minuto (cabeçalho `ratelimit-limit`).

## Regras do Gateway que o MCP trata

- **`loadRecords` exige `offsetPage` (GTW2509).** Com ele, o Sankhya devolve páginas de 50 linhas na ordem da chave. Quando a ferramenta não pede página, o MCP busca as páginas e junta tudo numa resposta, com o mesmo teto do legado: 500 linhas, ou 2.000 com `useDefaultRowsLimit="false"`, ou o `<limit>` do pedido. Passando do teto, a resposta leva `limitedResultSize`, como no legado (`core/gateway-paging.js`).
  - **Limites da junção:** são no máximo 2.000 linhas e 41 páginas por pedido.
  - **Ordenação com empate:** com `ordenarPor` não único (ex.: só data), linhas empatadas podem trocar de página. Para leituras longas, ordene por um campo único ou use `pagina`.
- **Recusas da camada do Gateway** (HTTP 4xx com `error.codigo`) chegam como `API Gateway recusou a chamada (GTWxxxx): ...`.
- **Não existe sessão JSESSIONID.** O que depende dela recusa antes de chamar o ERP:
  - envio de JAR, DANFE em PDF, exportar e importar tela, ajuda em PDF;
  - log do servidor;
  - login manual.
- **Baixar JAR não usa sessão neste modo:** o MCP lê `TSIJAR.ARQUIVO` em partes por SELECT. Ver [jars.md](jars.md#baixar-um-jar-do-erp).

## Permissões no modo `gateway`

- A trava de telas usa as liberações do **usuário de integração**, iguais para todas as pessoas com acesso ao cliente. Quem precisa de menos acesso deve ter isso resolvido na concessão do portal ou nas telas liberadas a esse usuário no Sankhya.
- A pessoa não confirma usuário do Sankhya, e um vínculo antigo dela não vale neste modo.
- Se o ERP não disser quem é o usuário, as leituras são recusadas; o MCP tenta de novo depois de 20 segundos.
- O WhatsApp é recusado: lá a regra é o acesso da própria pessoa, que este modo não conhece.
- A auditoria (tela Consultas) registra a pessoa do portal e o CODUSU de integração.
- Trocar as credenciais no cadastro refaz a identificação. Trocar o usuário de integração no Sankhya vale em até 10 minutos.

## Teste de conexão no portal

No modo `gateway`, o botão Testar faz só leituras, todas pelo Gateway (`portal/api/src/clients/gateway-probes.ts`):
1. autenticação OAuth;
2. consulta SQL que devolve 0 linhas;
3. identificação do usuário de integração;
4. leitura de cadastro com `offsetPage`.

As ferramentas marcadas com ⛔ na matriz aparecem como "Leitura fora deste teste", com o motivo. As de escrita não são exercidas. O estado das demais é deduzido da sonda do grupo, não de uma chamada a cada ferramenta.

| Mensagem | O que fazer |
|---|---|
| credencial recusada | conferir client_id, client_secret e X-Token |
| X-Token inválido, revogado ou de outro ambiente (4303) | gerar outro na tela Configurações Gateway |
| o Gateway não conseguiu chegar ao ERP (GTW3407, GTW3503, 504) | conferir se o ERP está no ar e liberar 144.22.228.211 e 144.22.217.141 no firewall |

As sondas dos modos legados ficam em `connection-test.ts` e têm um retrato completo das chamadas e do resultado em `connection-test-modos.spec.ts`.

## Matriz das ferramentas de leitura (19/12/2026)

Rodada real, só de leitura, nos dois modos e com os mesmos parâmetros:
- **legado:** NOVA (produção), pelo MCP de produção;
- **gateway:** SV Assistec (produção), com o código desta versão.

Legenda:
- ✅ funciona;
- ✅ᴾ funciona porque o MCP pagina o `loadRecords`. Antes do #143, recusava com GTW2509;
- ⛔ recusado no modo, com mensagem clara;
- ⚪ não exercitado.

| Ferramenta | Legado (NOVA) | Gateway (SV Assistec) |
|---|---|---|
| mge_session_status | ✅ | ✅ mostra `transport: gateway` |
| mge_mobile_login | ✅ | ⛔ não há login legado |
| mge_dbexplorer_query | ✅ | ✅ |
| mge_crud_find | ✅ | ✅ |
| mge_crud_load_records | ✅ | ✅ᴾ |
| mge_crud_resumir | ✅ | ✅ᴾ |
| mge_relatorio_gerar | ✅ | ✅ᴾ |
| mge_dashboard_get_layout | ✅ | ✅ |
| mge_gadget_download_xml | ✅ | ✅ |
| mge_consulta_produtos (mgecom) | ✅ | ✅ |
| mge_kardex_gerar (mgecom) | ✅ | ✅ |
| mge_simular_valores_nota | ✅ | ✅ |
| mge_nota_segunda_via | ✅ chega à confirmação | XML por consulta; DANFE em PDF ⛔. ⚪ A nota de teste não era NF-e autorizada |
| mge_boleto_segunda_via | ✅ chega à confirmação | ✅ chega à confirmação (linha digitável e PIX por consulta) |
| mge_dd_listar_tabelas | ✅ | ✅ᴾ |
| mge_dd_listar_campos | ✅ (266 campos) | ✅ᴾ (261 campos, igual ao SQL) |
| mge_dd_listar_eventos | ✅ | ✅ᴾ |
| mge_dd_listar_botoes | ✅ | ✅ᴾ |
| mge_aag_listar | ✅ | ✅ᴾ |
| mge_pref_ler | ✅ | ✅ᴾ |
| mge_tela_verificar_view | ✅ | ✅ |
| mge_tela_buscar_atributos_campo | ✅ | ✅ |
| mge_tela_buscar_painel_filtros | ✅ | ✅ |
| mge_tela_carregar_campos_apresentacao | ✅ | ✅ |
| mge_tela_carregar_campos_tabela | ✅ | ✅ |
| mge_tela_listar_categorias | ✅ | ✅ |
| mge_tela_buscar_filtro_formulario | ✅ | ✅ |
| mge_tela_ler_config_pesquisa | ✅ | ✅ |
| mge_tela_exportar_entidade | ✅ chega ao ERP | ⛔ precisa de download na sessão |
| mge_tela_ajuda_abrir | ✅ | ✅ |
| mge_tela_listar_telas | ✅ | ✅ᴾ |
| mge_tela_listar_opcoes | ✅ | ✅ᴾ |
| mge_tela_listar_propriedades_campo | ✅ | ✅ᴾ |
| mge_tela_listar_ligacoes | ✅ | ✅ᴾ |
| mge_tela_listar_classes_modulo | ✅ | ✅ |
| mge_tela_procedure_existe | ✅ | ✅ |
| mge_menu_listar_pastas | ✅ | ✅ |
| mge_menu_localizar_lancador | ✅ | ✅ |
| mge_guia | ✅ | ✅ |
| mge_certificacao_regras | ✅ | ⚪ por SQL (#161) |
| mge_modulo_listar | ✅ | ✅ |
| mge_modulo_baixar_jar | ✅ | ⚪ por SQL (#159) |
| mge_modulo_descompilar_jar | ✅ | ⚪ por SQL (#159) |
| mge_modulo_ler_classe | ✅ | ⚪ depois de descompilar |
| mge_modulo_buscar_codigo | ✅ | ⚪ depois de descompilar |
| mge_modulo_status_ativador | ✅ | ✅ |
| mge_modulo_status_deploy | ✅ | ⚪ sem ativador cadastrado (#144) |
| mge_modulo_listar_deploys | ✅ | ⚪ sem ativador cadastrado (#144) |
| mge_servidor_log | ⚪ não rodado (pesado no ERP de produção) | ⛔ precisa de download na sessão |

Fora desta matriz:
- **Ferramentas de escrita:** passam pelo mesmo transporte, mas não foram exercitadas no Gateway.
- **Relay e ativador:** são a #144.
- **Identidade e trava de permissões:** são a #142.
