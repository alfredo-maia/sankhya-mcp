/**
 * Prova que a pessoa é dona de um usuário do Sankhya, sem guardar a senha.
 *
 * 1. Login no ERP (MobileLoginSP.login) com o login e a senha que ela digitou: prova a identidade.
 *    A sessão é encerrada logo em seguida (logout).
 * 2. Com a conta de serviço da empresa, lê em TSIUSU o CODUSU desse login (NOMEUSU é único) e
 *    confere se o acesso não venceu (DTLIMACESSO).
 * 3. Se o login devolver o código do usuário (idusu, em base64), ele tem que bater com o lido.
 *
 * A senha só existe na memória desta chamada: não vai para log, auditoria, erro nem disco.
 */

export type VerifyFailure = 'login-invalido' | 'credenciais' | 'inativo' | 'nao-encontrado' | 'inalcancavel' | 'erro';

export type VerifyResult =
  | { ok: true; codUsu: number; nomeUsu: string }
  | { ok: false; reason: VerifyFailure; detail: string };

export interface VerifyInput {
  baseUrl: string;
  login: string;
  password: string;
  serviceUser: string;
  servicePassword: string;
  now?: Date;
}

/** Transporte HTTP (trocável nos testes). Devolve o JSON já lido, ou null se não for JSON. */
export type ErpPost = (url: string, body: unknown, headers?: Record<string, string>) => Promise<{ status: number; data: any }>;

const TIMEOUT_MS = 20000;

/** Login do Sankhya: letras, números e . _ @ -. Também protege a consulta (vai no SQL). */
export const LOGIN_RE = /^[A-Za-z0-9._@-]{1,40}$/;

export const defaultPost: ErpPost = async (url, body, headers = {}) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json;charset=UTF-8', ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
      redirect: 'manual', // como o MCP: o ERP não leva a senha para outro endereço
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      /* HTML de erro etc. */
    }
    return { status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
};

const base = (u: string) => u.replace(/\/+$/, '').replace(/\/mge$/i, '');

/** statusMessage do Sankhya (texto ou {$}, às vezes em base64). */
export function sankhyaMessage(data: any): string {
  const m = data?.statusMessage?.['$'] ?? data?.statusMessage;
  if (typeof m !== 'string') return '';
  const t = m.trim();
  if (t && /^[A-Za-z0-9+/=\s]+$/.test(t) && t.length % 4 === 0) {
    try {
      const d = Buffer.from(t, 'base64').toString('utf8');
      if (!d.includes('�')) return d.trim().slice(0, 200);
    } catch {
      /* mantém */
    }
  }
  return t.slice(0, 200);
}

/** Data do Sankhya ("2026-12-31 00:00:00.0", ISO ou "31/12/2026 ...") → Date; null se vazia/ilegível. */
export function parseSankhyaDate(v: unknown): Date | null {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0));
  m = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0));
  return null;
}

async function login(post: ErpPost, b: string, user: string, pass: string) {
  const { data } = await post(`${b}/mge/service.sbr?outputType=json&serviceName=MobileLoginSP.login`, {
    serviceName: 'MobileLoginSP.login',
    requestBody: { NOMUSU: { $: user }, INTERNO: { $: pass } },
  });
  const jsess: string | null = data?.responseBody?.jsessionid?.['$'] ?? null;
  const idusuB64: string | null = data?.responseBody?.idusu?.['$'] ?? null;
  let idusu: number | null = null;
  if (idusuB64) {
    const n = Number(Buffer.from(idusuB64, 'base64').toString('utf8').trim());
    idusu = Number.isInteger(n) ? n : null;
  }
  return { ok: String(data?.status) === '1' && !!jsess, jsess, idusu, message: sankhyaMessage(data) };
}

