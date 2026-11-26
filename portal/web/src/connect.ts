// Geração dos snippets de configuração por agente de IA.
// A URL do MCP é fixa por ambiente (VITE_MCP_URL); o profile é o clientId.
// Autenticação: um único token, o token de agente do portal, no header
// Authorization (Bearer). Não existe mais token do servidor.

export const MCP_URL =
  (import.meta.env.VITE_MCP_URL as string) ||
  'https://sankhya-mcp.aponta.cloud/mcp';

export type AgentId =
  | 'claude-code'
  | 'codex'
  | 'claude-desktop'
  | 'claude-web'
  | 'gemini'
  | 'cursor'
  | 'antigravity'
  | 'multica'
  | 'chatgpt';

/**
 * Como o cliente consome a configuração:
 *  - json:       cola um arquivo/trecho JSON (Desktop, Cursor, Gemini, Antigravity, Multica)
 *  - ui-headers: cola URL + header em campos da interface (Claude Web)
 *  - oauth:      só a URL; autentica por OAuth no portal (ChatGPT)
 *  - toml:       bloco TOML no config do agente (Codex)
 *  - cli:        comando de terminal que registra o servidor (Claude Code)
 */
export type AgentKind = 'json' | 'ui-headers' | 'oauth' | 'toml' | 'cli';

/** Variável de ambiente de onde o Codex lê o token de agente (Authorization). */
export const CODEX_TOKEN_ENV = 'SANKHYA_MCP_TOKEN';

export interface AgentInfo {
  id: AgentId;
  label: string;
  kind: AgentKind;
  file: string; // onde colar (json) ou caminho na interface (ui-headers/oauth)
  /** texto corrido; trechos entre crases viram <code> na tela */
  note: string;
}

export const AGENTS: AgentInfo[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    kind: 'cli',
    file: 'terminal, dentro da pasta do projeto',
    note: 'Rode o comando abaixo e confira com `claude mcp list`. Dentro do Claude Code, `/mcp` mostra o estado da conexão.',
  },
  {
    id: 'codex',
    label: 'Codex',
    kind: 'toml',
    file: '~/.codex/config.toml',
    note: `O Codex lê o token de uma variável de ambiente: defina ${CODEX_TOKEN_ENV} antes de abrir o Codex. Confira com \`codex mcp list\`.`,
  },
  {
    id: 'claude-desktop',
    label: 'Claude Desktop',
    kind: 'json',
    file: 'claude_desktop_config.json',
    note: 'Claude Desktop > Settings > Developer > Edit Config. Requer Node.js instalado (o trecho usa npx mcp-remote). Reinicie o Claude depois de salvar.',
  },
  {
    id: 'claude-web',
    label: 'Claude Web',
    kind: 'ui-headers',
    file: 'claude.ai > Settings > Connectors > Add custom connector',
    note: 'Cole a URL abaixo, escolha "No sign-in" e adicione o header Authorization em "Request headers". Funciona sem OAuth.',
  },
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    kind: 'oauth',
    file: 'ChatGPT > Settings > Connectors > Developer mode > Create',
    note: 'Cole a URL, escolha Authentication = OAuth e autorize no portal. (Requer o servidor OAuth do portal ativo.)',
  },
  {
    id: 'cursor',
    label: 'Cursor',
    kind: 'json',
    file: '.cursor/mcp.json (no projeto) ou ~/.cursor/mcp.json',
    note: 'Cursor > Settings > MCP > Add. Ative o servidor na lista.',
  },
  {
    id: 'gemini',
    label: 'Gemini',
    kind: 'json',
    file: '~/.gemini/settings.json',
    note: 'Gemini CLI / Code Assist. Rode `gemini mcp list` para conferir.',
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    kind: 'json',
    file: 'mcp_config.json (Agent > MCP Servers > Manage MCP Servers > View raw config)',
    note: 'Junte o trecho abaixo ao objeto `mcpServers` do arquivo e salve.',
  },
  {
    id: 'multica',
    label: 'Multica',
    kind: 'json',
    file: 'Settings > MCP servers > Add MCP Server > aba JSON',
    note: 'Dê um nome ao servidor (letras, números, - e _) e cole na aba JSON só o objeto abaixo, sem `mcpServers`. Também pode salvar na biblioteca do workspace e reusar por agente.',
  },
];

export interface SnippetCtx {
  /** null = token de todos os clientes: sem ?profile, o agente escolhe na sessão */
  clientId: string | null;
  env: string; // environment do cliente, para nomear o servidor
  clientName?: string | null; // nome do cliente, para o servidor não colidir entre clientes
  agentToken: string; // token de agente do portal (vai no Authorization: Bearer)
}

