/**
 * Mensagens de erro da API em linguagem de quem usa o portal.
 *
 * O backend já responde em português na maioria dos casos, mas em minúsculas
 * e às vezes com termos internos ("username", "probeTarget"). Os erros padrão
 * do Nest e do class-validator chegam em inglês. Aqui tudo vira uma frase
 * pronta para a tela, sem perder o motivo concreto quando ele existe.
 */

// Frases do backend com termo interno → texto final.
const KNOWN: Record<string, string> = {
  'credenciais inválidas': 'Usuário ou senha incorretos.',
  'username já existe': 'Já existe um usuário com esse nome. Escolha outro.',
  'papel sem permissão para esta operação': 'Seu papel não permite esta operação.',
  'senha deve ter ao menos 8 caracteres': 'A senha precisa de pelo menos 8 caracteres.',
  'não é possível remover a própria conta': 'Você não pode excluir a própria conta.',
  'não é possível desativar a própria conta': 'Você não pode desativar a própria conta.',
  'probetarget deve ser host:porta': 'O alvo do teste deve ser host:porta (ex.: 10.0.0.5:8180).',
  'token de agente inválido ou expirado': 'Este token de agente é inválido, foi revogado ou venceu.',
  'authorization: bearer <token> ausente': 'Sua sessão expirou. Entre de novo.',
  'token inválido ou expirado': 'Sessão inválida ou expirada. Entre de novo.',
  'sessão sem verificação em duas etapas; entre de novo':
    'Por segurança, entre de novo: o portal agora pede verificação em duas etapas.',
};

// Nomes de campo do class-validator → rótulos da tela.
const FIELD: Record<string, string> = {
  name: 'nome',
  username: 'usuário',
  password: 'senha',
  role: 'papel',
  environment: 'ambiente',
  baseUrl: 'URL do ERP',
  apiType: 'tipo de API',
  erpUser: 'usuário do ERP',
  erpPassword: 'senha do ERP',
  clientIds: 'clientes',
  clientId: 'cliente',
  userId: 'usuário',
  expiresInDays: 'validade',
  access: 'nível de acesso',
  label: 'nome',
  subnets: 'sub-redes',
  gateway: 'gateway',
};

// Respostas padrão do Nest/HTTP (inglês, sem detalhe útil): decide pelo status.
const GENERIC_EN =
  /^(unauthorized|forbidden( resource)?|not found|bad request|internal server error|conflict|payload too large|service unavailable|bad gateway|gateway timeout|(throttlerexception: )?too many requests)$|^cannot (get|post|put|patch|delete) /i;

// Mensagens do class-validator: "<campo> must be ...", "property x should not exist"…
const VALIDATOR =
  /^(?:property )?(?:each value in )?([a-zA-Z]+)(?:\.\d+)? (?:must|should|has to|is not)\b/;

function byStatus(status: number): string {
  if (status === 0) return 'Sem conexão com o portal. Confira a internet ou a VPN e tente de novo.';
  if (status === 401) return 'Sua sessão expirou. Entre de novo.';
  if (status === 403) return 'Você não tem permissão para isso.';
  if (status === 404) return 'Não encontrado: o item pode ter sido removido. Atualize a tela.';
  if (status === 409) return 'Conflito com um registro existente. Atualize a tela e tente de novo.';
  if (status === 413) return 'O envio é grande demais.';
  if (status === 429) return 'Muitas tentativas seguidas. Aguarde um minuto e tente de novo.';
  if (status === 502 || status === 503 || status === 504)
    return 'O portal está indisponível no momento. Tente de novo em instantes.';
  if (status >= 500)
    return 'O portal teve um erro interno. Tente de novo; se continuar, avise quem administra.';
  return 'Não foi possível concluir. Confira os dados e tente de novo.';
}

function sentence(s: string): string {
  const t = s.trim();
  if (!t) return t;
  const cap = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?…]$/.test(cap) ? cap : `${cap}.`;
}

function one(status: number, raw: string): string {
  const t = raw.trim();
  if (!t || GENERIC_EN.test(t)) return byStatus(status);
  const known = KNOWN[t.toLowerCase()];
  if (known) return known;
  const v = t.match(VALIDATOR);
  if (v) {
    const f = FIELD[v[1]];
    if (/should not exist/.test(t)) return 'O pedido tem um campo que o portal não aceita.';
    return f ? `Confira o campo ${f}.` : 'Algum campo está com valor inválido.';
  }
  return sentence(t);
}

/** Corpo de erro da API (JSON do Nest, OAuth ou texto) → frase para a tela. */
export function friendlyError(status: number, data: unknown): string {
  let raw: unknown = null;
  if (data && typeof data === 'object') {
    const d = data as Record<string, unknown>;
    raw = d.error_description ?? d.message ?? d.error ?? null;
  } else if (typeof data === 'string' && !/^\s*</.test(data)) {
    raw = data; // ignora páginas HTML de proxy (502 do nginx etc.)
  }
  if (Array.isArray(raw)) {
    const msgs = Array.from(new Set(raw.map((m) => one(status, String(m)))));
    return msgs.join(' ');
  }
  if (typeof raw === 'string') return one(status, raw);
  return byStatus(status);
}
