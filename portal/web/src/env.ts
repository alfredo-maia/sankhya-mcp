/**
 * Ambiente do cliente (rótulo livre `environment`).
 *
 * A API e o MCP decidem "é produção?" com a MESMA regex
 * (portal/api/src/clients/client.types.ts → isProductionEnv, espelho de
 * agent-profiles.js → isProduction). O front usa a mesma régua para nunca
 * mostrar um ambiente como "não produção" quando o servidor o trata como
 * produção (e vice-versa).
 */
export function isProductionEnv(environment: string | null | undefined): boolean {
  return /produ[cç][aã]o|production|prod\b/i.test(String(environment || ''));
}

/** Valores canônicos gravados no cadastro (reconhecidos pela regex acima). */
export const ENV_PRESETS = [
  { value: 'producao', label: 'Produção' },
  { value: 'homologacao', label: 'Homologação' },
  { value: 'teste', label: 'Teste' },
] as const;

export function isPresetEnv(environment: string): boolean {
  return ENV_PRESETS.some((p) => p.value === environment.trim().toLowerCase());
}

/** Rótulo legível: "producao" → "Produção"; rótulos livres ficam como vieram. */
export function envLabel(environment: string | null | undefined): string {
  const raw = String(environment || '').trim();
  const preset = ENV_PRESETS.find((p) => p.value === raw.toLowerCase());
  return preset ? preset.label : raw || 'sem ambiente';
}

export type Access = 'read' | 'write';

export function accessLabel(access: Access): string {
  return access === 'write' ? 'leitura e escrita' : 'só leitura';
}