const TOKEN_PLACEHOLDER = '<SEU_TOKEN_DE_AGENTE>';

function slug(v: string): string {
  return String(v || '')
    .normalize('NFD') // "Produção" -> "producao", não "produ-o"
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

/**
 * Nome do servidor MCP no agente. Inclui o cliente: dois clientes de produção
 * não podem virar "sankhya-producao" duas vezes (um sobrescreveria o outro e,
 * dentro do agente, as ferramentas não diriam de qual cliente são).
 * Token de todos os clientes (env null) = um servidor só, "sankhya".
 */
export function serverName(env: string | null, clientName?: string | null): string {
  if (env === null) return 'sankhya';
  const parts = [slug(clientName || ''), slug(env)].filter(Boolean);
  return `sankhya-${parts.join('-') || 'erp'}`;
}

/**
 * URL do endpoint MCP. Com clientId fixa o cliente (?profile=); sem ele, o
 * gateway entra no roteamento multi-cliente (sankhya_selecionar_cliente).
 */
export function endpointUrl(clientId: string | null): string {
  return clientId ? `${MCP_URL}?profile=${encodeURIComponent(clientId)}` : MCP_URL;
}

/** URL "limpa" (OAuth): sem profile — o cliente vem do consentimento. */
export function oauthUrl(): string {
  return MCP_URL;
}

/** Header para os clientes baseados em header (um só: Authorization). */
export function headerPairs(c: SnippetCtx): { name: string; value: string }[] {
  return [{ name: 'Authorization', value: `Bearer ${c.agentToken || TOKEN_PLACEHOLDER}` }];
}

export function buildSnippet(agent: AgentId, c: SnippetCtx): string {
  const name = c.clientId ? serverName(c.env, c.clientName) : serverName(null);
  const u = endpointUrl(c.clientId);
  const tok = c.agentToken || TOKEN_PLACEHOLDER;

  if (agent === 'claude-desktop') {
    return JSON.stringify(
      {
        mcpServers: {
          [name]: {
            command: 'npx',
            args: [
              '-y',
              'mcp-remote',
              u,
              '--header',
              `Authorization: Bearer ${tok}`,
            ],
          },
        },
      },
      null,
      2,
    );
  }

  const headers = { Authorization: `Bearer ${tok}` };

  if (agent === 'codex') {
    // Codex: Authorization só via bearer_token_env_var
    // (docs: learn.chatgpt.com/docs/extend/mcp).
    return [
      '# ~/.codex/config.toml',
      `[mcp_servers.${name}]`,
      `url = "${u}"`,
      `bearer_token_env_var = "${CODEX_TOKEN_ENV}"`,
      '',
      '# No terminal (ou no perfil do shell), antes de abrir o Codex:',
      `# export ${CODEX_TOKEN_ENV}="${tok}"`,
    ].join('\n');
  }

  if (agent === 'claude-code') {
    // Claude Code: add-json aceita o objeto HTTP completo com headers
    // (docs: code.claude.com/docs/en/mcp).
    // Legível: continuação de linha e JSON indentado dentro de aspas simples
    // (o shell preserva as quebras; o JSON continua válido). Uma ' no JSON
    // vira '\'' para não fechar a aspa.
    const cfg = JSON.stringify({ type: 'http', url: u, headers }, null, 2)
      .replace(/'/g, `'\\''`)
      .split('\n')
      .join('\n  ');
    return `claude mcp add-json ${name} \\\n  '${cfg}'`;
  }

  if (agent === 'antigravity') {
    // Antigravity: servidores remotos usam serverUrl (url/httpUrl são legados).
    return JSON.stringify(
      { mcpServers: { [name]: { serverUrl: u, headers } } },
      null,
      2,
    );
  }

  if (agent === 'gemini') {
    return JSON.stringify(
      { mcpServers: { [name]: { httpUrl: u, headers } } },
      null,
      2,
    );
  }

  if (agent === 'multica') {
    // Multica: a aba JSON do "Add MCP Server" recebe só a config de UM servidor
    // (o nome vai no campo "Server name"); com "mcpServers" ela recusa com
    // "must include a command or URL".
    return JSON.stringify({ type: 'http', url: u, headers }, null, 2);
  }

  // cursor: url + headers
  return JSON.stringify(
    { mcpServers: { [name]: { url: u, headers } } },
    null,
    2,
  );
}
