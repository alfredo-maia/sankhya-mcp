import { useCallback, useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, fonts, space } from '../tokens.stylex';
import { api, ApiError, type WaNumberStatus, type WhatsappPairing } from '../api';
import { Alert, Button, Status } from '../ui';

const MOBILE = '@media (max-width: 640px)';

const s = stylex.create({
  wrap: { display: 'flex', flexDirection: 'column', gap: space.md },
  row: { display: 'flex', alignItems: 'center', gap: space.md, flexWrap: 'wrap', fontSize: 14 },
  muted: { fontSize: 13, color: colors.textMuted, lineHeight: 1.45 },
  pair: {
    display: 'grid',
    gridTemplateColumns: 'auto minmax(0, 1fr)',
    gap: space.lg,
    alignItems: 'center',
    padding: space.md,
    borderRadius: 8,
    backgroundColor: colors.surfaceAlt,
    [MOBILE]: { gridTemplateColumns: '1fr' },
  },
  // QR sobre branco nos dois temas (a câmera do WhatsApp precisa do contraste)
  qr: { width: 176, height: 176, display: 'block', padding: space.sm, borderRadius: 8, backgroundColor: '#ffffff', border: `1px solid ${colors.border}` },
  steps: { margin: 0, paddingLeft: space.lg, display: 'flex', flexDirection: 'column', gap: space.xs, fontSize: 14, lineHeight: 1.45 },
  codeLabel: { fontSize: 13, fontWeight: 600, color: colors.textMuted },
  code: { fontFamily: fonts.mono, fontSize: 26, fontWeight: 700, letterSpacing: '0.08em', fontVariantNumeric: 'tabular-nums', userSelect: 'all' },
});

const fmtCode = (c: string) => (c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c);
const LABEL: Record<string, { tone: 'ok' | 'warn' | 'err'; text: string }> = {
  connected: { tone: 'ok', text: 'conectado' },
  pending: { tone: 'warn', text: 'aguardando conexão' },
  disconnected: { tone: 'err', text: 'desconectado' },
};

/** Estado e pareamento do chip da empresa (Integrações › WhatsApp da empresa). */
export function WaNumberPairing({ clientId }: { clientId: string }) {
  const [st, setSt] = useState<WaNumberStatus | null>(null);
  const [pairing, setPairing] = useState<WhatsappPairing | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api.waNumber(clientId);
      setSt(r);
      if (r.status === 'connected') setPairing(null);
    } catch {
      /* mantém o último estado */
    }
  }, [clientId]);

  useEffect(() => {
    void load();
  }, [load]);

  // aguardando: confere a conexão a cada 3 s e renova o QR a cada 15 s
  useEffect(() => {
    if (!pairing) return;
    const a = setInterval(() => void load(), 3000);
    const b = setInterval(async () => {
      try {
        const r = await api.waNumberQr(clientId);
        if (r.qr) setPairing((p) => (p ? { ...p, qr: r.qr } : p));
      } catch {
        /* o código continua valendo */
      }
    }, 15000);
    return () => {
      clearInterval(a);
      clearInterval(b);
    };
  }, [pairing, clientId, load]);

  async function pair() {
    setBusy(true);
    setErr(null);
    try {
      setPairing(await api.waNumberPair(clientId));
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível pedir o código. Tente de novo.');
    } finally {
      setBusy(false);
    }
  }

  if (!st?.phone) return null;
  const label = st.status ? LABEL[st.status] : null;

  return (
    <div {...stylex.props(s.wrap)}>
      <div {...stylex.props(s.row)}>
        {label ? <Status tone={label.tone}>{label.text}</Status> : <Status tone="warn">não conectado</Status>}
        <Button onClick={pair} disabled={busy}>
          {busy ? 'Pedindo código…' : st.status === 'connected' ? 'Reconectar número' : 'Conectar número'}
        </Button>
      </div>
      {st.sharedWith.length > 0 && (
        <span {...stylex.props(s.muted)}>Este chip também atende: {st.sharedWith.join(', ')}.</span>
      )}
      {pairing && (pairing.pairingCode || pairing.qr) && (
        <div {...stylex.props(s.pair)}>
          {pairing.qr && <img src={pairing.qr} alt="QR para conectar o número da empresa" {...stylex.props(s.qr)} />}
          <div>
            <ol {...stylex.props(s.steps)}>
              <li>No celular do chip da empresa, abra o WhatsApp › <strong>Aparelhos conectados</strong> › <strong>Conectar aparelho</strong>.</li>
              <li>{pairing.qr ? 'Aponte a câmera para o QR.' : 'Toque em Conectar com número de telefone e digite o código.'}</li>
              <li>Esta tela muda sozinha quando conectar.</li>
            </ol>
            {pairing.pairingCode && (
              <p>
                <span {...stylex.props(s.codeLabel)}>Código de pareamento </span>
                <span {...stylex.props(s.code)}>{fmtCode(pairing.pairingCode)}</span>
              </p>
            )}
          </div>
        </div>
      )}
      {err && <Alert kind="err">{err}</Alert>}
    </div>
  );
}
