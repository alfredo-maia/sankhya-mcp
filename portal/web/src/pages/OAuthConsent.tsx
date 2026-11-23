import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, type MyClient, type OAuthPending } from '../api';
import { Button, Card, Alert, EnvBadge, AccessBadge, ConfirmDialog, ui } from '../ui';
import { isProductionEnv } from '../env';

const s = stylex.create({
  center: {
    minHeight: '100vh',
    display: 'grid',
    placeItems: 'center',
    padding: space.lg,
  },
  box: { width: '100%', maxWidth: 560 },
  title: { fontSize: 20, fontWeight: 800, margin: 0 },
  connector: { fontWeight: 700, color: colors.text },
  set: { border: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: space.sm },
  legend: { padding: 0, marginBottom: space.sm, fontSize: 14, fontWeight: 700 },
  opt: {
    display: 'flex',
    gap: space.sm,
    alignItems: 'flex-start',
    padding: space.md,
    borderRadius: 8,
    border: `1px solid ${colors.borderStrong}`,
    cursor: 'pointer',
  },
  optOn: { borderColor: colors.focus, boxShadow: `inset 0 0 0 1px ${colors.focus}`, backgroundColor: colors.surfaceAlt },
  optText: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 14 },
  actions: { display: 'flex', gap: space.sm, justifyContent: 'space-between', flexWrap: 'wrap' },
});

const ALL = '__ALL__';

export function OAuthConsent({ requestId }: { requestId: string }) {
  const [pending, setPending] = useState<OAuthPending | null>(null);
  const [clients, setClients] = useState<MyClient[]>([]);
  const [clientId, setClientId] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmProd, setConfirmProd] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [p, c] = await Promise.all([api.oauthPending(requestId), api.myClients()]);
        // admin recebe também clientes inativos: só os ativos conectam
        const live = c.filter((x) => x.active !== false);
        setPending(p);
        setClients(live);
        // sem escolha prévia quando há mais de um: a pessoa decide o alcance
        if (live.length === 1) setClientId(live[0].id);
      } catch (e) {
        setErr(e instanceof ApiError ? e.message : 'Pedido de autorização inválido ou expirado.');
      }
    })();
  }, [requestId]);

  const allSelected = clientId === ALL;
  const writeAll = clients.filter((c) => c.access === 'write');
  const writeProdAll = writeAll.filter((c) => isProductionEnv(c.environment));
  const chosen = clients.find((c) => c.id === clientId);
  // a concessão é a única trava de escrita: confirmar quando o conector
  // passa a poder gravar em produção (mesma regra do Conectar)
  const reachWriteProd = allSelected
    ? writeProdAll
    : chosen && chosen.access === 'write' && isProductionEnv(chosen.environment)
      ? [chosen]
      : [];

  function requestApprove() {
    if (reachWriteProd.length > 0) setConfirmProd(true);
    else decide(true);
  }

  async function decide(approve: boolean) {
    setConfirmProd(false);
    setErr(null);
    setBusy(true);
    try {
      const { redirectTo } = await api.oauthDecision(
        requestId,
        approve && !allSelected ? clientId : '',
        approve,
        approve && allSelected,
      );
      window.location.href = redirectTo;
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível concluir a autorização.');
      setBusy(false);
    }
  }

  return (
    <div {...stylex.props(s.center)}>
      <div {...stylex.props(s.box)}>
        <Card>
          <div {...stylex.props(ui.stack)}>
            <h2 {...stylex.props(s.title)}>Autorizar conexão</h2>

            {err && <Alert kind="err">{err}</Alert>}

            {pending && (
              <>
                <span>
                  O conector <span {...stylex.props(s.connector)}>{pending.clientName}</span> quer
                  acessar o Sankhya MCP em seu nome.
                </span>

                {clients.length === 0 ? (
                  <Alert kind="err">
                    Você não tem nenhum cliente liberado. Peça a quem administra o portal para
                    conceder acesso antes de autorizar.
                  </Alert>
                ) : (
                  <fieldset {...stylex.props(s.set)}>
                    <legend {...stylex.props(s.legend)}>Qual cliente este conector pode usar?</legend>
                    {clients.map((c) => (
                      <label key={c.id} {...stylex.props(s.opt, clientId === c.id && s.optOn)}>
                        <input
                          type="radio"
                          name="oauth-client"
                          checked={clientId === c.id}
                          onChange={() => setClientId(c.id)}
                        />
                        <span {...stylex.props(s.optText)}>
                          <span {...stylex.props(ui.rowWrap)}>
                            <strong>{c.name}</strong>
                            <EnvBadge environment={c.environment} />
                            <AccessBadge access={c.access} />
                          </span>
                        </span>
                      </label>
                    ))}
                    {clients.length > 1 && (
                      <label {...stylex.props(s.opt, allSelected && s.optOn)}>
                        <input
                          type="radio"
                          name="oauth-client"
                          checked={allSelected}
                          onChange={() => setClientId(ALL)}
                        />
                        <span {...stylex.props(s.optText)}>
                          <strong>Todos os meus clientes ({clients.length})</strong>
                          <span {...stylex.props(ui.muted)}>
                            O cliente é escolhido em cada sessão, e o MCP não grava sem um cliente
                            escolhido. Vale também para clientes concedidos depois.{' '}
                            {writeAll.length === 0
                              ? 'Só leitura em todos.'
                              : `Escrita em ${writeAll.length} ${writeAll.length === 1 ? 'cliente' : 'clientes'}${
                                  writeProdAll.length > 0 ? `, ${writeProdAll.length} de produção` : ''
                                }.`}
                          </span>
                        </span>
                      </label>
                    )}
                    <span {...stylex.props(ui.muted)}>
                      Leitura ou escrita segue a sua concessão em cada cliente.
                    </span>
                  </fieldset>
                )}

                <div {...stylex.props(s.actions)}>
                  <Button variant="ghost" onClick={() => decide(false)} disabled={busy}>
                    Negar acesso
                  </Button>
                  <Button
                    variant="primary"
                    onClick={requestApprove}
                    disabled={busy || clients.length === 0 || !clientId}
                  >
                    {busy ? 'Autorizando…' : clientId ? 'Autorizar' : 'Escolha um cliente'}
                  </Button>
                </div>
              </>
            )}

            {!pending && !err && <span {...stylex.props(ui.muted)}>Carregando…</span>}
          </div>
        </Card>
      </div>

      <ConfirmDialog
        open={confirmProd}
        tone="prod"
        title="Autorizar escrita em produção?"
        confirmLabel="Autorizar com escrita"
        busy={busy}
        onConfirm={() => decide(true)}
        onCancel={() => setConfirmProd(false)}
      >
        <span>
          O conector <strong>{pending?.clientName}</strong> poderá gravar no ERP de{' '}
          <strong>{reachWriteProd.map((c) => c.name).join(', ')}</strong> (produção): subir JARs,
          alterar botões, eventos e campos.
        </span>
        <Alert kind="warn">
          Não há outra trava além da sua concessão de escrita. O portal registra os acessos do
          conector, não as gravações no ERP.
        </Alert>
      </ConfirmDialog>
    </div>
  );
}
