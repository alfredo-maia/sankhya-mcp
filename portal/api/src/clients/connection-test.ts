import net from 'node:net';
import { ClientRecord } from './client.types';
import { ProbeKey, ToolAccess, TOOL_GROUPS } from './tool-catalog';
import { FORA_DO_GATEWAY, runGatewayProbes } from './gateway-probes';
import { fetchNoMesmoServidor } from './mesmo-servidor';

/** Dica de VPN resolvida pelo serviço: rótulo da rede + status do túnel. */
export interface VpnHint {
  label: string;
  status: string; // TunnelStatus: 'up' | 'connecting' | 'down' | 'inactive' | 'unknown'
}

/** Mensagem quando o cliente depende de uma VPN que não está conectada agora. */
export function vpnInactiveMessage(label: string): string {
  return (
    `Este cliente usa a VPN "${label}", que não está conectada agora. ` +
    'Um admin precisa ativá-la em Redes VPN (botão Testar). Login NÃO tentado.'
  );
}

export interface TestStep {
  name: string;
  ok: boolean;
  detail: string;
}

export type ToolStatus = 'ok' | 'fail' | 'skip';

export interface ToolReport {
  name: string;
  group: string;
  access: ToolAccess;
  status: ToolStatus;
  detail: string;
}

export interface TestSummary {
  total: number;
  ok: number;
  fail: number;
  skip: number;
  read: number;
  write: number;
}

export interface TestResult {
  ok: boolean;
  apiType: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  steps: TestStep[];
  tools: ToolReport[];
  summary: TestSummary;
}

const TIMEOUT_MS = 20000;

/** Normaliza a base: remove barra final e um sufixo /mge, para re-anexar /mge. */
function mgeBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '').replace(/\/mge$/i, '');
}

/** host + porta efetiva do baseUrl (porta default pelo esquema). */
function hostPortOf(baseUrl: string): { host: string; port: number } {
  const u = new URL(baseUrl);
  const port = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;
  return { host: u.hostname, port };
}

/** connect TCP curto só para provar alcance de rede (não fala protocolo). */
function tcpReachable(
  host: string,
  port: number,
  timeoutMs = 4000,
): Promise<{ ok: boolean; detail: string }> {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let done = false;
    const finish = (ok: boolean, detail: string) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve({ ok, detail });
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true, 'socket aberto'));
    sock.once('timeout', () => finish(false, `timeout após ${timeoutMs / 1000}s`));
    sock.once('error', (e: NodeJS.ErrnoException) =>
      finish(false, e.code || e.message || 'erro de conexão'),
    );
    try {
      sock.connect(port, host);
    } catch (e) {
      finish(false, e instanceof Error ? e.message : 'erro ao abrir socket');
    }
  });
}

/** Monta a seção de tools toda como 'skip' (usada quando a rede é inalcançável). */
function buildToolsSkipped(reason: string): {
  tools: ToolReport[];
  summary: TestSummary;
} {
  const tools: ToolReport[] = [];
  for (const g of TOOL_GROUPS) {
    const localOk = g.probe === 'local';
    for (const name of g.read) {
      tools.push({
        name,
        group: g.label,
        access: localOk ? 'local' : 'read',
        status: localOk ? 'ok' : 'skip',
        detail: localOk ? 'ferramenta local do MCP (independe do ERP)' : reason,
      });
    }
    for (const name of g.write) {
      tools.push({
        name,
        group: g.label,
        access: 'write',
        status: 'skip',
        detail: reason,
      });
    }
  }
  const summary: TestSummary = {
    total: tools.length,
    ok: tools.filter((t) => t.status === 'ok').length,
    fail: tools.filter((t) => t.status === 'fail').length,
    skip: tools.filter((t) => t.status === 'skip').length,
    read: tools.filter((t) => t.access === 'read' || t.access === 'local').length,
    write: tools.filter((t) => t.access === 'write').length,
  };
  return { tools, summary };
}

// ───────────────────── Localizar Botão de Ação no ERP ─────────────────────

/** Classes de Botão de Ação do projeto que o cadastro sabe localizar. */
export const LOCATABLE_CLASSES: Record<string, string> = {
  McpRelayAction: 'br.com.dm.sankhya.mcp.McpRelayAction',
  ModuleActivationAction: 'br.com.dm.sankhya.mcp.ModuleActivationAction',
};

export interface LocateButtonResult {
  found: boolean;
  actionId?: string;
  moduleId?: string;
  nomeInstancia?: string;
  matches: number;
  detail: string;
}

