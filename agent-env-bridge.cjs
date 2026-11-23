// Portable stdio bridge: only Node built-ins, compatible with Linux and Windows.
// Autentica no gateway só com o token do portal (SNK_AGENT_TOKEN, smcp_...).
// process.argv[1] opcional = clientId do portal (sessão presa ao cliente); sem
// ele, a sessão é multi-cliente (sankhya_listar_clientes/selecionar_cliente).
// Credenciais do ERP e permissão de escrita vêm do cadastro/concessão no portal.
const readline = require('node:readline');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const localUploadName = 'mge_modulo_upload_jar_local';
const bridgeVersion = '3.0.0';
const classPattern = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/;
const localUploadTool = {
  name: localUploadName,
  description: `Conector local v${bridgeVersion}. Envia JAR do disco DESTE runtime (Windows/Linux onde o agente executa) ao MCP. Informe caminho absoluto real, codJar, codModulo, SHA-256 revisado completo e classesEsperadas para ativação gerenciada. O conector lê e transmite os bytes sem base64 na conversa. Até 25 MiB. Sem confirm: dry-run; confirm=true somente com autorização de upload e rollback definidos. Não use caminhos do servidor remoto. Não invente caminhos, classes ou hash.`,
  inputSchema: { type: 'object', additionalProperties: false,
    properties: {
      caminhoArquivoCliente: { type: 'string', description: 'Caminho absoluto do JAR no runtime deste agente, por exemplo C:\\projeto\\build\\libs\\modulo.jar.' },
      codJar: { type: 'integer', minimum: 1 }, codModulo: { type: 'integer', minimum: 1 },
      sha256Esperado: { type: 'string', pattern: '^[a-fA-F0-9]{64}$' },
      classesEsperadas: { type: 'array', minItems: 1, maxItems: 30,
        items: { type: 'string', pattern: '^[A-Za-z_$][\\w$]*(\\.[A-Za-z_$][\\w$]*)*$' },
        description: 'Obrigatório para ativação gerenciada. Nomes completos de 1 a 30 classes revisadas presentes no JAR; encaminhados ao servidor sem alteração.' },
      confirm: { type: 'boolean', default: false },
      cliente: { type: 'string', description: 'Sessão multi-cliente: cliente selecionado (nome exato ou clientId). Obrigatório para gravar quando a conexão não fixa o cliente.' }
    }, required: ['caminhoArquivoCliente', 'codJar', 'codModulo', 'sha256Esperado'] }
};
function prepareLocalUpload(args) {
  if (!args || Object.keys(args).some(k => !Object.hasOwn(localUploadTool.inputSchema.properties, k))) throw new Error('Argumentos inválidos para upload local.');
  if (![args.codJar, args.codModulo].every(n => Number.isSafeInteger(n) && n > 0)
    || !/^[a-f0-9]{64}$/i.test(args.sha256Esperado || '')
    || (args.confirm !== undefined && typeof args.confirm !== 'boolean')) throw new Error('Informe IDs positivos, SHA-256 revisado completo e confirm booleano.');
  if (args.classesEsperadas !== undefined && (!Array.isArray(args.classesEsperadas) || args.classesEsperadas.length < 1
    || args.classesEsperadas.length > 30 || args.classesEsperadas.some(name => typeof name !== 'string' || !classPattern.test(name)))) {
    throw new Error('classesEsperadas deve conter de 1 a 30 nomes completos de classes Java revisadas. Nenhum upload enviado.');
  }
  const file = args.caminhoArquivoCliente;
  if (typeof file !== 'string' || !path.isAbsolute(file) || !/\.jar$/i.test(file)) throw new Error('Informe caminho absoluto de um arquivo .jar neste runtime.');
  let fd;
  let bytes;
  try {
    fd = fs.openSync(file, 'r');
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size < 1 || stat.size > 25 * 1024 * 1024) throw new Error('Esperado JAR não vazio de até 25 MiB.');
    bytes = fs.readFileSync(fd);
    if (bytes.length !== stat.size) throw new Error('Arquivo mudou durante a leitura; confira novamente o artefato revisado.');
  } catch (e) {
    if (e.code) throw new Error(`Falha ao ler o JAR neste runtime (${e.code}). Nenhum upload enviado; confira o caminho no Windows/Linux do agente.`);
    throw e;
  } finally { if (fd !== undefined) fs.closeSync(fd); }
  if (createHash('sha256').update(bytes).digest('hex') !== args.sha256Esperado.toLowerCase()) throw new Error('SHA-256 diverge do artefato revisado. Nenhum upload enviado; não substitua silenciosamente o hash.');
  return { codJar: args.codJar, codModulo: args.codModulo, nomeArquivo: path.basename(file),
    ...(args.classesEsperadas !== undefined ? { classesEsperadas: args.classesEsperadas } : {}),
    sha256Esperado: args.sha256Esperado, confirm: args.confirm === true, conteudoBase64: bytes.toString('base64'),
    ...(typeof args.cliente === 'string' && args.cliente ? { cliente: args.cliente } : {}) };
}
const profile = (process.argv[1] || '').trim();
const label = profile ? `cliente=${profile}` : 'multi-cliente';
const gateway = process.env.SNK_GATEWAY_URL;
const agentToken = (process.env.SNK_AGENT_TOKEN || '').trim();
const loginFailure = /CORE_E05421|Falha no login|senha[^"]{0,40}inv[aá]lida|usu[aá]rio[^"]{0,40}bloquead/i;
let session;
let stopped;
async function dispatch(message) {
  if (message.method === 'notifications/cancelled') return;
  const id = message.id;
  try {
    if (!gateway) throw new Error('Gateway MCP não configurado (SNK_GATEWAY_URL).');
    if (!agentToken.startsWith('smcp_')) throw new Error('RESULTADO=BLOQUEADO; token do portal ausente ou inválido em SNK_AGENT_TOKEN (gere em Tokens no portal). Nenhuma chamada enviada.');
    if (stopped && message.method === 'tools/call') throw new Error(stopped);
    if (message.method === 'tools/call' && message.params?.name === localUploadName) {
      const args = prepareLocalUpload(message.params.arguments);
      message = { ...message, params: { ...message.params, name: 'mge_modulo_upload_jar', arguments: args } };
    }
    const headers = {
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      Authorization: 'Bearer ' + agentToken,
    };
    if (session) headers['Mcp-Session-Id'] = session;
    const response = await fetch(profile ? gateway + '?profile=' + encodeURIComponent(profile) : gateway, {
      method: 'POST', headers, body: JSON.stringify(message), signal: AbortSignal.timeout(120000),
    });
    const nextSession = response.headers.get('mcp-session-id');
    if (nextSession) session = nextSession;
    const body = await response.text();
    if (!response.ok) throw new Error(`MCP=${label}; HTTP ${response.status}: ${body}`);
    if (id === undefined || !body) return;
    let result;
    if (response.headers.get('content-type')?.includes('text/event-stream')) {
      for (const event of body.split(/\r?\n\r?\n/)) {
        const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        if (data) { const item = JSON.parse(data); if (item.id === id) result = item; }
      }
    } else result = JSON.parse(body);
    if (!result) throw new Error('Gateway não retornou a resposta JSON-RPC solicitada.');
    if (message.method === 'tools/list' && Array.isArray(result.result?.tools)) {
      result.result.tools = result.result.tools.filter(tool => tool.name !== localUploadName);
      result.result.tools.push(localUploadTool);
    }
    const detail = JSON.stringify(result);
    // Só uma resposta de erro conta como falha de login; dados de consulta
    // bem-sucedida (ex.: "TÍTULOS BLOQUEADOS NO CAIXA") nunca param a conexão.
    const failed = Boolean(result.error) || result.result?.isError === true;
    if (message.method === 'tools/call' && failed && loginFailure.test(detail)) {
      stopped = `RESULTADO=BLOQUEADO; MCP=${label}; erro=${detail}. Não repetir login nesta execução; aguardar correção confirmada.`;
    }
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (error) {
    if (id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: error.message } }) + '\n');
  }
}
let queue = Promise.resolve();
readline.createInterface({ input: process.stdin }).on('line', line => {
  try { const message = JSON.parse(line); queue = queue.then(() => dispatch(message)); }
  catch { /* Ignore malformed stdio input without exposing credentials. */ }
});
