import { ClientRecord } from './client.types';
import { ProbeKey, ToolAccess, TOOL_GROUPS } from './tool-catalog';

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

async function postRaw(
  url: string,
  body: string,
  headers: Record<string, string>,
): Promise<{ status: number; text: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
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
      res = await fetch(authUrl, {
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

export async function testClientConnection(
  rec: ClientRecord,
  secrets: Record<string, string>,
): Promise<TestResult> {
  const startedAt = new Date();
  const base = mgeBase(rec.baseUrl);

  // As tools mge_* usam a sessão MGE (login legado), tanto em clientes legados
  // quanto gateway — por isso as sondas de leitura rodam sempre que houver
  // usuário/senha. O passo OAuth é adicional para clientes gateway.
  const { steps, probes } = await runMgeProbes(
    base,
    secrets.erpUser,
    secrets.erpPassword,
  );

  if (rec.apiType === 'gateway') {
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
