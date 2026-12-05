/** Cliente OAuth (conector) registrado via Dynamic Client Registration. */
export interface OauthClientRecord {
  id: string; // client_id (opaco)
  clientName: string;
  redirectUris: string[];
  createdAt: string;
}

/** Pedido de autorização pendente (entre /authorize e a tela de consentimento). */
export interface OauthRequestRecord {
  id: string; // request_id (opaco), vai na URL da SPA
  oauthClientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  scope: string;
  state: string | null;
  createdAt: string;
  expiresAt: string;
  status: 'pending' | 'used';
}

/** Authorization code emitido após o consentimento (single-use, TTL curto). */
export interface OauthCodeRecord {
  code: string;
  oauthClientId: string;
  userId: string;
  // cliente Sankhya escolhido no consentimento; null = "todos os meus clientes"
  // (escopo amplo opt-in: o cliente-alvo é escolhido na sessão via selecionar_cliente).
  targetClientId: string | null;
  /** Teto escolhido no consentimento: 'read' = só leitura; null = segue a concessão. */
  maxAccess?: 'read' | null;
  redirectUri: string;
  codeChallenge: string;
  scope: string;
  createdAt: string;
  expiresAt: string;
  used: boolean;
}

/** Token OAuth (access + refresh) vinculado a usuário + cliente Sankhya. */
export interface OauthTokenRecord {
  id: string;
  oauthClientId: string;
  userId: string;
  targetClientId: string | null; // null = "todos os meus clientes" (escopo amplo)
  maxAccess?: 'read' | null;
  accessHash: string;
  refreshHash: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
  active: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  /**
   * Sessão de login: nasce no consentimento e passa intacta por cada refresh. Depois de
   * `sessionExpiresAt` o refresh é recusado e o conector abre o login de novo.
   * Ausente em registros anteriores à F4 (o primeiro refresh cria a sessão).
   */
  sessionId?: string;
  sessionStartedAt?: string;
  sessionExpiresAt?: string;
  /** Preenchido quando o refresh deste registro gerou outro (rotação). Reuso = roubo. */
  rotatedTo?: string | null;
  rotatedAt?: string | null;
}

export interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

/** Identidade resolvida de um access token válido. */
export interface OauthIdentity {
  userId: string;
  clientId: string | null; // targetClientId; null = token amplo (escolher na sessão)
  tokenId: string;
  /** Teto do token ('read') ou null (segue a concessão). */
  maxAccess: 'read' | null;
  /** Início da sessão de login (para o prazo por empresa). */
  sessionStartedAt: string | null;
}
