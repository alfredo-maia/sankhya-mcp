# PR #178 — Aprendizados das consultas do WhatsApp

O assistente reaproveita campos que funcionaram na empresa. As permissões continuam as mesmas.

### AC-01: Aprender com a correção
Uma consulta corrigida com dados ensina apenas nomes de campos. A próxima conversa recebe o caminho. Recusas de acesso ficam fora. Uma gravação recusada não conta como reuso.
**Prova:** `node tests/whatsapp-caderno.test.js`

### AC-02: Respeitar a empresa e a memória
Com a memória desligada ou após troca de empresa, o caderno não retorna nem grava itens. Cada empresa mantém até 20 caminhos.
**Prova:** `cd portal/api && npm test -- wa-caderno`

### AC-03: Administrar aprendizados
Na aba Aprendizados, o administrador pode listar e apagar itens da empresa. Conferir também em navegador nos dois temas e tamanhos.
**Prova:** `cd portal/api && npm test -- wa-caderno`
