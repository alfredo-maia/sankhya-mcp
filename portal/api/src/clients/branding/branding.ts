import { SafeFetchDeps, SafeFetchError, safeFetch } from './safe-fetch';

/** Identidade visual de uma empresa, salva no portal (nunca carregada do site ao vivo). */
export interface Branding {
  displayName: string | null;
  primaryColor: string | null;
  logoDataUrl: string | null;
  iconDataUrl: string | null;
  /** Site de onde veio a sugestão (só referência). */
  source: string | null;
  updatedAt: string;
}

const MAX_IMAGE = 300 * 1024;

/** Tipo da imagem pelos primeiros bytes (não pelo cabeçalho do site). SVG não entra: pode ter script. */
export function sniffImage(buf: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | 'image/x-icon' | 'image/gif' | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.toString('ascii', 0, 4) === 'GIF8') return 'image/gif';
  if (buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0) return 'image/x-icon';
  return null;
}

/** Data URL aceito no cadastro: só os tipos acima, base64, até 300 KB. */
export function isSafeImageDataUrl(v: string): boolean {
  const m = /^data:(image\/(?:png|jpeg|webp|gif|x-icon));base64,([A-Za-z0-9+/=]+)$/.exec(v);
  if (!m) return false;
  const buf = Buffer.from(m[2], 'base64');
  return buf.length <= MAX_IMAGE && sniffImage(buf) === m[1];
}

function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/** Contraste com o texto branco dos botões (WCAG). */
export function contrastWithWhite(hex: string): number {
  return 1.05 / (luminance(hex) + 0.05);
}

/** Cor aceita: #rrggbb com contraste ≥ 4.5 com branco (texto do botão legível). */
export function usableColor(raw: string | null | undefined): string | null {
  let v = String(raw ?? '').trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(v)) v = `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
  if (!/^#[0-9a-f]{6}$/.test(v)) return null;
  return contrastWithWhite(v) >= 4.5 ? v : null;
}

const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();

/** Lê do HTML: nome, cor do tema, ícones e imagem de compartilhamento. */
export function parseHead(html: string, base: string) {
  const head = html.slice(0, 200_000);
  const tags = head.match(/<(?:meta|link)\b[^>]*>/gi) ?? [];
  const attr = (tag: string, name: string) => {
    const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
    return m ? decode(m[2] ?? m[3] ?? m[4] ?? '') : null;
  };
  const abs = (href: string | null) => {
    if (!href) return null;
    try {
      const u = new URL(href, base);
      return u.protocol === 'https:' ? u.toString() : null;
    } catch {
      return null;
    }
  };
  let themeColor: string | null = null;
  let siteName: string | null = null;
  let ogImage: string | null = null;
  const icons: { href: string; size: number; apple: boolean }[] = [];
  for (const t of tags) {
    const name = (attr(t, 'name') || attr(t, 'property') || '').toLowerCase();
    if (/^<meta/i.test(t)) {
      if (name === 'theme-color') themeColor ??= attr(t, 'content');
      if (name === 'og:site_name') siteName ??= attr(t, 'content');
      if (name === 'og:image' || name === 'og:image:secure_url') ogImage ??= abs(attr(t, 'content'));
    } else {
      const rel = (attr(t, 'rel') || '').toLowerCase();
      if (!/\bicon\b|apple-touch-icon/.test(rel)) continue;
      if (/svg/i.test(attr(t, 'type') || '') || /\.svg(\?|$)/i.test(attr(t, 'href') || '')) continue;
      const href = abs(attr(t, 'href'));
      if (!href) continue;
      const size = Number(/(\d+)x\d+/.exec(attr(t, 'sizes') || '')?.[1] || (rel.includes('apple') ? 180 : 32));
      icons.push({ href, size, apple: rel.includes('apple') });
    }
  }
  const title = /<title[^>]*>([^<]{1,120})<\/title>/i.exec(head)?.[1];
  icons.sort((a, b) => b.size - a.size);
  return {
    displayName: siteName ? decode(siteName).slice(0, 80) : title ? decode(title).split(/[|\-–—]/)[0].trim().slice(0, 80) || null : null,
    themeColor,
    ogImage,
    icon: icons[0]?.href ?? abs('/favicon.ico'),
    logo: icons.find((i) => i.size >= 120)?.href ?? ogImage,
  };
}

async function fetchImage(url: string | null, deps: SafeFetchDeps): Promise<string | null> {
  if (!url) return null;
  try {
    const r = await safeFetch(url, { maxBytes: MAX_IMAGE }, deps);
    const type = sniffImage(r.body);
    return type ? `data:${type};base64,${r.body.toString('base64')}` : null;
  } catch {
    return null;
  }
}

/**
 * Sugestão de identidade visual a partir do site. Nada é salvo aqui: o admin confere
 * e ajusta antes de gravar.
 */
export async function suggestBranding(website: string, deps: SafeFetchDeps = {}): Promise<Branding & { warnings: string[] }> {
  const page = await safeFetch(website, { maxBytes: 1024 * 1024 }, deps);
  if (!/text\/html|application\/xhtml/.test(page.contentType)) throw new SafeFetchError('O endereço não é uma página de site.');
  const head = parseHead(page.body.toString('utf8'), page.url);
  const [logo, icon] = await Promise.all([fetchImage(head.logo, deps), fetchImage(head.icon, deps)]);
  const warnings: string[] = [];
  const color = usableColor(head.themeColor);
  if (head.themeColor && !color) warnings.push('A cor do site tem pouco contraste com texto branco; escolha uma cor mais escura.');
  if (!logo) warnings.push('Não achei um logo em boa resolução; envie um manualmente se quiser.');
  return {
    displayName: head.displayName,
    primaryColor: color,
    logoDataUrl: logo ?? icon,
    iconDataUrl: icon,
    source: page.url,
    updatedAt: new Date().toISOString(),
    warnings,
  };
}
