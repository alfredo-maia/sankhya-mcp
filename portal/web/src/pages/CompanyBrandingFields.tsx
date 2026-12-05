import { useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, type ClientBranding } from '../api';
import { Alert, Button, Field, Input, ui } from '../ui';

const s = stylex.create({
  stack: { display: 'flex', flexDirection: 'column', gap: space.md, gridColumn: '1 / -1', minWidth: 0 },
  row: { display: 'flex', gap: space.sm, alignItems: 'flex-end', flexWrap: 'wrap' },
  grow: { flex: '1 1 260px', minWidth: 0 },
  preview: {
    display: 'flex',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: 10,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.surface,
    flexWrap: 'wrap',
  },
  logoBox: {
    width: 56,
    height: 56,
    borderRadius: 10,
    border: `1px solid ${colors.border}`,
    display: 'grid',
    placeItems: 'center',
    overflow: 'hidden',
    backgroundColor: colors.bg,
    flexShrink: 0,
  },
  logo: { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' },
  name: { fontWeight: 700, fontSize: 15 },
  sample: {
    color: '#fff',
    borderRadius: 8,
    padding: '6px 12px',
    fontSize: 13,
    fontWeight: 700,
    border: 'none',
  },
  colorRow: { display: 'flex', alignItems: 'center', gap: space.sm },
  swatch: { width: 40, height: 36, padding: 0, border: `1px solid ${colors.border}`, borderRadius: 8, backgroundColor: 'transparent' },
  muted: { fontSize: 13, color: colors.textMuted },
  fileBtn: { fontSize: 13 },
});

export interface BrandingForm {
  website: string;
  branding: ClientBranding;
}

export const emptyBranding = (): ClientBranding => ({
  displayName: null,
  primaryColor: null,
  logoDataUrl: null,
  iconDataUrl: null,
  source: null,
});

const MAX_LOGO = 300 * 1024;

/** Contraste do texto branco sobre a cor (WCAG); abaixo de 4.5 o botão fica ilegível. */
function contrast(hex: string): number {
  const c = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 1.05 / (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] + 0.05);
}

/**
 * Site + identidade visual da página da empresa. "Buscar do site" traz logo, nome e cor
 * (o portal busca com proteção contra rede interna); o admin confere e ajusta.
 */
export function CompanyBrandingFields({
  clientId,
  value,
  onChange,
}: {
  clientId: string;
  value: BrandingForm;
  onChange: (v: BrandingForm) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'err' | 'warn' | 'ok'; text: string } | null>(null);
  const b = value.branding;
  const set = (patch: Partial<ClientBranding>) => onChange({ ...value, branding: { ...b, ...patch } });
  const color = b.primaryColor && /^#[0-9a-f]{6}$/i.test(b.primaryColor) ? b.primaryColor : null;
  const lowContrast = color !== null && contrast(color) < 4.5;

  async function fetchFromSite() {
    setMsg(null);
    setBusy(true);
    try {
      const r = await api.suggestBranding(clientId, value.website.trim() || undefined);
      onChange({
        ...value,
        branding: {
          displayName: r.displayName ?? b.displayName,
          primaryColor: r.primaryColor ?? b.primaryColor,
          logoDataUrl: r.logoDataUrl ?? b.logoDataUrl,
          iconDataUrl: r.iconDataUrl ?? b.iconDataUrl,
          source: r.source,
        },
      });
      setMsg(r.warnings.length ? { kind: 'warn', text: r.warnings.join(' ') } : { kind: 'ok', text: 'Trouxe do site. Confira a prévia antes de salvar.' });
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof ApiError ? e.message : 'Não foi possível ler o site.' });
    } finally {
      setBusy(false);
    }
  }

  function upload(file: File | undefined) {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      setMsg({ kind: 'err', text: 'Envie PNG, JPEG ou WebP (SVG não é aceito).' });
      return;
    }
    if (file.size > MAX_LOGO) {
      setMsg({ kind: 'err', text: 'O logo passa de 300 KB; use uma imagem menor.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => set({ logoDataUrl: String(reader.result) });
    reader.readAsDataURL(file);
  }

  return (
    <div {...stylex.props(s.stack)}>
      <div {...stylex.props(s.row)}>
        <div {...stylex.props(s.grow)}>
          <Field label="Site da empresa" hint="Endereço https. Usado só para sugerir logo, nome e cor.">
            <Input
              type="url"
              inputMode="url"
              value={value.website}
              onChange={(e) => onChange({ ...value, website: e.target.value })}
              placeholder="https://www.empresa.com.br"
              maxLength={400}
            />
          </Field>
        </div>
        <Button onClick={fetchFromSite} disabled={busy || !value.website.trim()}>
          {busy ? 'Buscando…' : 'Buscar do site'}
        </Button>
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      <div {...stylex.props(s.preview)} aria-label="Prévia da página da empresa">
        <div {...stylex.props(s.logoBox)}>
          {b.logoDataUrl ? (
            <img src={b.logoDataUrl} alt="" {...stylex.props(s.logo)} />
          ) : (
            <span {...stylex.props(s.muted)}>logo</span>
          )}
        </div>
        <span {...stylex.props(s.name)}>{b.displayName || 'Nome da empresa'}</span>
        <button type="button" tabIndex={-1} aria-hidden="true" style={{ backgroundColor: color ?? '#0f766e' }} {...stylex.props(s.sample)}>
          Entrar
        </button>
      </div>

      <Field label="Nome exibido">
        <Input value={b.displayName ?? ''} onChange={(e) => set({ displayName: e.target.value || null })} maxLength={80} />
      </Field>
      <Field label="Cor principal" hint="Precisa ter bom contraste com texto branco (botões).">
        <div {...stylex.props(s.colorRow)}>
          <input
            type="color"
            aria-label="Escolher cor"
            value={color ?? '#0f766e'}
            onChange={(e) => set({ primaryColor: e.target.value })}
            {...stylex.props(s.swatch)}
          />
          <Input value={b.primaryColor ?? ''} onChange={(e) => set({ primaryColor: e.target.value.trim() || null })} placeholder="#0f766e" maxLength={7} mono />
        </div>
      </Field>
      {lowContrast && <Alert kind="warn">Essa cor tem pouco contraste com texto branco; o portal não vai aceitar. Escolha uma mais escura.</Alert>}
      <Field label="Logo" hint="PNG, JPEG ou WebP, até 300 KB.">
        <div {...stylex.props(s.colorRow)}>
          <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => upload(e.target.files?.[0])} {...stylex.props(s.fileBtn)} />
          {b.logoDataUrl && (
            <button type="button" onClick={() => set({ logoDataUrl: null })} {...stylex.props(ui.textAction, ui.textActionDanger)}>
              Remover logo
            </button>
          )}
        </div>
      </Field>
    </div>
  );
}
