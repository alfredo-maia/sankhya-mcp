import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { GrantsService } from '../grants/grants.service';
import { ClientsService } from '../clients/clients.service';
import { AuditService } from '../audit/audit.service';
import { DEFAULT_SESSION_HOURS, sessionHoursOf } from '../clients/client.types';
import { hashSecret, safeHashEqual } from '../tokens/token.util';
import {
  OauthClientRecord,
  OauthCodeRecord,
  OauthIdentity,
  OauthRequestRecord,
  OauthTokenRecord,
  TokenResponse,
} from './oauth.types';
import {
  ACCESS_PREFIX,
  REFRESH_PREFIX,
  makeAccess,
  makeRefresh,
  parsePrefixed,
  randomId,
  randomOpaque,
  verifyPkceS256,
} from './oauth.util';

const CLIENTS = 'oauth_clients';
const REQUESTS = 'oauth_requests';
const CODES = 'oauth_codes';
const TOKENS = 'oauth_tokens';

const REQUEST_TTL_MS = 10 * 60_000; // 10 min para concluir o consentimento
const CODE_TTL_MS = 5 * 60_000; // 5 min para trocar o code
const ACCESS_TTL_S = 60 * 60; // 1 h
const REFRESH_TTL_MS = 30 * 86_400_000; // 30 dias (nunca passa do fim da sessão)
/**
 * Refresh repetido logo após a rotação (dois pedidos simultâneos do mesmo conector) só é
 * recusado; depois desta janela, reuso de refresh já rotacionado é tratado como roubo e
 * derruba a sessão inteira.
 */
const REUSE_GRACE_MS = 10_000;

interface SessionInfo {
  id: string;
  startedAt: string;
  expiresAt: string;
}

const invalidGrant = (error_description: string) =>
  new BadRequestException({ error: 'invalid_grant', error_description });

@Injectable()
export class OauthService {
  constructor(
    private readonly store: StoreService,
    private readonly grants: GrantsService,
    @Optional() private readonly clients?: ClientsService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  /** Horas de sessão: as da empresa do token; token amplo usa o padrão (a empresa confere no resolve). */
  private async sessionHoursFor(targetClientId: string | null): Promise<number> {
    if (!targetClientId || !this.clients) return DEFAULT_SESSION_HOURS;
    const client = await this.clients.findRecord(targetClientId).catch(() => null);
    return sessionHoursOf(client?.features ?? null);
  }

  private async newSession(targetClientId: string | null, now = Date.now()): Promise<SessionInfo> {
    const hours = await this.sessionHoursFor(targetClientId);
    return {
      id: randomId(),
      startedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + hours * 3_600_000).toISOString(),
    };
  }

  private async record(rec: Pick<OauthTokenRecord, 'userId' | 'id' | 'targetClientId'>, action: string, result: 'ok' | 'denied', detail: string) {
    await this.audit
      ?.log({ actorUserId: rec.userId, tokenId: rec.id, clientId: rec.targetClientId, action, result, detail })
      .catch(() => undefined);
  }

  // ───────────────── Discovery ─────────────────
  metadata(issuer: string): Record<string, unknown> {
    const base = issuer.replace(/\/+$/, '');
    return {
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      revocation_endpoint: `${base}/oauth/revoke`,
      scopes_supported: ['mcp'],
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    };
  }

  // ───────────────── Dynamic Client Registration (RFC 7591) ─────────────────
  async register(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const redirectUris = Array.isArray(body.redirect_uris)
      ? (body.redirect_uris as unknown[]).map(String)
      : [];
    if (redirectUris.length === 0) {
      throw new BadRequestException({
        error: 'invalid_redirect_uri',
        error_description: 'redirect_uris é obrigatório.',
      });
    }
    for (const u of redirectUris) {
      if (!/^https:\/\//i.test(u) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(u)) {
        throw new BadRequestException({
          error: 'invalid_redirect_uri',
          error_description: `redirect_uri inválida: ${u}`,
        });
      }
    }
    const rec: OauthClientRecord = {
      id: randomOpaque(18),
      clientName: String(body.client_name || 'MCP connector').slice(0, 120),
      redirectUris,
      createdAt: new Date().toISOString(),
    };
    await this.store.mutate<OauthClientRecord, true>(CLIENTS, (rows) => ({
      rows: [...rows, rec],
      result: true,
    }));
    return {
      client_id: rec.id,
      client_name: rec.clientName,
      redirect_uris: rec.redirectUris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    };
  }