/**
 * Procura, no ERP, o Botão de Ação (TSIBTA) cujo CONFIG referencia a classe Java
 * informada, e devolve o IDBTNACAO (e o CODMODULO do javaCall, quando houver).
 * Reusa o login/consulta do teste de conexão. `classKey` é whitelistado.
 */
export async function locateActionButton(
  baseUrl: string,
  user: string,
  pass: string,
  classKey: string,
): Promise<LocateButtonResult> {
  const fqcn = LOCATABLE_CLASSES[classKey];
  if (!fqcn) throw new Error(`classe de botão não suportada: ${classKey}`);
  const base = mgeBase(baseUrl);

  // Preflight de rede: não tentar login se o host não abre (protege a conta).
  const { host, port } = hostPortOf(baseUrl);
  const reach = await tcpReachable(host, port);
  if (!reach.ok) {
    return { found: false, matches: 0, detail: `ERP inalcançável (${reach.detail}).` };
  }

  // Login.
  const loginUrl = `${base}/mge/service.sbr?outputType=json&serviceName=MobileLoginSP.login`;
  let jsess: string | null = null;
  try {
    const { data } = await postJson(loginUrl, {
      serviceName: 'MobileLoginSP.login',
      requestBody: {
        NOMUSU: { $: user },
        INTERNO: { $: pass },
        KEEPCONNECTED: { $: 'S' },
      },
    });
    jsess = data?.responseBody?.jsessionid?.['$'] ?? null;
    if (String(data?.status) !== '1' || !jsess) {
      return {
        found: false,
        matches: 0,
        detail: `login no ERP falhou: ${statusMessage(data) || 'credenciais inválidas ou ERP inacessível'}`,
      };
    }
  } catch (e) {
    return { found: false, matches: 0, detail: `erro de conexão: ${errMsg(e)}` };
  }
  const cookie = { Cookie: `JSESSIONID=${jsess}` };

  // Consulta o botão por classe. LIKE funciona em CLOB (Oracle) e varchar(max)
  // (SQL Server). fqcn é constante do projeto (não vem do usuário) → sem injeção.
  const sqlUrl = `${base}/mge/service.sbr?serviceName=DbExplorerSP.executeQuery&outputType=json&mgeSession=${encodeURIComponent(jsess)}`;
  const sql =
    `SELECT IDBTNACAO, NOMEINSTANCIA, CONFIG FROM TSIBTA WHERE CONFIG LIKE '%${fqcn}%' ORDER BY IDBTNACAO`;
  try {
    const { data } = await postJson(
      sqlUrl,
      { serviceName: 'DbExplorerSP.executeQuery', requestBody: { sql } },
      cookie,
    );
    if (String(data?.status) !== '1') {
      return {
        found: false,
        matches: 0,
        detail: `consulta ao ERP falhou: ${statusMessage(data) || 'serviço de consulta indisponível'}`,
      };
    }
    const rows: unknown[] = data?.responseBody?.rows ?? [];
    if (!rows.length) {
      return { found: false, matches: 0, detail: 'nenhum Botão de Ação com essa classe no ERP.' };
    }
    const first = rows[0] as [unknown, unknown, unknown];
    const actionId = String(first[0]);
    const nomeInstancia = first[1] != null ? String(first[1]) : undefined;
    const config = typeof first[2] === 'string' ? first[2] : '';
    const mod = /codModulo\s*=\s*"(\d+)"/.exec(config);
    return {
      found: true,
      actionId,
      moduleId: mod ? mod[1] : undefined,
      nomeInstancia,
      matches: rows.length,
      detail:
        rows.length > 1
          ? `${rows.length} botões encontrados; usando o primeiro (IDBTNACAO ${actionId}).`
          : `encontrado: IDBTNACAO ${actionId}${nomeInstancia ? ` na instância ${nomeInstancia}` : ''}.`,
    };
  } catch (e) {
    return { found: false, matches: 0, detail: `erro de conexão: ${errMsg(e)}` };
  }
}

async function postRaw(
  url: string,
  body: string,
  headers: Record<string, string>,
): Promise<{ status: number; text: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchNoMesmoServidor(url, {
      method: 'POST',
      headers: { Accept: 'application/json', ...headers },
      body,
      signal: ctrl.signal,
    });
    const text = await res.text();
    return { status: res.status, text };
  } finally {
    clearTimeout(timer);
  }
}

async function postJson(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; data: any; text: string }> {
  const { status, text } = await postRaw(
    url,
    typeof body === 'string' ? body : JSON.stringify(body),
    { 'Content-Type': 'application/json;charset=UTF-8', ...headers },
  );
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* resposta não-JSON (ex.: HTML de erro) */
  }
  return { status, data, text };
}