async function logout(post: ErpPost, b: string, jsess: string): Promise<void> {
  await post(
    `${b}/mge/service.sbr?serviceName=MobileLoginSP.logout&outputType=json&mgeSession=${encodeURIComponent(jsess)}`,
    { serviceName: 'MobileLoginSP.logout', requestBody: {} },
    { Cookie: `JSESSIONID=${jsess}` },
  ).catch(() => undefined);
}

const errText = (e: unknown) =>
  e instanceof Error ? (e.name === 'AbortError' ? `sem resposta em ${TIMEOUT_MS / 1000}s` : e.message) : String(e);

export async function verifyErpUser(input: VerifyInput, post: ErpPost = defaultPost): Promise<VerifyResult> {
  const loginName = String(input.login ?? '').trim();
  if (!LOGIN_RE.test(loginName)) {
    return { ok: false, reason: 'login-invalido', detail: 'Login inválido: use o mesmo usuário com que você entra no Sankhya.' };
  }
  if (!input.password) return { ok: false, reason: 'credenciais', detail: 'Informe a senha do Sankhya.' };
  const b = base(input.baseUrl);

  // 1) login da própria pessoa
  let idusu: number | null;
  try {
    const u = await login(post, b, loginName, input.password);
    if (u.jsess) await logout(post, b, u.jsess);
    if (!u.ok) {
      return {
        ok: false,
        reason: 'credenciais',
        detail: `O Sankhya não aceitou o login${u.message ? `: ${u.message}` : '.'}`,
      };
    }
    idusu = u.idusu;
  } catch (e) {
    return { ok: false, reason: 'inalcancavel', detail: `Não foi possível falar com o Sankhya (${errText(e)}).` };
  }

  // 2) conta de serviço lê o CODUSU desse login
  let svc: string | null = null;
  try {
    const s = await login(post, b, input.serviceUser, input.servicePassword);
    svc = s.jsess;
    if (!s.ok || !svc) return { ok: false, reason: 'erro', detail: 'A conta de serviço da empresa não entrou no Sankhya. Avise o administrador do portal.' };
    const sql = `SELECT CODUSU, NOMEUSU, DTLIMACESSO FROM TSIUSU WHERE UPPER(NOMEUSU) = '${loginName.toUpperCase()}'`;
    const { data } = await post(
      `${b}/mge/service.sbr?serviceName=DbExplorerSP.executeQuery&outputType=json&mgeSession=${encodeURIComponent(svc)}`,
      { serviceName: 'DbExplorerSP.executeQuery', requestBody: { sql } },
      { Cookie: `JSESSIONID=${svc}` },
    );
    if (String(data?.status) !== '1') return { ok: false, reason: 'erro', detail: 'A consulta ao cadastro de usuários do Sankhya falhou.' };
    const rows: unknown[][] = data?.responseBody?.rows ?? [];
    if (rows.length !== 1) {
      return { ok: false, reason: 'nao-encontrado', detail: 'Usuário não encontrado no cadastro do Sankhya.' };
    }
    const [cod, nome, lim] = rows[0];
    const codUsu = Number(cod);
    if (!Number.isInteger(codUsu) || codUsu < 0) return { ok: false, reason: 'erro', detail: 'Código de usuário inválido no Sankhya.' };
    if (idusu !== null && idusu !== codUsu) {
      return { ok: false, reason: 'erro', detail: 'O código do usuário do login não confere com o cadastro do Sankhya.' };
    }
    const limite = parseSankhyaDate(lim);
    if (limite && limite.getTime() < (input.now ?? new Date()).getTime()) {
      return { ok: false, reason: 'inativo', detail: 'O acesso deste usuário no Sankhya está vencido.' };
    }
    return { ok: true, codUsu, nomeUsu: String(nome ?? loginName).trim() };
  } catch (e) {
    return { ok: false, reason: 'inalcancavel', detail: `Não foi possível falar com o Sankhya (${errText(e)}).` };
  } finally {
    if (svc) await logout(post, b, svc);
  }
}
