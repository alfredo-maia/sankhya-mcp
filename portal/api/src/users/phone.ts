/**
 * Telefone (WhatsApp) do Brasil. Guardamos com DDI (55 + DDD + número) e comparamos
 * SEMPRE pela forma canônica, sem o 9 adicional: a mesma conta aparece como
 * 55 62 9XXXX-XXXX no cadastro e como 55 62 XXXX-XXXX no WhatsApp (DDD ≥ 31).
 */

/** Só dígitos, com 55 na frente; null se não for um número do Brasil válido. */
export function normalizePhone(input: string | null | undefined): string | null {
  let d = String(input ?? '').replace(/\D/g, '');
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  if (!/^55[1-9][0-9]\d{8,9}$/.test(d)) return null;
  // celular com 9 dígitos começa com 9; fixo com 8 dígitos começa com 2–5
  const local = d.slice(4);
  if (local.length === 9 && local[0] !== '9') return null;
  return d;
}

/** Forma de comparação: sem o 9 adicional do celular (55 DD 9XXXXXXXX → 55 DD XXXXXXXX). */
export function canonPhone(input: string | null | undefined): string | null {
  const d = normalizePhone(input);
  if (!d) return null;
  return d.length === 13 && d[4] === '9' ? `${d.slice(0, 4)}${d.slice(5)}` : d;
}

/** "5562991230496" → "+55 62 99123-0496" (só exibição). */
export function formatPhone(d: string | null | undefined): string {
  const n = normalizePhone(d);
  if (!n) return '';
  const local = n.slice(4);
  const cut = local.length - 4;
  return `+55 ${n.slice(2, 4)} ${local.slice(0, cut)}-${local.slice(cut)}`;
}
