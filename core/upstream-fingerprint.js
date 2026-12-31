// Impressão da conexão de um processo filho do gateway.
//
// O filho (index.js) lê URL, usuário, senha, banco e ativador da env só na
// partida, e o gateway reaproveita o filho entre sessões pela chave
// agentAccess.key (cliente + acesso + tipo de API + banco). Se o admin editar o
// cadastro do cliente no portal (ex.: trocar o usuário do ERP), a chave não muda;
// sem esta impressão o gateway continuaria usando o filho antigo, logando com a
// credencial velha até o gateway reiniciar.
//
// Entram só os campos que identificam a conexão. Ficam de fora os que variam
// por token (caminhos de cookie/log, motivo de só-leitura), para que tokens
// diferentes do mesmo cliente não fiquem trocando o filho entre si.
import { createHash } from 'node:crypto';

export const CONNECTION_KEYS = Object.freeze([
    'SANKHYA_BASE_URL',
    'SANKHYA_MGE_USER',
    'SANKHYA_MGE_PASS',
    'SANKHYA_DB_TYPE',
    'SANKHYA_GATEWAY_CLIENT_ID',
    'SANKHYA_GATEWAY_CLIENT_SECRET',
    'SANKHYA_GATEWAY_X_TOKEN',
    'SANKHYA_RELAY_ACTION_ID',
    'SANKHYA_WRITE_STRATEGY',
    'SANKHYA_MODULE_ACTIVATION_INLINE',
    'SANKHYA_CLIENT_NAME',
    'SANKHYA_CLIENT_ENVIRONMENT',
]);

// Hash (nunca o valor) — a senha não sai daqui nem vai para log.
export function upstreamFingerprint(env = {}) {
    const hash = createHash('sha256');
    for (const key of CONNECTION_KEYS) hash.update(`${key}=${env[key] ?? ''}\0`);
    return hash.digest('hex');
}

// Identifica a credencial do ERP (URL + usuário + senha) para separar o arquivo
// de sessão: usuário novo começa com sessão nova, sem reaproveitar do disco o
// JSESSIONID gravado pelo usuário anterior.
export function credentialTag(baseUrl, user, password) {
    return createHash('sha256').update(`${baseUrl ?? ''}\0${user ?? ''}\0${password ?? ''}`).digest('hex').slice(0, 16);
}