function errMsg(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === 'AbortError') return `timeout após ${TIMEOUT_MS / 1000}s`;
    return e.message;
  }
  return String(e);
}

/** Extrai statusMessage do retorno Sankhya (texto puro ou {$}). */
function statusMessage(data: any): string {
  const m = data?.statusMessage?.['$'] ?? data?.statusMessage;
  if (typeof m !== 'string') return '';
  const t = m.trim();
  if (t && /^[A-Za-z0-9+/=\s]+$/.test(t) && t.length % 4 === 0) {
    try {
      const d = Buffer.from(t, 'base64').toString('utf8');
      if (!d.includes('�')) return d;
    } catch {
      /* mantém */
    }
  }
  return t;
}

/** Resultado de cada sonda de leitura: define o status das tools do grupo. */
type ProbeOutcome = { ok: boolean; detail: string };

/**
 * Monta a seção de tools a partir do catálogo e do resultado das sondas.
 * Nenhuma tool de escrita é executada — ela só não altera a base do cliente.
 */
function buildTools(probes: Record<ProbeKey, ProbeOutcome>): {
  tools: ToolReport[];
  summary: TestSummary;
} {
  const tools: ToolReport[] = [];
  for (const g of TOOL_GROUPS) {
    const probe = probes[g.probe];
    for (const name of g.read) {
      const localOk = g.probe === 'local';
      tools.push({
        name,
        group: g.label,
        access: localOk ? 'local' : 'read',
        status: localOk ? 'ok' : probe.ok ? 'ok' : 'fail',
        detail: localOk
          ? 'ferramenta local do MCP (independe do ERP)'
          : probe.ok
            ? `leitura validada — ${probe.detail}`
            : `canal de leitura indisponível — ${probe.detail}`,
      });
    }
    for (const name of g.write) {
      tools.push({
        name,
        group: g.label,
        access: 'write',
        status: 'skip',
        detail: 'escrita/execução — não exercida para não alterar a base do cliente',
      });
    }
  }
  const summary: TestSummary = {
    total: tools.length,
    ok: tools.filter((t) => t.status === 'ok').length,
    fail: tools.filter((t) => t.status === 'fail').length,
    skip: tools.filter((t) => t.status === 'skip').length,
    read: tools.filter((t) => t.access === 'read' || t.access === 'local').length,
    write: tools.filter((t) => t.access === 'write').length,
  };
  return { tools, summary };
}

/**
 * Executa as sondas de LEITURA contra a sessão MGE e devolve o resultado por
 * canal (auth/sql/dataset). Usa sempre critérios que retornam 0 linhas e
 * nenhuma instrução de escrita, portanto não deixa rastro na base do cliente.
 */
