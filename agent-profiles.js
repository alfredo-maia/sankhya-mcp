import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { usePortal, resolveViaPortal } from './core/portal-resolve.js';

export const agentProfiles = JSON.parse(fs.readFileSync(new URL('./agent-profiles.json', import.meta.url)));

// Agentes liberados para gravar em produção (lista versionada, revisada por PR).
// profiles: "todos" = qualquer produção; "sem_homologacao" = só produção de
// cliente sem perfil de homologação cadastrado em agent-profiles.json.
export const prodWriteAgents = new Map(
  JSON.parse(fs.readFileSync(new URL('./prod-write-agents.json', import.meta.url))).agents
    .map(a => [a.id.toLowerCase(), a.profiles || 'todos'])
);

export function clientOf(name) {
  return String(name).replace(/^sankhya-/, '').split('-')[0];
}

export function hasHomologation(name) {
  const client = clientOf(name);
  return Object.entries(agentProfiles).some(([n, p]) => clientOf(n) === client && !isProduction(p));
}

export function isProduction(profile) {
  return /produ[cç][aã]o|production|prod\b/i.test(String(profile?.environment || ''));
}

// Escrita só quando o agente pede; em produção, só para agente da lista.
export function allowWrite(profile, agent, requested, name) {
  if (requested !== 'true') return false;
  if (!isProduction(profile)) return true;
  const scope = prodWriteAgents.get(String(agent).toLowerCase());
  if (scope === 'todos') return true;
  if (scope === 'sem_homologacao') return !hasHomologation(name);
  return false;
}

// Seletor: portal (token de agente) quando configurado; senão, legado (header).
// Assíncrono porque o caminho do portal faz uma chamada HTTP interna.
export async function resolveAgentAccess(req) {
  if (usePortal(req)) return resolveViaPortal(req);
  return resolveAgentProfile(req);
}

export function resolveAgentProfile(req) {
  const name = String(req.query.profile || '');
  const profile = agentProfiles[name];
  if (!profile) throw new Error('Perfil de acesso Sankhya desconhecido.');
  if (req.header('X-Sankhya-Url') !== profile.url || req.header('X-Sankhya-User') !== profile.user) {
    throw new Error(`RESULTADO=BLOQUEADO; MCP=${name}; ambiente=${profile.environment}; URL cadastrada=${profile.url}; usuário esperado=${profile.user}; Environment diverge do cadastro aprovado. Nenhum login executado.`);
  }
  const agent = req.header('X-Sankhya-Agent');
  if (!/^[a-f0-9-]{36}$/i.test(agent || '')) throw new Error('Identificação do agente ausente ou inválida.');
  const password = Buffer.from(req.header('X-Sankhya-Password') || '', 'base64').toString('utf8');
  if (!password) throw new Error(`RESULTADO=BLOQUEADO; MCP=${name}; ambiente=${profile.environment}; URL=${profile.url}; usuário=${profile.user}; senha ausente. Nenhum login executado.`);
  const writeAllowed = allowWrite(profile, agent, req.header('X-Sankhya-Allow-Write'), name);
  const hash = createHash('sha256').update(agent + '\0' + name + '\0' + password).digest('hex');
  const dir = path.join(os.homedir(), '.cache', 'sankhya-agent-env', hash);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return {
    // O upstream conserva o ambiente com que nasceu. Separar pela permissão
    // efetiva impede reutilizar leitura para escrita e escrita para leitura.
    key: `agent:${hash}:${writeAllowed ? 'write' : 'read'}:${profile.databaseType || 'unknown'}`, name, profile,
    env: {
      SANKHYA_TARGET: 'AGENT_ENV',
      SANKHYA_PROFILE: name,
      // Sobrescrever também o valor vazio impede herança do banco de outro cliente.
      SANKHYA_DB_TYPE: profile.databaseType || '',
      SANKHYA_BASE_URL: profile.url.replace(/\/mge\/?$/, ''),
      SANKHYA_MGE_USER: profile.user,
      SANKHYA_MGE_PASS: password,
      INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '',
      SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'),
      SANKHYA_LOG_PATH: path.join(dir, 'audit.log'),
      // Produção é somente leitura, exceto para os agentes de prod-write-agents.json;
      // homologação respeita o pedido do Environment.
      SANKHYA_ALLOW_WRITE: writeAllowed ? 'true' : 'false',
    },
  };
}
