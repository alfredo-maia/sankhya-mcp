import type { TestStep } from './connection-test';
import type { ProbeKey } from './tool-catalog';

/**
 * Sondas do teste de conexão no modo `gateway` (só API Gateway, issue #145). Só leitura.
 * Fica fora de connection-test.ts para não tocar nas sondas dos modos legados.
 */
const HOST = 'https://api.sankhya.com.br';
const TIMEOUT_MS = 20000;
/** IPs de saída do Gateway que o firewall do ERP precisa aceitar. */
const IPS = '144.22.228.211 e 144.22.217.141';

const SEM_SESSAO = 'não disponível pelo API Gateway: precisa da sessão do login legado';
const SO_ORACLE = 'pelo API Gateway, só disponível para banco Oracle';
/** Leituras que o MCP recusa neste modo (docs/api-gateway-modos.md). */
const FORA: Readonly<Record<string, string>> = {
  mge_mobile_login: 'não se aplica ao API Gateway: não há login com usuário e senha',
  mge_tela_exportar_entidade: SEM_SESSAO,
  mge_servidor_log: SEM_SESSAO,
};
/** O JAR é lido por SQL, e o MCP só tem essa leitura para Oracle (#159). */
const JAR = ['mge_modulo_baixar_jar', 'mge_modulo_descompilar_jar', 'mge_modulo_ler_classe', 'mge_modulo_buscar_codigo'];
export const foraDoGateway = (databaseType?: string | null): Record<string, string> =>
  databaseType === 'sqlserver' ? { ...FORA, ...Object.fromEntries(JAR.map((n) => [n, SO_ORACLE])) } : { ...FORA };

const FIREWALL = `o Gateway não conseguiu chegar ao ERP. Confira se o Sankhya está no ar e se o firewall dele libera os IPs do Gateway (${IPS})`;
const TOKEN = 'X-Token inválido, revogado ou de outro ambiente. Gere outro na tela Configurações Gateway do Sankhya';
const CODIGOS: Record<string, string> = {
  GTW3407: FIREWALL,
  GTW3503: `${FIREWALL}. O tempo de resposta esgotou`,
  GTW2508: 'falha interna de autenticação do Gateway. Tente de novo em alguns minutos',
  GTW3003: 'falha interna do Gateway. Tente de novo em alguns minutos',
  GTW3403: 'o Gateway recusou o token de acesso. Teste de novo; se continuar, revise as credenciais',
  GTW2510: 'o Gateway não recebeu o token de acesso',
  GTW2511: 'o Gateway não aceitou o formato do token de acesso',
  '4303': TOKEN,
  '4405': 'o X-Token não pertence a este aplicativo. Confira se client_id e X-Token são do mesmo ambiente (produção ou testes)',
};

