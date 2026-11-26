import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, type MyClient, type OAuthPending } from '../api';
import { Button, Alert, EnvBadge, AccessBadge, ConfirmDialog, Hint, ui } from '../ui';
import { isProductionEnv } from '../env';
import { useAuth } from '../auth';
import { DmMark } from '../brand';
import { inkTheme } from './Login';

const PHONE = '@media (max-width: 480px)';

const s = stylex.create({
  center: {
    minHeight: '100vh',
    display: 'grid',
    placeItems: 'center',
    padding: { default: space.lg, [PHONE]: space.md },
    boxSizing: 'border-box',
    backgroundColor: colors.bg,
  },
  box: { width: '100%', maxWidth: 560 },
  // o mesmo cartão grafite do login (tokens escuros dentro, `authCard` por fora)
  card: {
    boxSizing: 'border-box',
    backgroundColor: colors.authCard,
    color: colors.text,
    border: `1px solid ${colors.authCardBorder}`,
    borderRadius: 12,
    padding: { default: '28px 32px 32px', [PHONE]: '20px 20px 24px' },
    // rádios nativos no tom escuro, também com a página clara
    colorScheme: 'dark',
  },
  title: { fontSize: 22, fontWeight: 700, margin: 0, letterSpacing: '-0.01em', lineHeight: 1.3 },
  brandRow: { display: 'flex', alignItems: 'center', gap: space.sm, fontSize: 14, fontWeight: 700 },
  brandBy: { fontWeight: 500, color: colors.textMuted },
  // desativado pelo rádio e pela linha de ajuda; o rótulo segue legível (muted)
  optOff: { cursor: 'not-allowed', color: colors.textMuted, borderColor: colors.border },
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
  optOn: { borderColor: colors.focus, boxShadow: `inset 0 0 0 1px ${colors.focus}`, backgroundColor: colors.primaryBg },
  optText: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 14 },
  // autorizar vem primeiro no DOM; no desktop fica à direita, no celular em cima
  actions: {
    display: 'flex',
    flexDirection: { default: 'row-reverse', [PHONE]: 'column' },
    alignItems: { default: 'center', [PHONE]: 'stretch' },
    gap: space.sm,
    justifyContent: 'space-between',
    flexWrap: 'wrap',
  },
  who: { fontSize: 13, color: colors.textMuted },
  switchBtn: {
    appearance: 'none',
    border: 'none',
    padding: 0,
    background: 'none',
    color: colors.primary,
    textDecoration: 'underline',
    cursor: 'pointer',
    fontSize: 13,
    borderRadius: 4,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
  },
});

const ALL = '__ALL__';