async function runMgeProbes(
  base: string,
  user: string,
  pass: string,
): Promise<{ steps: TestStep[]; probes: Record<ProbeKey, ProbeOutcome> }> {
  const steps: TestStep[] = [];
  const probes: Record<ProbeKey, ProbeOutcome> = {
    local: { ok: true, detail: 'local' },
    auth: { ok: false, detail: 'não executado' },
    sql: { ok: false, detail: 'não executado' },
    dataset: { ok: false, detail: 'não executado' },
  };

  // Sonda 1 — Autenticação (MobileLoginSP.login)
  const loginUrl = `${base}/mge/service.sbr?outputType=json&serviceName=MobileLoginSP.login`;
  let jsess: string | null = null;
  try {
    const { status, data } = await postJson(loginUrl, {
      serviceName: 'MobileLoginSP.login',
      requestBody: {
        NOMUSU: { $: user },
        INTERNO: { $: pass },
        KEEPCONNECTED: { $: 'S' },
      },
    });
    jsess = data?.responseBody?.jsessionid?.['$'] ?? null;
    const ok = String(data?.status) === '1' && !!jsess;
    const detail = ok
      ? `login OK como "${user}"`
      : `falhou (HTTP ${status}): ${statusMessage(data) || 'credenciais inválidas ou ERP inacessível'}`;
    probes.auth = { ok, detail };
    steps.push({ name: 'Autenticação (MobileLoginSP.login)', ok, detail });
  } catch (e) {
    probes.auth = { ok: false, detail: `erro de conexão: ${errMsg(e)}` };
    steps.push({
      name: 'Autenticação (MobileLoginSP.login)',
      ok: false,
      detail: probes.auth.detail,
    });
  }

  if (!jsess) {
    probes.sql.detail = 'sem sessão (login falhou)';
    probes.dataset.detail = 'sem sessão (login falhou)';
    return { steps, probes };
  }

  const cookie = { Cookie: `JSESSIONID=${jsess}` };

  // Sonda 2 — Consulta SQL somente leitura (DbExplorerSP.executeQuery).
  // TSIEMP existe em todo Sankhya; CODEMP = -1 garante 0 linhas e a query é
  // válida em Oracle e SQL Server (sem FROM DUAL / dialeto específico).
  const sqlUrl = `${base}/mge/service.sbr?serviceName=DbExplorerSP.executeQuery&outputType=json&mgeSession=${encodeURIComponent(jsess)}`;
  try {
    const { status, data } = await postJson(
      sqlUrl,
      {
        serviceName: 'DbExplorerSP.executeQuery',
        requestBody: { sql: 'SELECT COUNT(*) FROM TSIEMP WHERE CODEMP = -1' },
      },
      cookie,
    );
    const ok = String(data?.status) === '1';
    const detail = ok
      ? 'SELECT somente-leitura respondeu com sucesso'
      : `falhou (HTTP ${status}): ${statusMessage(data) || 'serviço de consulta indisponível'}`;
    probes.sql = { ok, detail };
    steps.push({
      name: 'Consulta somente-leitura (DbExplorerSP.executeQuery)',
      ok,
      detail,
    });
  } catch (e) {
    probes.sql = { ok: false, detail: `erro de conexão: ${errMsg(e)}` };
    steps.push({
      name: 'Consulta somente-leitura (DbExplorerSP.executeQuery)',
      ok: false,
      detail: probes.sql.detail,
    });
  }

  // Sonda 3 — Leitura via dataSet (CRUDServiceProvider.loadRecords, XML).
  // Mesmo serviço das tools de CRUD; CODEMP = -1 => 0 registros, nada gravado.
  const dsUrl = `${base}/mge/service.sbr?serviceName=CRUDServiceProvider.loadRecords&mgeSession=${encodeURIComponent(jsess)}`;
  const dsXml =
    '<serviceRequest serviceName="CRUDServiceProvider.loadRecords"><requestBody>' +
    '<dataSet rootEntity="Empresa"><entity><fieldset list="CODEMP"/></entity>' +
    '<criteria><expression>this.CODEMP = -1</expression></criteria></dataSet>' +
    '<clientEventList/></requestBody></serviceRequest>';
  try {
    const { status, text } = await postRaw(dsUrl, dsXml, {
      ...cookie,
      'Content-Type': 'text/xml;charset=UTF-8',
    });
    const ok = /status="1"/.test(text);
    const detail = ok
      ? 'dataSet somente-leitura respondeu com sucesso'
      : `falhou (HTTP ${status}): ${
          (text.match(/statusMessage="([^"]*)"/)?.[1] || '').slice(0, 160) ||
          'serviço de CRUD/dataSet indisponível'
        }`;
    probes.dataset = { ok, detail };
    steps.push({
      name: 'Leitura via dataSet (CRUDServiceProvider.loadRecords)',
      ok,
      detail,
    });
  } catch (e) {
    probes.dataset = { ok: false, detail: `erro de conexão: ${errMsg(e)}` };
    steps.push({
      name: 'Leitura via dataSet (CRUDServiceProvider.loadRecords)',
      ok: false,
      detail: probes.dataset.detail,
    });
  }

  return { steps, probes };
}

/** Passo extra para clientes Gateway: OAuth client_credentials. */
async function gatewayStep(secrets: Record<string, string>): Promise<TestStep> {
  const authUrl =
    (secrets as any).gwAuthUrl || 'https://api.sankhya.com.br/authenticate';
  const body = new URLSearchParams({
    client_id: secrets.gwClientId,
    client_secret: secrets.gwClientSecret,
    grant_type: 'client_credentials',
  }).toString();
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let res: Response;
    let text: string;
    try {
      res = await fetchNoMesmoServidor(authUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Token': secrets.gwToken,
          Accept: 'application/json',
        },
        body,
        signal: ctrl.signal,
      });
      text = await res.text();
    } finally {
      clearTimeout(timer);
    }
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      /* não-JSON */
    }
    const token = data?.access_token;
    const ok = !!token && typeof token === 'string';
    return {
      name: 'Autenticação Gateway (OAuth client_credentials)',
      ok,
      detail: ok
        ? `access_token obtido (expira em ${data?.expires_in ?? '?'}s)`
        : `falhou (HTTP ${res.status}): ${text.slice(0, 200) || 'client_id/secret/X-Token inválidos'}`,
    };
  } catch (e) {
    return {
      name: 'Autenticação Gateway (OAuth client_credentials)',
      ok: false,
      detail: `erro de conexão: ${errMsg(e)}`,
    };
  }
}

