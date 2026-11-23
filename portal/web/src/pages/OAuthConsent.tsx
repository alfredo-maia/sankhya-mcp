import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, type MyClient, type OAuthPending } from '../api';
import { Button, Card, Alert, Badge, EnvBadge, AccessBadge, ui } from '../ui';
import { envLabel, isProductionEnv } from '../env';

const s = stylex.create({
  center: {
    minHeight: '100vh',
    display: 'grid',
    placeItems: 'center',
    padding: space.lg,
  },
  box: { width: '100%', maxWidth: 520 },
  topline: {
    height: 3,
    borderTopLeftRadius: space.radius,
    borderTopRightRadius: space.radius,
    background: `linear-gradient(90deg, ${colors.primary}, ${colors.success})`,
  },
  title: { fontSize: 20, fontWeight: 800, margin: 0 },
  connector: {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontWeight: 700,
    color: colors.primary,
  },
  select: {
    width: '100%',
    boxSizing: 'border-box',
    border: `1px solid ${colors.border}`,
    borderRadius: 8,
    padding: `${space.sm} ${space.md}`,
    fontSize: 14,
    backgroundColor: colors.surface,
    color: colors.text,
  },
  actions: { display: 'flex', gap: space.sm, justifyContent: 'flex-end' },
});

export function OAuthConsent({ requestId }: { requestId: string }) {
  const [pending, setPending] = useState<OAuthPending | null>(null);
  const [clients, setClients] = useState<MyClient[]>([]);
  const [clientId, setClientId] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [p, c] = await Promise.all([
          api.oauthPending(requestId),
          api.myClients(),
        ]);
        setPending(p);
        setClients(c);
        if (c.length > 0) setClientId(c[0].id);
      } catch (e) {
        setErr(
          e instanceof ApiError
            ? e.message
            : 'Pedido de autorização inválido ou expirado.',
        );
      }
    })();
  }, [requestId]);

  const ALL = '__ALL__';
  const allSelected = clientId === ALL;
  const chosen = clients.find((c) => c.id === clientId);
  const prodCount = clients.filter((c) => isProductionEnv(c.environment)).length;

  async function decide(approve: boolean) {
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
      setErr(e instanceof ApiError ? e.message : 'Falha ao concluir a autorização');
      setBusy(false);
    }
  }

  return (
    <div {...stylex.props(s.center)}>
      <div {...stylex.props(s.box)}>
        <div {...stylex.props(s.topline)} />
        <Card>
          <div {...stylex.props(ui.stack)}>
            <h2 {...stylex.props(s.title)}>Autorizar conexão</h2>

            {err && <Alert kind="err">{err}</Alert>}

            {pending && (
              <>
                <span>
                  O conector{' '}
                  <span {...stylex.props(s.connector)}>{pending.clientName}</span>{' '}
                  quer acessar o MCP Sankhya em seu nome.
                </span>

                {clients.length === 0 ? (
                  <Alert kind="err">
                    Você não tem nenhum cliente liberado. Peça a um admin para
                    conceder acesso antes de autorizar.
                  </Alert>
                ) : (
                  <>
                    <span {...stylex.props(ui.muted)}>
                      Escolha o cliente/ambiente que este conector poderá usar:
                    </span>
                    <select
                      value={clientId}
                      onChange={(e) => setClientId(e.target.value)}
                      {...stylex.props(s.select)}
                    >
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} · {isProductionEnv(c.environment) ? 'PRODUÇÃO' : envLabel(c.environment)} · {c.access === 'write' ? 'escrita' : 'só leitura'}
                        </option>
                      ))}
                      {clients.length > 1 && (
                        <option value={ALL}>
                          Todos os meus clientes (escolher na sessão)
                        </option>
                      )}
                    </select>
                    {allSelected ? (
                      <Alert kind="warn">
                        O conector poderá acessar <b>todos</b> os clientes que você
                        tem concessão; o cliente-alvo é escolhido na sessão
                        (selecionar_cliente) e toda escrita exige confirmar o alvo.
                        Cobre: {clients.map((c) => c.name).join(', ')}.
                        {prodCount > 0 && (
                          <>
                            {' '}
                            <b>
                              {prodCount === 1
                                ? '1 deles é de produção.'
                                : `${prodCount} deles são de produção.`}
                            </b>
                          </>
                        )}
                      </Alert>
                    ) : (
                      <>
                        {chosen && (
                          <span {...stylex.props(ui.rowWrap)}>
                            <strong>{chosen.name}</strong>
                            <EnvBadge environment={chosen.environment} />
                            <AccessBadge access={chosen.access} />
                          </span>
                        )}
                        <span {...stylex.props(ui.muted)}>
                          O acesso de leitura/escrita segue a sua concessão vigente
                          para esse cliente. <Badge>escopo: {pending.scope}</Badge>
                        </span>
                      </>
                    )}
                  </>
                )}

                <div {...stylex.props(s.actions)}>
                  <Button variant="ghost" onClick={() => decide(false)} disabled={busy}>
                    Negar
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => decide(true)}
                    disabled={busy || clients.length === 0 || !clientId}
                  >
                    {busy ? 'Autorizando…' : 'Autorizar'}
                  </Button>
                </div>
              </>
            )}

            {!pending && !err && <span {...stylex.props(ui.muted)}>Carregando…</span>}
          </div>
        </Card>
      </div>
    </div>
  );
}
