import { ClientRecord } from './client.types';

export interface TestStep {
  name: string;
  ok: boolean;
  detail: string;
}

export interface TestResult {
  ok: boolean;
  apiType: string;
  steps: TestStep[];
}

const TIMEOUT_MS = 20000;

/** Normaliza a base: remove barra final e um sufixo /mge, para re-anexar /mge. */
function mgeBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '').replace(/\/mge$/i, '');
}

async function postJson(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; data: any; text: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json;charset=UTF-8',
        Accept: 'application/json',
        ...headers,
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      /* resposta não-JSON (ex.: HTML de erro) */
    }
    return { status: res.status, data, text };
  } finally {
    clearTimeout(timer);
  }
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
  // mensagens vêm às vezes em base64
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

async function testLegacy(
  rec: ClientRecord,
  secrets: Record<string, string>,
): Promise<TestResult> {
  const steps: TestStep[] = [];
  const base = mgeBase(rec.baseUrl);
  const user = secrets.erpUser;
  const pass = secrets.erpPassword;

  // Passo 1: login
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
    steps.push({
      name: 'Autenticação (MobileLoginSP.login)',
      ok,
      detail: ok
        ? `login OK como "${user}"`
        : `falhou (HTTP ${status}): ${statusMessage(data) || 'credenciais inválidas ou ERP inacessível'}`,
    });
    if (!ok) return { ok: false, apiType: rec.apiType, steps };
  } catch (e) {
    steps.push({
      name: 'Autenticação (MobileLoginSP.login)',
      ok: false,
      detail: `erro de conexão: ${errMsg(e)}`,
    });
    return { ok: false, apiType: rec.apiType, steps };
  }

  // Passo 2: tool de consulta (DbExplorerSP.executeQuery, somente leitura).
  // TSIEMP existe em todo Sankhya e CODEMP = -1 garante 0 linhas; a query
  // é válida em Oracle e SQL Server (sem FROM DUAL / sem dialeto específico).
  const probeSql = 'SELECT COUNT(*) FROM TSIEMP WHERE CODEMP = -1';
  const queryUrl = `${base}/mge/service.sbr?serviceName=DbExplorerSP.executeQuery&outputType=json&mgeSession=${encodeURIComponent(jsess!)}`;
  try {
    const { status, data } = await postJson(
      queryUrl,
      {
        serviceName: 'DbExplorerSP.executeQuery',
        requestBody: { sql: probeSql },
      },
      { Cookie: `JSESSIONID=${jsess}` },
    );
    const ok = String(data?.status) === '1';
    steps.push({
      name: 'Tool de consulta (DbExplorerSP.executeQuery, somente leitura)',
      ok,
      detail: ok
        ? 'consulta somente-leitura respondeu com sucesso'
        : `falhou (HTTP ${status}): ${statusMessage(data) || 'serviço de consulta indisponível'}`,
    });
  } catch (e) {
    steps.push({
      name: 'Tool de consulta (DbExplorerSP.executeQuery · SELECT 1)',
      ok: false,
      detail: `erro de conexão: ${errMsg(e)}`,
    });
  }

  return {
    ok: steps.every((s) => s.ok),
    apiType: rec.apiType,
    steps,
  };
}

async function testGateway(
  rec: ClientRecord,
  secrets: Record<string, string>,
): Promise<TestResult> {
  const steps: TestStep[] = [];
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
    steps.push({
      name: 'Autenticação Gateway (OAuth client_credentials)',
      ok,
      detail: ok
        ? `access_token obtido (expira em ${data?.expires_in ?? '?'}s)`
        : `falhou (HTTP ${res.status}): ${text.slice(0, 200) || 'client_id/secret/X-Token inválidos'}`,
    });
  } catch (e) {
    steps.push({
      name: 'Autenticação Gateway (OAuth client_credentials)',
      ok: false,
      detail: `erro de conexão: ${errMsg(e)}`,
    });
  }

  return { ok: steps.every((s) => s.ok), apiType: rec.apiType, steps };
}

export async function testClientConnection(
  rec: ClientRecord,
  secrets: Record<string, string>,
): Promise<TestResult> {
  if (rec.apiType === 'gateway') return testGateway(rec, secrets);
  return testLegacy(rec, secrets);
}
