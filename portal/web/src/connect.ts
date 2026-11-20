// Geração dos snippets de configuração por agente de IA.
// A URL do MCP é fixa por ambiente (VITE_MCP_URL); o profile é o clientId.

export const MCP_URL =
  (import.meta.env.VITE_MCP_URL as string) ||
  'https://sankhya-mcp.aponta.cloud/mcp';

export type AgentId = 'claude' | 'gemini' | 'cursor' | 'antigravity';

export interface AgentInfo {
  id: AgentId;
  label: string;
  file: string;
  note: string;
}

export const AGENTS: AgentInfo[] = [
  {
    id: 'claude',
    label: 'Claude',
    file: 'claude_desktop_config.json',
    note: 'Claude Desktop → Settings → Developer → Edit Config. Reinicie o Claude depois de salvar.',
  },
  {
    id: 'cursor',
    label: 'Cursor',
    file: '.cursor/mcp.json (no projeto) ou ~/.cursor/mcp.json',
    note: 'Cursor → Settings → MCP → Add. Ative o servidor na lista.',
  },
  {
    id: 'gemini',
    label: 'Gemini',
    file: '~/.gemini/settings.json',
    note: 'Gemini CLI / Code Assist. Rode "gemini mcp list" para conferir.',
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    file: 'Settings → MCP Servers → Add custom server',
    note: 'Cole a URL e os headers nos campos do servidor MCP.',
  },
];

export interface SnippetCtx {
  clientId: string;
  env: string; // environment do cliente, para nomear o servidor
  agentToken: string; // token do portal (X-Sankhya-Agent-Token)
  serverToken: string; // Bearer do endpoint do MCP (SANKHYA_HTTP_TOKEN)
}

function serverName(env: string): string {
  const slug = String(env || 'sankhya')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  return `sankhya-${slug || 'erp'}`;
}

function url(clientId: string): string {
  return `${MCP_URL}?profile=${encodeURIComponent(clientId)}`;
}

export function buildSnippet(agent: AgentId, c: SnippetCtx): string {
  const name = serverName(c.env);
  const u = url(c.clientId);
  const bearer = c.serverToken || '<TOKEN_DO_SERVIDOR_MCP>';
  const tok = c.agentToken || '<SUA_CHAVE_DO_PORTAL>';

  if (agent === 'claude') {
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
              `Authorization: Bearer ${bearer}`,
              '--header',
              `X-Sankhya-Agent-Token: ${tok}`,
            ],
          },
        },
      },
      null,
      2,
    );
  }

  const headers = {
    Authorization: `Bearer ${bearer}`,
    'X-Sankhya-Agent-Token': tok,
  };

  if (agent === 'gemini') {
    return JSON.stringify(
      { mcpServers: { [name]: { httpUrl: u, headers } } },
      null,
      2,
    );
  }

  // cursor e antigravity: url + headers
  return JSON.stringify(
    { mcpServers: { [name]: { url: u, headers } } },
    null,
    2,
  );
}