/** Resultado de teste que parou no preflight (nenhuma ferramenta exercida). */
function preflightFailure(rec: ClientRecord, startedAt: Date, step: TestStep): TestResult {
  const { tools, summary } = buildToolsSkipped(
    'não exercida — alvo de rede inalcançável no preflight',
  );
  const finishedAt = new Date();
  return {
    ok: false,
    apiType: rec.apiType,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt.getTime() - startedAt.getTime(),
    steps: [step],
    tools,
    summary,
  };
}

export async function testClientConnection(
  rec: ClientRecord,
  secrets: Record<string, string>,
  vpn?: VpnHint,
): Promise<TestResult> {
  const startedAt = new Date();
  const base = mgeBase(rec.baseUrl);

  // PREFLIGHT de rede: antes de qualquer login, prova alcance TCP ao host do
  // ERP. Se não abrir o socket, NÃO tentamos MobileLoginSP.login — isto evita
  // esgotar tentativas e BLOQUEAR a conta (ex.: SUP) por timeouts/retry, e dá
  // diagnóstico claro quando o alvo é LAN e o túnel VPN está fora do ar.
  // VPN do cliente não está conectada: o IP da LAN pode até responder, mas por
  // OUTRA VPN (outro cliente com a mesma faixa). Não testa nem tenta login.
  if (vpn && vpn.status === 'inactive') {
    return preflightFailure(rec, startedAt, {
      name: 'VPN do cliente',
      ok: false,
      detail: vpnInactiveMessage(vpn.label),
    });
  }
  const { host, port } = hostPortOf(rec.baseUrl);
  const reach = await tcpReachable(host, port);
  if (!reach.ok) {
    const viaVpn =
      vpn && vpn.status !== 'up'
        ? ` Requer VPN (rede "${vpn.label}", túnel ${vpn.status}).`
        : vpn
          ? ` Rede VPN "${vpn.label}" reportada up, mas o alvo não respondeu.`
          : '';
    const detail = `${host}:${port} inalcançável (${reach.detail}).${viaVpn} Login NÃO tentado (protege a conta de bloqueio).`;
    return preflightFailure(rec, startedAt, { name: 'Alcance de rede (TCP)', ok: false, detail });
  }

  // Modo gateway (só API Gateway): não há login legado; as sondas vão pelo Gateway (#145).
  if (rec.apiType === 'gateway') {
    const gw = await runGatewayProbes(secrets, rec.databaseType);
    const built = buildTools(gw.probes);
    const tools = built.tools.map((t) =>
      FORA_DO_GATEWAY[t.name] ? { ...t, status: 'skip' as const, detail: FORA_DO_GATEWAY[t.name] } : t,
    );
    const contar = (st: ToolStatus) => tools.filter((t) => t.status === st).length;
    const summary = { ...built.summary, ok: contar('ok'), fail: contar('fail'), skip: contar('skip') };
    const finishedAt = new Date();
    const steps: TestStep[] = [
      { name: 'Alcance de rede (TCP)', ok: true, detail: `${host}:${port} acessível` },
      ...gw.steps,
    ];
    return {
      ok: steps.every((s) => s.ok),
      apiType: rec.apiType,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      steps,
      tools,
      summary,
    };
  }

  // As tools mge_* usam a sessão MGE (login legado), tanto no modo legacy
  // quanto no legacy_token. O passo OAuth é adicional no legacy_token.
  const { steps, probes } = await runMgeProbes(
    base,
    secrets.erpUser,
    secrets.erpPassword,
  );
  // registra o preflight bem-sucedido como primeiro passo (contexto no histórico)
  steps.unshift({
    name: 'Alcance de rede (TCP)',
    ok: true,
    detail: `${host}:${port} acessível${vpn ? ` (via VPN "${vpn.label}", túnel ${vpn.status})` : ''}`,
  });

  if (rec.apiType === 'legacy_token') {
    steps.push(await gatewayStep(secrets));
  }

  const { tools, summary } = buildTools(probes);
  const finishedAt = new Date();

  return {
    ok: steps.every((s) => s.ok),
    apiType: rec.apiType,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt.getTime() - startedAt.getTime(),
    steps,
    tools,
    summary,
  };
}