export function OAuthConsent({ requestId }: { requestId: string }) {
  const [pending, setPending] = useState<OAuthPending | null>(null);
  const [clients, setClients] = useState<MyClient[]>([]);
  const [clientId, setClientId] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmProd, setConfirmProd] = useState(false);
  // nível do conector: null = padrão (só leitura quando alcança escrita em produção)
  const [accessChoice, setAccessChoice] = useState<'read' | 'write' | null>(null);
  const { user, logout } = useAuth();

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
  // selo de acesso por cliente só quando os níveis variam (mesma regra do Conectar)
  const mixedAccess = new Set(clients.map((c) => c.access)).size > 1;
  const writeAll = clients.filter((c) => c.access === 'write');
  const writeProdAll = writeAll.filter((c) => isProductionEnv(c.environment));
  const chosen = clients.find((c) => c.id === clientId);
  // a concessão é a única trava de escrita: confirmar quando o conector
  // passa a poder gravar em produção (mesma regra do Conectar)
  const reachWrite = allSelected ? writeAll : chosen && chosen.access === 'write' ? [chosen] : [];
  const reachWriteProd = reachWrite.filter((c) => isProductionEnv(c.environment));
  // o conector pode ficar abaixo da concessão (só leitura); padrão seguro em produção
  const connAccess: 'read' | 'write' =
    reachWrite.length === 0 ? 'read' : accessChoice ?? (reachWriteProd.length > 0 ? 'read' : 'write');

  function requestApprove() {
    if (connAccess === 'write' && reachWriteProd.length > 0) setConfirmProd(true);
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
        connAccess,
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
        <div {...stylex.props(inkTheme, s.card)} data-surface="ink">
          <div {...stylex.props(ui.stack)}>
            <div {...stylex.props(s.brandRow)}>
              <DmMark size={28} />
              <span>
                Sankhya MCP <span {...stylex.props(s.brandBy)}>· DM Tech</span>
              </span>
            </div>
            <h1 {...stylex.props(s.title)}>
              {pending ? `${pending.clientName} quer acessar o Sankhya em seu nome` : 'Autorizar conexão'}
            </h1>
            {user && (
              <span {...stylex.props(s.who)}>
                Entrou como <strong>{user.username}</strong>.{' '}
                <button type="button" onClick={logout} {...stylex.props(s.switchBtn)}>
                  Não é você? Sair
                </button>
              </span>
            )}

            {err && <Alert kind="err">{err}</Alert>}

            {pending && (
              <>
                <span {...stylex.props(ui.muted)}>
                  Escolha o cliente e o que o conector{' '}
                  <span {...stylex.props(s.connector)}>{pending.clientName}</span> pode fazer. Dá
                  para revogar depois em Meus tokens.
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
                            {mixedAccess && <AccessBadge access={c.access} />}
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
                  </fieldset>
                )}

                {writeAll.length > 0 && (
                  <fieldset {...stylex.props(s.set)}>
                    <legend {...stylex.props(s.legend)}>O que o conector pode fazer?</legend>
                    <label {...stylex.props(s.opt, connAccess === 'read' && s.optOn)}>
                      <input
                        type="radio"
                        name="oauth-access"
                        checked={connAccess === 'read'}
                        onChange={() => setAccessChoice('read')}
                      />
                      <span {...stylex.props(s.optText)}>
                        <strong>Só leitura{reachWriteProd.length > 0 ? ' (recomendado)' : ''}</strong>
                        <span {...stylex.props(ui.muted)}>
                          Consulta dicionário, telas e dados. Não grava, mesmo onde você tem escrita.
                        </span>
                      </span>
                    </label>
                    <label
                      {...stylex.props(
                        s.opt,
                        connAccess === 'write' && s.optOn,
                        reachWrite.length === 0 && s.optOff,
                      )}
                    >
                      <input
                        type="radio"
                        name="oauth-access"
                        checked={connAccess === 'write'}
                        disabled={reachWrite.length === 0}
                        onChange={() => setAccessChoice('write')}
                      />
                      <span {...stylex.props(s.optText)}>
                        <span {...stylex.props(ui.rowWrap)}>
                          <strong>Leitura e escrita</strong>
                          <AccessBadge access="write" />
                        </span>
                        <span {...stylex.props(ui.muted)}>
                          {!clientId
                            ? 'Escolha o cliente primeiro.'
                            : reachWrite.length === 0
                              ? 'Você só tem leitura neste cliente.'
                              : 'Grava onde você tem escrita'}
                          {reachWrite.length === 0
                            ? ''
                            : reachWriteProd.length > 0
                            ? `, inclusive em produção (${reachWriteProd.map((c) => c.name).join(', ')}).`
                            : '.'}
                        </span>
                      </span>
                    </label>
                  </fieldset>
                )}

                {clients.length > 0 && !clientId && (
                  <Hint id="oauth-hint" text="Escolha um cliente acima para autorizar." />
                )}
                <div {...stylex.props(s.actions)}>
                  <Button
                    variant="primary"
                    onClick={requestApprove}
                    disabled={busy || clients.length === 0 || !clientId}
                    aria-describedby={clients.length > 0 && !clientId ? 'oauth-hint' : undefined}
                  >
                    {busy
                      ? 'Autorizando…'
                      : !clientId
                        ? 'Autorizar'
                        : `Autorizar ${connAccess === 'write' ? 'escrita' : 'leitura'} em ${
                            allSelected ? 'todos' : chosen?.name ?? 'cliente'
                          }`}
                  </Button>
                  <Button variant="ghost" onClick={() => decide(false)} disabled={busy}>
                    Negar acesso
                  </Button>
                </div>
              </>
            )}

            {!pending && !err && <span {...stylex.props(ui.muted)}>Carregando…</span>}
          </div>
        </div>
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