  private async findClient(id: string): Promise<OauthClientRecord | undefined> {
    const rows = await this.store.readAll<OauthClientRecord>(CLIENTS);
    return rows.find((c) => c.id === id);
  }

  // ───────────────── /authorize ─────────────────
  /** Valida o pedido e cria uma requisição pendente; devolve o request_id. */
  async createAuthRequest(q: Record<string, unknown>): Promise<string> {
    const clientId = String(q.client_id || '');
    const redirectUri = String(q.redirect_uri || '');
    const responseType = String(q.response_type || '');
    const challenge = String(q.code_challenge || '');
    const method = String(q.code_challenge_method || '');

    const client = await this.findClient(clientId);
    if (!client) {
      throw new BadRequestException({
        error: 'invalid_client',
        error_description: 'client_id desconhecido. Registre o conector primeiro.',
      });
    }
    if (!client.redirectUris.includes(redirectUri)) {
      throw new BadRequestException({
        error: 'invalid_redirect_uri',
        error_description: 'redirect_uri não registrada para este client_id.',
      });
    }
    // A partir daqui erros podem ser redirecionados ao cliente, mas response_type
    // e PKCE ausentes são erros de configuração do conector — barramos aqui.
    if (responseType !== 'code') {
      throw new BadRequestException({
        error: 'unsupported_response_type',
        error_description: 'response_type deve ser "code".',
      });
    }
    if (!challenge || method !== 'S256') {
      throw new BadRequestException({
        error: 'invalid_request',
        error_description: 'PKCE com code_challenge_method=S256 é obrigatório.',
      });
    }

    const now = Date.now();
    const req: OauthRequestRecord = {
      id: randomOpaque(18),
      oauthClientId: clientId,
      redirectUri,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: String(q.scope || 'mcp'),
      state: q.state != null ? String(q.state) : null,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + REQUEST_TTL_MS).toISOString(),
      status: 'pending',
    };
    await this.store.mutate<OauthRequestRecord, true>(REQUESTS, (rows) => ({
      rows: [...rows.filter((r) => Date.parse(r.expiresAt) > now), req],
      result: true,
    }));
    return req.id;
  }

  /** Dados do pedido para a tela de consentimento (sem segredos). */
  async getPending(
    requestId: string,
  ): Promise<{ oauthClientId: string; clientName: string; scope: string }> {
    const req = await this.loadPendingRequest(requestId);
    const client = await this.findClient(req.oauthClientId);
    return {
      oauthClientId: req.oauthClientId,
      clientName: client?.clientName || 'Conector MCP',
      scope: req.scope,
    };
  }

  private async loadPendingRequest(requestId: string): Promise<OauthRequestRecord> {
    const rows = await this.store.readAll<OauthRequestRecord>(REQUESTS);
    const req = rows.find((r) => r.id === requestId);
    if (!req || req.status !== 'pending' || Date.parse(req.expiresAt) <= Date.now()) {
      throw new BadRequestException({
        error: 'invalid_request',
        error_description: 'pedido de autorização inválido ou expirado.',
      });
    }
    return req;
  }

  /**
   * Decisão do usuário no consentimento. Approve=false → redirect com erro.
   * Approve=true → valida o acesso ao cliente Sankhya e emite o code.
   * Retorna a URL de redirect de volta ao conector.
   */
  async decide(
    requestId: string,
    user: { sub: string; role: string },
    // null = escopo amplo ("todos os meus clientes", escolher na sessão)
    targetClientId: string | null,
    approve: boolean,
    // 'read' = conector só de leitura, mesmo com concessão de escrita
    maxAccess: 'read' | null = null,
  ): Promise<{ redirectTo: string }> {
    const req = await this.loadPendingRequest(requestId);

    const consume = () =>
      this.store.mutate<OauthRequestRecord, true>(REQUESTS, (rows) => {
        const idx = rows.findIndex((r) => r.id === requestId);
        if (idx >= 0) {
          const next = [...rows];
          next[idx] = { ...rows[idx], status: 'used' };
          return { rows: next, result: true };
        }
        return { rows, result: true };
      });

    const redirect = (params: Record<string, string>) => {
      const url = new URL(req.redirectUri);
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
      if (req.state) url.searchParams.set('state', req.state);
      return url.toString();
    };

    if (!approve) {
      await consume();
      return { redirectTo: redirect({ error: 'access_denied' }) };
    }

    // Alvo vazio que não é o escopo amplo explícito (null) é erro de escolha.
    if (targetClientId !== null && !targetClientId.trim()) {
      throw new BadRequestException({
        error: 'invalid_request',
        error_description:
          'escolha um cliente ou marque "todos os meus clientes".',
      });
    }

    // Escopo amplo (null): o conector poderá acessar TODOS os clientes que o
    // usuário tem concessão; o cliente-alvo é escolhido em runtime na sessão.
    // Exige ao menos uma concessão (admin enxerga todos por design).
    if (targetClientId === null) {
      if (user.role !== 'admin') {
        const grants = await this.grants.listByUser(user.sub);
        if (grants.length === 0) {
          throw new ForbiddenException('sem concessão para nenhum cliente');
        }
      }
    } else {
      // Escopo de 1 cliente: o usuário precisa ter acesso a ele.
      if (user.role !== 'admin') {
        const access = await this.grants.accessOf(user.sub, targetClientId);
        if (!access) {
          throw new ForbiddenException('sem concessão para o cliente escolhido');
        }
      }
    }

    const now = Date.now();
    const code: OauthCodeRecord = {
      code: randomOpaque(24),
      oauthClientId: req.oauthClientId,
      userId: user.sub,
      targetClientId,
      maxAccess,
      redirectUri: req.redirectUri,
      codeChallenge: req.codeChallenge,
      scope: req.scope,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + CODE_TTL_MS).toISOString(),
      used: false,
    };
    await this.store.mutate<OauthCodeRecord, true>(CODES, (rows) => ({
      rows: [...rows.filter((r) => Date.parse(r.expiresAt) > now), code],
      result: true,
    }));
    await consume();
    return { redirectTo: redirect({ code: code.code }) };
  }

  // ───────────────── /token ─────────────────
  async token(body: Record<string, unknown>): Promise<TokenResponse> {
    const grantType = String(body.grant_type || '');
    if (grantType === 'authorization_code') return this.exchangeCode(body);
    if (grantType === 'refresh_token') return this.refresh(body);
    throw new BadRequestException({
      error: 'unsupported_grant_type',
      error_description: 'grant_type deve ser authorization_code ou refresh_token.',
    });
  }

  private async exchangeCode(body: Record<string, unknown>): Promise<TokenResponse> {
    const codeVal = String(body.code || '');
    const verifier = String(body.code_verifier || '');
    const redirectUri = String(body.redirect_uri || '');
    const clientId = String(body.client_id || '');

    let picked: OauthCodeRecord | undefined;
    await this.store.mutate<OauthCodeRecord, true>(CODES, (rows) => {
      const now = Date.now();
      const idx = rows.findIndex((r) => r.code === codeVal);
      const r = idx >= 0 ? rows[idx] : undefined;
      if (r && !r.used && Date.parse(r.expiresAt) > now) {
        picked = r;
        const next = [...rows];
        next[idx] = { ...r, used: true }; // single-use: marca já
        return { rows: next.filter((x) => Date.parse(x.expiresAt) > now || x.code === codeVal), result: true };
      }
      return { rows: rows.filter((x) => Date.parse(x.expiresAt) > now), result: true };
    });

    if (!picked) {
      throw new BadRequestException({
        error: 'invalid_grant',
        error_description: 'code inválido, expirado ou já utilizado.',
      });
    }
    if (clientId && clientId !== picked.oauthClientId) {
      throw new BadRequestException({ error: 'invalid_client' });
    }
    if (redirectUri && redirectUri !== picked.redirectUri) {
      throw new BadRequestException({
        error: 'invalid_grant',
        error_description: 'redirect_uri não confere.',
      });
    }
    if (!verifyPkceS256(verifier, picked.codeChallenge)) {
      throw new BadRequestException({
        error: 'invalid_grant',
        error_description: 'PKCE inválido (code_verifier não confere).',
      });
    }

    const session = await this.newSession(picked.targetClientId);
    const { rec, response } = this.buildToken(
      picked.oauthClientId,
      picked.userId,
      picked.targetClientId,
      picked.scope,
      picked.maxAccess ?? null,
      session,
    );
    await this.store.mutate<OauthTokenRecord, true>(TOKENS, (rows) => ({
      rows: [...rows, rec],
      result: true,
    }));
    await this.record(rec, 'oauth.login', 'ok', `sessao=${session.id} ate=${session.expiresAt}`);
    return response;
  }

  /**
   * Refresh com rotação. A sessão de login não se estende: depois do prazo, o conector
   * precisa entrar de novo. Refresh já rotacionado usado de novo (fora da janela de
   * concorrência) = token vazado: revoga a sessão inteira e audita.
   */
  private async refresh(body: Record<string, unknown>): Promise<TokenResponse> {
    const refreshToken = String(body.refresh_token || '');
    const parsed = parsePrefixed(REFRESH_PREFIX, refreshToken);
    if (!parsed) throw invalidGrant('refresh_token inválido.');

    const rows = await this.store.readAll<OauthTokenRecord>(TOKENS);
    const rec = rows.find((r) => r.id === parsed.id);
    if (!rec || !safeHashEqual(rec.refreshHash, hashSecret(parsed.secret))) {
      throw invalidGrant('refresh_token inválido ou expirado.');
    }
    const now = Date.now();

    if (rec.rotatedTo) {
      const since = now - Date.parse(rec.rotatedAt || rec.createdAt);
      if (since > REUSE_GRACE_MS) {
        const n = await this.revokeSession(rec);
        await this.record(rec, 'oauth.refresh_reuse', 'denied', `sessao=${rec.sessionId ?? rec.id} revogados=${n}`);
        throw invalidGrant('refresh_token já utilizado: por segurança a sessão foi encerrada. Entre de novo.');
      }
      throw invalidGrant('refresh_token já utilizado.');
    }
    if (!rec.active) throw invalidGrant('refresh_token inválido ou expirado.');
    if (rec.sessionExpiresAt && Date.parse(rec.sessionExpiresAt) <= now) {
      await this.deactivate(rec.id);
      await this.record(rec, 'oauth.session_expired', 'denied', `sessao=${rec.sessionId}`);
      throw invalidGrant('A sessão expirou. Entre de novo para continuar.');
    }
    if (Date.parse(rec.refreshExpiresAt) <= now) throw invalidGrant('refresh_token inválido ou expirado.');

    // Sessão: a do registro (intacta) ou, para registro anterior à F4, uma nova a partir de agora.
    let session: SessionInfo;
    if (rec.sessionExpiresAt) {
      session = {
        id: rec.sessionId || rec.id,
        startedAt: rec.sessionStartedAt || rec.createdAt,
        expiresAt: rec.sessionExpiresAt,
      };
    } else {
      session = await this.newSession(rec.targetClientId, now);
    }

    const { rec: next, response } = this.buildToken(
      rec.oauthClientId,
      rec.userId,
      rec.targetClientId,
      'mcp',
      rec.maxAccess ?? null,
      session,
      now,
    );
    // Rotação atômica: só um refresh concorrente vence; o outro cai no "já utilizado".
    const won = await this.store.mutate<OauthTokenRecord, boolean>(TOKENS, (all) => {
      const idx = all.findIndex((r) => r.id === rec.id);
      if (idx < 0 || !all[idx].active || all[idx].rotatedTo) return { rows: all, result: false };
      const copy = [...all];
      copy[idx] = { ...all[idx], active: false, rotatedTo: next.id, rotatedAt: new Date(now).toISOString() };
      return { rows: [...copy, next], result: true };
    });
    if (!won) throw invalidGrant('refresh_token já utilizado.');
    return response;
  }

  /** Monta um par access/refresh preso à sessão (nada passa do fim da sessão). */
  private buildToken(
    oauthClientId: string,
    userId: string,
    targetClientId: string | null,
    scope: string,
    maxAccess: 'read' | null,
    session: SessionInfo,
    now = Date.now(),
  ): { rec: OauthTokenRecord; response: TokenResponse } {
    const id = randomId();
    const accessSecret = randomOpaque(32);
    const refreshSecret = randomOpaque(32);
    const sessionEnd = Date.parse(session.expiresAt);
    const accessTtlS = Math.max(1, Math.min(ACCESS_TTL_S, Math.floor((sessionEnd - now) / 1000)));
    const rec: OauthTokenRecord = {
      id,
      oauthClientId,
      userId,
      targetClientId,
      maxAccess,
      accessHash: hashSecret(accessSecret),
      refreshHash: hashSecret(refreshSecret),
      accessExpiresAt: new Date(now + accessTtlS * 1000).toISOString(),
      refreshExpiresAt: new Date(Math.min(now + REFRESH_TTL_MS, sessionEnd)).toISOString(),
      active: true,
      createdAt: new Date(now).toISOString(),
      lastUsedAt: null,
      sessionId: session.id,
      sessionStartedAt: session.startedAt,
      sessionExpiresAt: session.expiresAt,
      rotatedTo: null,
      rotatedAt: null,
    };
    return {
      rec,
      response: {
        access_token: makeAccess(id, accessSecret),
        token_type: 'Bearer',
        expires_in: accessTtlS,
        refresh_token: makeRefresh(id, refreshSecret),
        scope: scope || 'mcp',
      },
    };
  }

  /** Desativa todos os registros da sessão (família de refresh). Devolve quantos estavam ativos. */
  private async revokeSession(rec: OauthTokenRecord): Promise<number> {
    const sid = rec.sessionId;
    return this.store.mutate<OauthTokenRecord, number>(TOKENS, (all) => {
      let n = 0;
      const next = all.map((r) => {
        const same = sid ? r.sessionId === sid : r.id === rec.id;
        if (!same || !r.active) return r;
        n++;
        return { ...r, active: false };
      });
      return { rows: n ? next : all, result: n };
    });
  }

  private async deactivate(tokenId: string): Promise<void> {
    await this.store.mutate<OauthTokenRecord, true>(TOKENS, (rows) => {
      const idx = rows.findIndex((r) => r.id === tokenId);
      if (idx >= 0) {
        const next = [...rows];
        next[idx] = { ...rows[idx], active: false };
        return { rows: next, result: true };
      }
      return { rows, result: true };
    });
  }

  // ───────────────── Validação (Resource Server) ─────────────────
  /** Verifica um access token OAuth e devolve a identidade, ou null. */
  async verifyAccessToken(plaintext: string, touch = true): Promise<OauthIdentity | null> {
    const parsed = parsePrefixed(ACCESS_PREFIX, plaintext);
    if (!parsed) return null;
    const rows = await this.store.readAll<OauthTokenRecord>(TOKENS);
    const rec = rows.find((r) => r.id === parsed.id);
    if (!rec || !rec.active) return null;
    if (!safeHashEqual(rec.accessHash, hashSecret(parsed.secret))) return null;
    if (Date.parse(rec.accessExpiresAt) <= Date.now()) return null;
    if (rec.sessionExpiresAt && Date.parse(rec.sessionExpiresAt) <= Date.now()) return null;

    if (touch) this.store
      .mutate<OauthTokenRecord, true>(TOKENS, (all) => {
        const idx = all.findIndex((r) => r.id === rec.id);
        if (idx >= 0) {
          const next = [...all];
          next[idx] = { ...all[idx], lastUsedAt: new Date().toISOString() };
          return { rows: next, result: true };
        }
        return { rows: all, result: true };
      })
      .catch(() => undefined);

    return {
      userId: rec.userId,
      clientId: rec.targetClientId,
      tokenId: rec.id,
      maxAccess: rec.maxAccess === 'read' ? 'read' : null,
      sessionStartedAt: rec.sessionStartedAt ?? null,
    };
  }

  /** Revoga por access OU refresh token (RFC 7009, best-effort): encerra a sessão toda. */
  async revoke(token: string): Promise<void> {
    const acc = parsePrefixed(ACCESS_PREFIX, token);
    const ref = parsePrefixed(REFRESH_PREFIX, token);
    const parsed = acc || ref;
    if (!parsed) return;
    const rows = await this.store.readAll<OauthTokenRecord>(TOKENS);
    const rec = rows.find((r) => r.id === parsed.id);
    if (!rec) return;
    const hash = hashSecret(parsed.secret);
    if (!safeHashEqual(acc ? rec.accessHash : rec.refreshHash, hash)) return;
    await this.revokeSession(rec);
  }
}
