import type { FeaturesConfig } from '../clients/client.types';
import type { TokenPurpose } from '../tokens/token.types';

/**
 * Ferramentas que o canal WhatsApp pode chamar. A lista é aplicada pelo gateway (não só
 * pelo `--allowedTools` do assistente): mesmo uma IA enganada por injeção de prompt, ou
 * alguém usando o token do WhatsApp direto no MCP, não passa daqui.
 *
 * Só serviços do Sankhya que respeitam o acesso do usuário (crud e segunda via, que o gateway confere
 * pela tela de notas e do financeiro). Sem SQL livre
 * (mge_dbexplorer_query ignora o controle de acesso do Sankhya), sem escrita, sem memória.
 * Os relatórios salvos (sankhya_receita*) gravam só o procedimento no portal, nunca no ERP; os
 * passos de uma receita são chamados pelas ferramentas acima e passam pelas mesmas travas.
 * O histórico de conversas (sankhya_conversas_buscar) lê só as conversas anteriores da própria
 * pessoa nesta empresa, guardadas (cifradas) no portal; existe só neste canal.
 */
export const WHATSAPP_ALLOWED_TOOLS: readonly string[] = Object.freeze([
  'mge_crud_find',
  'mge_crud_load_records',
  'mge_crud_resumir',
  // imagem e PDF: o gateway só aceita neste canal com features.whatsapp.graficos ligado na empresa
  'mge_relatorio_gerar',
  'mge_nota_segunda_via',
  'mge_boleto_segunda_via',
  'mge_guia',
  'mge_session_status',
  // ajuda oficial do Sankhya, só leitura; o gateway exige features.knowledgeBase ligado na empresa
  'sankhya_ajuda_search_knowledge_unified',
  'sankhya_ajuda_get_article_details',
  'sankhya_ajuda_get_community_post',
  'sankhya_listar_clientes',
  'sankhya_selecionar_cliente',
  'sankhya_receitas_listar',
  'sankhya_receita_ler',
  'sankhya_receita_salvar',
  'sankhya_receita_apagar',
  'sankhya_conversas_buscar',
]);

/** Lista de ferramentas permitidas pelo uso do token; null = sem lista (regras normais). */
export function allowedToolsFor(purpose: TokenPurpose | null | undefined): string[] | null {
  return purpose === 'whatsapp' ? [...WHATSAPP_ALLOWED_TOOLS] : null;
}

/** Mascarar dados pessoais (LGPD) no resultado: só no canal WhatsApp. */
export function maskPersonalDataFor(purpose: TokenPurpose | null | undefined): boolean {
  return purpose === 'whatsapp';
}

/**
 * Aplicar as permissões de tela do Sankhya do próprio usuário (core/perm-guard.js no gateway).
 * O Sankhya não aplica esse acesso nas leituras pela API. Ligado por padrão para todas as
 * credenciais (decisão do dono em 08/12/2026). Desde 17/12/2026 a empresa pode desligar a trava
 * no MCP normal (features.security.erpPermissions = false); no WhatsApp ela vale sempre.
 */
export function erpPermissionsFor(
  purpose: TokenPurpose | null | undefined,
  features?: FeaturesConfig | null,
): boolean {
  if (purpose === 'whatsapp') return true;
  return features?.security?.erpPermissions !== false;
}