function parse(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Resposta de erro do Gateway → frase para a tela. O código original vai junto, para o suporte. */
export function explicarErroGateway(status: number, text: string, etapa: 'login' | 'chamada'): string {
  const data = parse(text);
  const erro = data?.error && typeof data.error === 'object' ? data.error : data;
  const codigo = String(erro?.codigo ?? /<codigo>([^<]+)<\/codigo>/.exec(text)?.[1] ?? '').trim();
  const descricao = String(erro?.descricao ?? data?.error_description ?? /<descricao>([^<]+)<\/descricao>/.exec(text)?.[1] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
  const origem = ` (${[codigo, `HTTP ${status}`].filter(Boolean).join(', ')})`;
  if (CODIGOS[codigo]) return CODIGOS[codigo] + origem;
  if (/x-?token/i.test(descricao)) return `${TOKEN}${origem}`;
  if (etapa === 'login' && (status === 400 || status === 401 || status === 403)) {
    return `credencial recusada: confira client_id, client_secret e X-Token${origem}`;
  }
  if (status === 504) return `${FIREWALL}. O tempo de resposta esgotou${origem}`;
  if (status === 429) return `limite de chamadas do Gateway atingido. Aguarde um minuto${origem}`;
  if (status >= 500) return `o Gateway está indisponível no momento. Tente de novo em alguns minutos${origem}`;
  return `o Gateway recusou a chamada${descricao ? `: ${descricao}` : ''}${origem}`;
}

async function post(url: string, headers: Record<string, string>, body: string): Promise<{ status: number; text: string }> {
  const res = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
  return { status: res.status, text: await res.text() };
}

const semResposta = (e: unknown) =>
  e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')
    ? `sem resposta em ${TIMEOUT_MS / 1000} s. ${FIREWALL[0].toUpperCase()}${FIREWALL.slice(1)}`
    : `sem conexão com ${HOST.replace('https://', '')}`;

type Sonda = { ok: boolean; detail: string };

export async function runGatewayProbes(
  secrets: Record<string, string>,
  databaseType?: string | null,
): Promise<{ steps: TestStep[]; probes: Record<ProbeKey, Sonda> }> {
  const steps: TestStep[] = [];
  const probes: Record<ProbeKey, Sonda> = {
    local: { ok: true, detail: 'local' },
    auth: { ok: false, detail: 'não executado' },
    sql: { ok: false, detail: 'não executado' },
    dataset: { ok: false, detail: 'não executado' },
  };

  // 1. OAuth
  let token = '';
  let auth: Sonda;
  try {
    const { status, text } = await post(
      `${HOST}/authenticate`,
      { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Token': secrets.gwToken ?? '', Accept: 'application/json' },
      new URLSearchParams({
        client_id: secrets.gwClientId ?? '',
        client_secret: secrets.gwClientSecret ?? '',
        grant_type: 'client_credentials',
      }).toString(),
    );
    const data = parse(text);
    if (status === 200 && typeof data?.access_token === 'string') token = data.access_token;
    auth = token
      ? { ok: true, detail: `acesso autorizado (o token dura ${data.expires_in ?? '?'} s e é renovado sozinho)` }
      : { ok: false, detail: explicarErroGateway(status, text, 'login') };
  } catch (e) {
    auth = { ok: false, detail: semResposta(e) };
  }
  steps.push({ name: 'Autenticação no API Gateway', ...auth });
  probes.auth = auth;
  if (!token) {
    probes.sql.detail = probes.dataset.detail = 'sem autenticação no API Gateway';
    return { steps, probes };
  }

  const url = (servico: string, json: boolean) =>
    `${HOST}/gateway/v1/mge/service.sbr?serviceName=${servico}${json ? '&outputType=json' : ''}`;
  let alcancou = true; // o ERP respondeu? Se não, as outras sondas só repetiriam a espera
  async function consultar(sql: string): Promise<{ rows?: unknown[][]; erro?: string }> {
    try {
      const { status, text } = await post(
        url('DbExplorerSP.executeQuery', true),
        { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json;charset=UTF-8', Accept: 'application/json' },
        JSON.stringify({ serviceName: 'DbExplorerSP.executeQuery', requestBody: { sql } }),
      );
      const data = parse(text);
      if (status === 200 && String(data?.status) === '1') return { rows: data?.responseBody?.rows ?? [] };
      if (status === 200 && data?.status !== undefined) {
        const m = data?.statusMessage?.['$'] ?? data?.statusMessage;
        return { erro: `o ERP recusou a consulta${typeof m === 'string' && m.trim() ? `: ${m.trim().slice(0, 160)}` : ''}` };
      }
      alcancou = false;
      return { erro: explicarErroGateway(status, text, 'chamada') };
    } catch (e) {
      alcancou = false;
      return { erro: semResposta(e) };
    }
  }

  // 2. SQL só de leitura: CODEMP = -1 garante 0 linhas, em Oracle e SQL Server
  const sql = await consultar('SELECT COUNT(*) FROM TSIEMP WHERE CODEMP = -1');
  probes.sql = sql.erro ? { ok: false, detail: sql.erro } : { ok: true, detail: 'consulta SQL pelo API Gateway respondeu' };
  steps.push({ name: 'Consulta SQL (DbExplorerSP.executeQuery)', ...probes.sql });
  if (!alcancou) {
    probes.dataset.detail = probes.sql.detail;
    return { steps, probes };
  }

  // 3. Quem age no ERP: as permissões das consultas são as dele (#142)
  const quem = databaseType === 'sqlserver' ? 'sankhya.STP_GET_CODUSULOGADO()' : '(SELECT STP_GET_CODUSULOGADO FROM DUAL)';
  const id = await consultar(`SELECT CODUSU, NOMEUSU FROM TSIUSU WHERE CODUSU = ${quem}`);
  const linha = id.rows?.[0];
  const achou = !!linha && linha[0] !== null && linha[0] !== '';
  steps.push({
    name: 'Usuário de integração',
    ok: achou,
    detail: achou
      ? `${String(linha![1] ?? '').trim()} (CODUSU ${linha![0]}). As consultas seguem as permissões dele no Sankhya`
      : `não identificado: ${id.erro ?? 'o ERP não informou quem está logado'}. Sem isso, o MCP recusa as leituras`,
  });

  // 4. CRUD: o Gateway exige offsetPage
  try {
    const { status, text } = await post(
      url('CRUDServiceProvider.loadRecords', false),
      { Authorization: `Bearer ${token}`, 'Content-Type': 'text/xml;charset=UTF-8' },
      '<serviceRequest serviceName="CRUDServiceProvider.loadRecords"><requestBody>' +
        '<dataSet rootEntity="Empresa" offsetPage="0"><entity><fieldset list="CODEMP"/></entity>' +
        '<criteria><expression>this.CODEMP = -1</expression></criteria></dataSet>' +
        '<clientEventList/></requestBody></serviceRequest>',
    );
    const st = /<serviceResponse\b[^>]*\bstatus="(\d+)"/.exec(text)?.[1];
    probes.dataset =
      status === 200 && st === '1'
        ? { ok: true, detail: 'leitura de cadastro pelo API Gateway respondeu' }
        : { ok: false, detail: st ? 'o ERP recusou a leitura de cadastro' : explicarErroGateway(status, text, 'chamada') };
  } catch (e) {
    probes.dataset = { ok: false, detail: semResposta(e) };
  }
  steps.push({ name: 'Leitura de cadastro (CRUDServiceProvider.loadRecords)', ...probes.dataset });
  return { steps, probes };
}
