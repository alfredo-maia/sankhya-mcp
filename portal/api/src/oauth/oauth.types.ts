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
  targetClientId: string; // cliente Sankhya escolhido no consentimento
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
  targetClientId: string;
  accessHash: string;
  refreshHash: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
  active: boolean;
  createdAt: string;
  lastUsedAt: string | null;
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
  clientId: string; // targetClientId (cliente Sankhya)
  tokenId: string;
}
