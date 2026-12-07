import { useCallback, useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, fonts, space } from '../tokens.stylex';
import { api, ApiError, type MyWhatsapp, type WhatsappPairing } from '../api';
import { ErpLinkSection } from './ErpLinkSection';
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EnvBadge,
  Field,
  Icon,
  Input,
  Status,
  relTime,
  ui,
} from '../ui';

const MOBILE = '@media (max-width: 640px)';

const s = stylex.create({
  body: { display: 'flex', flexDirection: 'column', gap: space.md },
  head: { display: 'flex', alignItems: 'center', gap: space.md, flexWrap: 'wrap', rowGap: space.xs },
  title: { fontWeight: 700, fontSize: 16, lineHeight: 1.35, margin: 0 },
  headStatus: { marginLeft: 'auto' },
  lede: { margin: 0, fontSize: 14, lineHeight: 1.5, color: colors.textMuted, maxWidth: '68ch' },
  facts: { display: 'flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap', fontSize: 15, fontWeight: 600 },
  sep: { color: colors.textMuted, fontWeight: 400 },
  form: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 260px)',
    gap: space.md,
    [MOBILE]: { gridTemplateColumns: '1fr' },
  },
  chips: { display: 'flex', flexWrap: 'wrap', gap: space.sm },
  // mesma forma dos chips de empresa do passo 1
  chip: {
    padding: `${space.sm} ${space.md}`,
    borderRadius: 8,
    border: `1px solid ${colors.borderStrong}`,
    backgroundColor: colors.surface,
    color: colors.text,
    fontFamily: 'inherit',
    fontSize: 14,
    fontWeight: 600,
    cursor: 'pointer',
    minHeight: 40,
    display: 'inline-flex',
    alignItems: 'center',
    gap: space.sm,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
  },
  chipOn: { borderColor: colors.focus, boxShadow: `inset 0 0 0 1px ${colors.focus}`, backgroundColor: colors.primaryBg },
  mark: {
    width: 16,
    height: 16,
    flexShrink: 0,
    borderRadius: 4,
    border: `1.5px solid ${colors.borderStrong}`,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: colors.surface,
  },
  markOn: { borderColor: colors.focus, backgroundColor: colors.primary },
  legend: { fontSize: 13, fontWeight: 600, margin: 0 },
  group: { display: 'flex', flexDirection: 'column', gap: space.sm },
  fieldError: { fontSize: 13, color: colors.danger, marginTop: `calc(-1 * ${space.sm})` },
  // recolhido como a alternativa OAuth da página (mesmo resumo com seta)
  opts: { fontSize: 14 },
  optsSummary: {
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    width: 'fit-content',
    color: colors.textMuted,
    fontWeight: 600,
    borderRadius: 6,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 4,
    marginBottom: space.sm,
  },
  actions: { display: 'flex', alignItems: 'center', gap: space.md, flexWrap: 'wrap' },
  push: { marginLeft: 'auto' },
  // código de pareamento: dado, não enfeite — mono, grande, separado em 2 blocos de 4
  pair: {
    display: 'grid',
    gridTemplateColumns: 'auto minmax(0, 1fr)',
    gap: space.lg,
    alignItems: 'start',
    padding: space.md,
    borderRadius: 8,
    backgroundColor: colors.surfaceAlt,
    [MOBILE]: { gridTemplateColumns: '1fr' },
  },
  codeBox: { display: 'flex', flexDirection: 'column', gap: space.xs },
  pairText: { display: 'flex', flexDirection: 'column', gap: space.md, minWidth: 0 },
  // QR sobre branco nos dois temas (a câmera do WhatsApp precisa do contraste)
  qr: {
    width: 176,
    height: 176,
    display: 'block',
    padding: space.sm,
    borderRadius: 8,
    backgroundColor: '#ffffff',
    border: `1px solid ${colors.border}`,
    [MOBILE]: { width: 200, height: 200 },
  },
  codeLabel: { fontSize: 13, fontWeight: 600, color: colors.textMuted },
  code: {
    fontFamily: fonts.mono,
    fontSize: 28,
    fontWeight: 700,
    letterSpacing: '0.08em',
    fontVariantNumeric: 'tabular-nums',
    color: colors.text,
    whiteSpace: 'nowrap',
    userSelect: 'all',
  },
  steps: { margin: 0, paddingLeft: space.lg, display: 'flex', flexDirection: 'column', gap: space.xs, fontSize: 14, lineHeight: 1.45 },
  muted: { fontSize: 13, color: colors.textMuted, lineHeight: 1.45 },
  example: { margin: 0, fontSize: 14, lineHeight: 1.5 },
  quote: { fontWeight: 600 },
});

const fmtCode = (c: string) => (c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c);
const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Máscara leve enquanto digita: (11) 91234-5678. */
function maskInput(v: string): string {
  const d = v.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '').slice(0, 11);
  if (d.length <= 2) return d.length ? `(${d}` : '';
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

/**
 * Assistente no WhatsApp: o usuário informa o próprio número e as empresas, digita no
 * celular o código de pareamento e passa a consultar o Sankhya pelo chat consigo mesmo.
 * O token (só leitura) é criado pelo portal e nunca aparece aqui.
 */
