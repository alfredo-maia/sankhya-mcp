import { assertSafeUrl, isBlockedIp, safeFetch, SafeFetchDeps, SafeFetchError } from './safe-fetch';
import { isSafeImageDataUrl, parseHead, sniffImage, suggestBranding, usableColor } from './branding';

const PNG = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG\r\n\x1a\n'), Buffer.alloc(40, 1)]);
const ok = (body: Buffer | string, type = 'text/html') => ({ status: 200, headers: { 'content-type': type }, body: Buffer.from(body) });

/** Rede falsa: DNS e respostas por URL; registra cada conexão (com o IP usado). */
function net(dns: Record<string, string[]>, pages: Record<string, ReturnType<typeof ok> | { status: number; headers: Record<string, string>; body: Buffer }>) {
  const hits: string[] = [];
  const deps: SafeFetchDeps = {
    resolve: async (h) => dns[h] ?? [],
    get: async (u, ip) => {
      hits.push(`${ip} ${u.toString()}`);
      return pages[u.toString()] ?? { status: 404, headers: {}, body: Buffer.alloc(0) };
    },
  };
  return { deps, hits };
}

describe('busca segura do site (SSRF)', () => {
  it('recusa http, porta diferente, IP literal, usuário na URL e domínio interno', () => {
    for (const bad of ['http://social.com.br', 'https://social.com.br:8443/', 'https://10.0.0.5/', 'https://[::1]/', 'https://user:x@social.com.br', 'https://localhost/', 'https://erp.local/', 'https://intranet/', 'file:///etc/passwd', 'javascript:alert(1)']) {
      expect(() => assertSafeUrl(bad)).toThrow(SafeFetchError);
    }
    expect(assertSafeUrl('https://www.socialdistribuidora.com.br/').hostname).toBe('www.socialdistribuidora.com.br');
  });

  it('bloqueia IPs internos e reservados (v4, v6 e v4 dentro de v6)', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.7.6', '192.168.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1']) {
      expect(isBlockedIp(ip)).toBe(true);
    }
    for (const ip of ['200.170.147.225', '8.8.8.8', '2804:14c::1']) expect(isBlockedIp(ip)).toBe(false);
  });

  it('domínio que resolve para a rede interna (ex.: metadados da nuvem) é recusado sem conectar', async () => {
    const { deps, hits } = net({ 'evil.com.br': ['169.254.169.254'] }, {});
    await expect(safeFetch('https://evil.com.br/', {}, deps)).rejects.toThrow(/rede interna/);
    expect(hits).toHaveLength(0);
  });

  it('se QUALQUER IP do domínio for interno, recusa (DNS com vários registros)', async () => {
    const { deps, hits } = net({ 'misto.com.br': ['200.1.1.1', '127.0.0.1'] }, {});
    await expect(safeFetch('https://misto.com.br/', {}, deps)).rejects.toThrow(/rede interna/);
    expect(hits).toHaveLength(0);
  });

  it('redirecionamento para a rede interna é recusado na hora do salto', async () => {
    const { deps, hits } = net(
      { 'site.com.br': ['200.1.1.1'], 'interno.com.br': ['10.0.0.9'] },
      { 'https://site.com.br/': { status: 302, headers: { location: 'https://interno.com.br/admin' }, body: Buffer.alloc(0) } },
    );
    await expect(safeFetch('https://site.com.br/', {}, deps)).rejects.toThrow(/rede interna/);
    expect(hits).toEqual(['200.1.1.1 https://site.com.br/']);
  });

  it('redirecionamento para http ou para IP também é recusado', async () => {
    const { deps } = net({ 'site.com.br': ['200.1.1.1'] }, { 'https://site.com.br/': { status: 301, headers: { location: 'http://site.com.br/' }, body: Buffer.alloc(0) } });
    await expect(safeFetch('https://site.com.br/', {}, deps)).rejects.toThrow(/https/);
  });

  it('a conexão usa o IP já conferido (sem nova resolução: DNS rebinding não funciona)', async () => {
    let calls = 0;
    const deps: SafeFetchDeps = {
      resolve: async () => (calls++ === 0 ? ['200.1.1.1'] : ['127.0.0.1']),
      get: async (_u, ip) => { expect(ip).toBe('200.1.1.1'); return ok('<html></html>'); },
    };
    await expect(safeFetch('https://rebind.com.br/', {}, deps)).resolves.toBeDefined();
    expect(calls).toBe(1);
  });
});

describe('identidade visual', () => {
  it('imagem pelo conteúdo, nunca SVG; data URL validado', () => {
    expect(sniffImage(PNG)).toBe('image/png');
    expect(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toBeNull();
    expect(isSafeImageDataUrl(`data:image/png;base64,${PNG.toString('base64')}`)).toBe(true);
    // tipo declarado diferente do conteúdo
    expect(isSafeImageDataUrl(`data:image/jpeg;base64,${PNG.toString('base64')}`)).toBe(false);
    expect(isSafeImageDataUrl(`data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`)).toBe(false);
    expect(isSafeImageDataUrl('javascript:alert(1)')).toBe(false);
  });

  it('cor só com contraste suficiente com texto branco', () => {
    expect(usableColor('#0b5d4b')).toBe('#0b5d4b');
    expect(usableColor('#fc0')).toBeNull(); // amarelo claro: ilegível com branco
    expect(usableColor('red; background:url(x)')).toBeNull();
  });

  it('lê nome, cor, ícones (sem SVG) e imagem de compartilhamento do HTML', () => {
    const html = `<html><head><title>Social Distribuidora | Início</title>
      <meta name="theme-color" content="#0b5d4b"><meta property="og:image" content="/og.png">
      <link rel="icon" type="image/svg+xml" href="/i.svg"><link rel="icon" sizes="32x32" href="/f32.png">
      <link rel="apple-touch-icon" sizes="180x180" href="https://cdn.social.com.br/a.png"></head></html>`;
    const h = parseHead(html, 'https://social.com.br/');
    expect(h).toMatchObject({ displayName: 'Social Distribuidora', themeColor: '#0b5d4b', ogImage: 'https://social.com.br/og.png', logo: 'https://cdn.social.com.br/a.png', icon: 'https://cdn.social.com.br/a.png' });
  });

  it('sugestão completa: busca a página e as imagens pelo mesmo caminho seguro', async () => {
    const { deps, hits } = net(
      { 'social.com.br': ['200.1.1.1'], 'cdn.social.com.br': ['200.1.1.2'] },
      {
        'https://social.com.br/': ok('<title>Social</title><meta name="theme-color" content="#0b5d4b"><link rel="apple-touch-icon" sizes="180x180" href="https://cdn.social.com.br/a.png">'),
        'https://cdn.social.com.br/a.png': ok(PNG, 'image/png'),
      },
    );
    const b = await suggestBranding('https://social.com.br/', deps);
    expect(b).toMatchObject({ displayName: 'Social', primaryColor: '#0b5d4b' });
    expect(b.logoDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(hits.every((h) => /^200\.1\.1\.[12] /.test(h))).toBe(true);
  });

  it('logo apontando para a rede interna é ignorado (não vira imagem)', async () => {
    const { deps } = net(
      { 'social.com.br': ['200.1.1.1'], 'meta.interno.com.br': ['169.254.169.254'] },
      { 'https://social.com.br/': ok('<link rel="apple-touch-icon" sizes="180x180" href="https://meta.interno.com.br/latest">') },
    );
    const b = await suggestBranding('https://social.com.br/', deps);
    expect(b.logoDataUrl).toBeNull();
  });
});
