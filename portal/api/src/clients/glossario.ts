import { BadRequestException } from '@nestjs/common';

/**
 * Glossário da empresa: definições de negócio que valem para todos os usuários da empresa
 * (ex.: "vendas" = TOPs 55, 97...; "excluir a empresa 3 nas análises"). Cadastrado pelo admin
 * na página da empresa; entregue ao assistente do WhatsApp (sender) e ao MCP (resolve).
 * Vai para o prompt do agente como DADO: por isso não pode ter segredo nem dado pessoal.
 */
export interface GlossarioItem {
  termo: string;
  definicao: string;
}

export const GLOSSARIO_MAX_TERMOS = 40;
export const GLOSSARIO_MAX_TERMO = 60;
export const GLOSSARIO_MAX_DEFINICAO = 500;
export const GLOSSARIO_MAX_TOTAL = 6000;

const CONTROLE = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

/** Termo numa linha só, sem espaços repetidos. */
function limpaTermo(v: unknown): string {
  return String(v ?? '').replace(CONTROLE, ' ').replace(/\s+/g, ' ').trim();
}

/** Definição: cada linha sem espaços repetidos e sem linhas em branco. */
function limpaDefinicao(v: unknown): string {
  return String(v ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROLE, ' ')
    .split('\n')
    .map((l) => l.replace(/[ \t\f\v\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * Padrões recusados: segredo (senha, token, chave), e-mail, CPF, CNPJ e telefone. Diferente da
 * memória do WhatsApp (que mascara), aqui a gravação é recusada: o admin corrige e salva de novo.
 * As faixas de TOP ("8000-8003", "TOPs 55,97,123") não caem em telefone: só com DDD/DDI entre
 * parênteses ou "+", celular com 5 dígitos antes do hífen ou 10+ dígitos seguidos.
 */
const SENSIVEIS: RegExp[] = [
  /\b(senha|password|passwd|credenciais|credencial|api[ _-]?key|secret|token|bearer)\b/i,
  /\b(?:smcp(?:oauth)?|aim|sk|ghp|xox[a-z])[_-][A-Za-z0-9_-]{8,}/,
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
  /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/, // CPF
  /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/, // CNPJ
  /\b\d{10,}\b/, // CPF/CNPJ/telefone sem pontuação
  /\(\d{2}\)\s?9?\d{4}-?\d{4}/, // (62) 3212-3456
  /\+\d{2}\s?\(?\d{2}\)?\s?9?\d{4}-?\d{4}/, // +55 62 99123-4567
  /\b9\d{4}-\d{4}\b/, // 99123-4567
];

/** true quando o texto tem senha, token, e-mail, CPF, CNPJ ou telefone (reusado pelos relatórios salvos). */
export const temSensivel = (t: string) => SENSIVEIS.some((r) => r.test(t));

/** Só os prefixos de token/chave (para JSON de argumentos, onde nomes de campo como TOKEN são comuns). */
export const temChaveDeAcesso = (t: string) => SENSIVEIS[1].test(t) || /\bBearer\s+\S{8,}/i.test(t);

/** Chave de comparação do termo: sem acento e sem caixa. */
const chave = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Limpa e valida o glossário. Devolve null quando não sobra nenhum termo (sem glossário).
 * Lança BadRequestException com mensagem clara quando passa dos limites, tem item pela metade,
 * termo repetido ou dado sensível; a mensagem nunca repete o dado recusado.
 */
export function normalizeGlossario(raw: { termo?: unknown; definicao?: unknown }[] | null | undefined): GlossarioItem[] | null {
  if (raw === null || raw === undefined) return null;
  if (!Array.isArray(raw)) throw new BadRequestException('Glossário inválido: envie uma lista de termos e definições.');
  const itens = raw
    .map((x) => ({ termo: limpaTermo(x?.termo), definicao: limpaDefinicao(x?.definicao) }))
    .filter((x) => x.termo || x.definicao);
  if (itens.length > GLOSSARIO_MAX_TERMOS)
    throw new BadRequestException(`O glossário aceita até ${GLOSSARIO_MAX_TERMOS} termos.`);
  const vistos = new Set<string>();
  let total = 0;
  itens.forEach((x, i) => {
    const nome = `"${x.termo}"`;
    if (!x.termo || !x.definicao)
      throw new BadRequestException(`Glossário: preencha o termo e a definição (item ${i + 1}).`);
    if (temSensivel(x.termo))
      throw new BadRequestException(
        `Glossário: o termo do item ${i + 1} parece ter senha, token, e-mail, CPF, CNPJ ou telefone. Tire esse dado e salve de novo.`,
      );
    if (x.termo.length > GLOSSARIO_MAX_TERMO)
      throw new BadRequestException(`Glossário: o termo ${nome} passa de ${GLOSSARIO_MAX_TERMO} caracteres.`);
    if (x.definicao.length > GLOSSARIO_MAX_DEFINICAO)
      throw new BadRequestException(`Glossário: a definição de ${nome} passa de ${GLOSSARIO_MAX_DEFINICAO} caracteres.`);
    if (temSensivel(x.definicao))
      throw new BadRequestException(
        `Glossário: a definição de ${nome} parece ter senha, token, e-mail, CPF, CNPJ ou telefone. O glossário vale para todos os usuários da empresa: tire esse dado e salve de novo.`,
      );
    if (vistos.has(chave(x.termo))) throw new BadRequestException(`Glossário: o termo ${nome} está repetido.`);
    vistos.add(chave(x.termo));
    total += x.termo.length + x.definicao.length;
  });
  if (total > GLOSSARIO_MAX_TOTAL)
    throw new BadRequestException(`O glossário passa de ${GLOSSARIO_MAX_TOTAL} caracteres no total (tem ${total}). Encurte as definições.`);
  return itens.length ? itens : null;
}