export function WhatsappCard() {
  const [data, setData] = useState<MyWhatsapp | null>(null);
  const [phone, setPhone] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [pairing, setPairing] = useState<WhatsappPairing | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [phoneErr, setPhoneErr] = useState<string | null>(null);
  const [confirmUnlink, setConfirmUnlink] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api.myWhatsapp();
      setData(d);
      setPicked((p) => (p.length ? p : d.eligibleClients.length === 1 ? [d.eligibleClients[0].id] : p));
      if (d.link?.status === 'connected') setPairing(null);
    } catch {
      /* cartão some se a API não responder: o resto da página segue */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // aguardando o código: confere a cada 3 s se o número conectou
  const status = data?.link?.status;
  useEffect(() => {
    if (status !== 'pending' || !pairing) return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [status, pairing, load]);

  // o QR do WhatsApp renova a cada ~20 s: busca o atual a cada 15 s enquanto aguarda
  useEffect(() => {
    if (status !== 'pending' || !pairing) return;
    const t = setInterval(async () => {
      try {
        const r = await api.whatsappQr();
        if (r.connected) void load();
        else if (r.qr) setPairing((p) => (p ? { ...p, qr: r.qr } : p));
      } catch {
        /* mantém o QR anterior; o código continua valendo */
      }
    }, 15000);
    return () => clearInterval(t);
  }, [status, pairing, load]);

  if (!data || (!data.link && data.eligibleClients.length === 0)) return null;
  const { link, eligibleClients } = data;
  const byId = new Map(eligibleClients.map((c) => [c.id, c]));

  const fail = (e: unknown) => setErr(e instanceof ApiError ? e.message : 'Não foi possível falar com o portal. Tente de novo.');

  async function linkNow() {
    setErr(null);
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 10) {
      setPhoneErr('Informe DDD e número, ex.: (11) 91234-5678.');
      document.getElementById('wa-phone')?.focus();
      return;
    }
    setPhoneErr(null);
    setBusy(true);
    try {
      const r = await api.linkWhatsapp({ phone: digits, clientIds: picked });
      setPairing({ pairingCode: r.pairingCode, qr: r.qr });
      await load();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function newCode() {
    setErr(null);
    setBusy(true);
    try {
      setPairing(await api.whatsappCode());
      await load();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function unlink() {
    setBusy(true);
    try {
      await api.unlinkWhatsapp();
      setPairing(null);
      setPhone('');
      setConfirmUnlink(false);
      await load();
    } catch (e) {
      setConfirmUnlink(false);
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  const companies = (ids: string[]) =>
    ids.map((id) => byId.get(id)).filter((c): c is NonNullable<typeof c> => !!c);

  const pairBlock = pairing?.pairingCode || pairing?.qr ? (
    <div {...stylex.props(s.pair)}>
      {pairing.qr && (
        <img src={pairing.qr} alt="QR para conectar o WhatsApp" {...stylex.props(s.qr)} />
      )}
      <div {...stylex.props(s.pairText)}>
        <ol {...stylex.props(s.steps)}>
          <li>No celular, abra o WhatsApp e vá em <strong>Aparelhos conectados</strong> › <strong>Conectar aparelho</strong>.</li>
          <li>{pairing.qr ? 'Aponte a câmera para o QR.' : 'Toque em Conectar com número de telefone e digite o código abaixo.'}</li>
          <li>Esta tela muda sozinha quando conectar.</li>
        </ol>
        {pairing.pairingCode && (
          <div {...stylex.props(s.codeBox)}>
            <span {...stylex.props(s.codeLabel)} id="wa-code-label">
              {pairing.qr ? 'Sem câmera? Toque em Conectar com número de telefone e digite:' : 'Código de pareamento'}
            </span>
            <span {...stylex.props(s.code)} aria-labelledby="wa-code-label">{fmtCode(pairing.pairingCode)}</span>
          </div>
        )}
      </div>
    </div>
  ) : null;

  // ─── sem vínculo: recolhido, como a alternativa OAuth ───
  if (!link) {
    const many = eligibleClients.length > 1;
    return (
      <Card>
        <details {...stylex.props(s.opts)} open={!!err}>
          <summary {...stylex.props(s.optsSummary)}>
            <span data-chevron>
              <Icon name="chevron-down" />
            </span>
            Prefere o WhatsApp? Consulte o Sankhya pelo chat com você mesmo.
          </summary>
          <div {...stylex.props(s.body)}>
            <p {...stylex.props(s.lede)}>
              Mande uma pergunta para você mesmo no WhatsApp e o assistente responde ali, consultando o
              ERP. Só leitura. Ele só responde quando você escreve e nunca envia mensagem a outra pessoa.
            </p>
            <div {...stylex.props(s.form)}>
              <Field label="Seu WhatsApp" hint="Com DDD. É neste número que você vai digitar o código.">
                <Input
                  id="wa-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel-national"
                  placeholder="(11) 91234-5678"
                  value={phone}
                  aria-invalid={!!phoneErr}
                  onChange={(e) => setPhone(maskInput(e.target.value))}
                />
              </Field>
            </div>
            {phoneErr && <span role="alert" {...stylex.props(s.fieldError)}>{phoneErr}</span>}
            {many ? (
              <div role="group" aria-labelledby="wa-companies" {...stylex.props(s.group)}>
                <p id="wa-companies" {...stylex.props(s.legend)}>Empresas que o assistente consulta</p>
                <div {...stylex.props(s.chips)}>
                  {eligibleClients.map((c) => {
                    const on = picked.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        role="checkbox"
                        aria-checked={on}
                        onClick={() => setPicked((p) => (on ? p.filter((x) => x !== c.id) : [...p, c.id]))}
                        {...stylex.props(s.chip, on && s.chipOn)}
                      >
                        <span {...stylex.props(s.mark, on && s.markOn)} aria-hidden="true">
                          {on && <Icon name="check" size={12} />}
                        </span>
                        {c.name} <EnvBadge environment={c.environment} />
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <span {...stylex.props(s.facts)}>
                {eligibleClients[0].name} <EnvBadge environment={eligibleClients[0].environment} />
                <Badge>só leitura</Badge>
              </span>
            )}
            {err && <Alert kind="err">{err}</Alert>}
            <div {...stylex.props(s.actions)}>
              <Button variant="primary" onClick={linkNow} disabled={busy || picked.length === 0}>
                {busy ? 'Gerando código…' : 'Vincular WhatsApp'}
              </Button>
              {many && picked.length === 0 && <span {...stylex.props(s.muted)}>Marque pelo menos uma empresa.</span>}
            </div>
          </div>
        </details>
      </Card>
    );
  }

  // ─── com vínculo: aguardando código, conectado ou desconectado ───
  const linked = companies(link.clientIds);
  const tone = link.status === 'connected' ? 'ok' : 'warn';
  const statusLabel =
    link.status === 'connected' ? 'Conectado' : link.status === 'pending' ? 'Aguardando conexão' : 'Desconectado';

  return (
    <Card>
      <div {...stylex.props(s.body)}>
        <div {...stylex.props(s.head)}>
          <h2 {...stylex.props(s.title)}>Assistente no WhatsApp</h2>
          <span {...stylex.props(s.headStatus)} role="status">
            <Status tone={tone}>{statusLabel}</Status>
          </span>
        </div>
        <span {...stylex.props(s.facts)}>
          <span>{link.phoneMasked}</span>
          {linked.map((c) => (
            <span key={c.id} {...stylex.props(s.facts)}>
              <span {...stylex.props(s.sep)}>·</span>
              {c.name} <EnvBadge environment={c.environment} />
            </span>
          ))}
          <Badge>só leitura</Badge>
        </span>

        {link.status === 'connected' && (
          <>
            <span {...stylex.props(s.muted)}>
              Vinculado em {fmtDate(link.connectedAt ?? link.createdAt)}
              {link.lastMessageAt ? ` · última consulta ${relTime(link.lastMessageAt)}` : ' · nenhuma consulta ainda'}
            </span>
            <p {...stylex.props(s.example)}>
              Experimente mandar para você mesmo: <span {...stylex.props(s.quote)}>“saldo do produto 12378”</span>.
              Para recomeçar a conversa, mande <span {...stylex.props(s.quote)}>/novo</span>.
            </p>
          </>
        )}

        {link.status !== 'connected' && (
          <>
            {pairBlock ?? (
              <p {...stylex.props(s.lede)}>
                {link.status === 'pending'
                  ? 'O código anterior não vale mais. Gere outro para concluir o vínculo.'
                  : 'A sessão do WhatsApp caiu (o aparelho foi desconectado). Gere um código e digite no celular para voltar.'}
              </p>
            )}
            {pairBlock && <span {...stylex.props(s.muted)}>O QR se renova sozinho. O código expira em poucos minutos; se expirar, gere outro.</span>}
          </>
        )}

        <ErpLinkSection clientIds={link.clientIds} />

        {err && <Alert kind="err">{err}</Alert>}

        <div {...stylex.props(s.actions)}>
          {link.status !== 'connected' && (
            <Button variant={pairBlock ? 'default' : 'primary'} onClick={newCode} disabled={busy}>
              {busy ? 'Gerando código…' : pairBlock ? 'Gerar outro código' : 'Gerar código'}
            </Button>
          )}
          <button type="button" onClick={() => setConfirmUnlink(true)} {...stylex.props(ui.textAction, ui.textActionDanger, s.push)}>
            {link.status === 'pending' ? 'Cancelar vínculo' : 'Desvincular'}
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmUnlink}
        tone="danger"
        title="Desvincular o WhatsApp?"
        confirmLabel="Desvincular"
        busy={busy}
        onConfirm={unlink}
        onCancel={() => setConfirmUnlink(false)}
      >
        <span>
          O assistente para de responder em {link.phoneMasked} e o acesso dele ao ERP é revogado. Você pode
          vincular de novo depois.
        </span>
      </ConfirmDialog>
    </Card>
  );
}
