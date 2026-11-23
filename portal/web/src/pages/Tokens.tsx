import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { space } from '../tokens.stylex';
import {
  api,
  ApiError,
  type AgentTokenPublic,
  type CreatedToken,
  type MyClient,
} from '../api';
import {
  Button,
  Input,
  Field,
  Card,
  Alert,
  Badge,
  Scroll,
  EnvBadge,
  ConfirmDialog,
  CopyButton,
  SecretOnce,
  ui,
} from '../ui';
import { MCP_URL } from '../connect';
import { envLabel } from '../env';
import { useLeaveGuard } from '../leave-guard';

const s = stylex.create({
  grid: { display: 'grid', gap: space.lg, gridTemplateColumns: 'minmax(0, 1fr)' },
});

export function Tokens() {
  const [tokens, setTokens] = useState<AgentTokenPublic[]>([]);
  const [clients, setClients] = useState<MyClient[]>([]);
  const [name, setName] = useState('');
  const [days, setDays] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const [copied, setCopied] = useState(false);

  // Nomes, não contagem: "Social (Produção), RM (Homologação)".
  function scopeLabel(ids: string[] | null): string {
    if (!ids) return 'Todos os meus clientes';
    const names = ids.map((id) => {
      const c = clients.find((x) => x.id === id);
      return c ? `${c.name} (${envLabel(c.environment)})` : 'cliente sem acesso';
    });
    return names.join(', ');
  }
  const [confirmHide, setConfirmHide] = useState(false);
  useLeaveGuard(
    !!created && !copied,
    'O token gerado ainda não foi copiado e não aparece de novo. Sair mesmo assim?',
  );
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [loaded, setLoaded] = useState(false);
  async function load() {
    try {
      const [t, c] = await Promise.all([api.listTokens(), api.myClients()]);
      setTokens(t);
      setClients(c);
      setLoaded(true);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível carregar seus tokens.');
    }
  }
  useEffect(() => {
    load();
  }, []);

  function toggle(id: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  async function create() {
    setErr(null);
    setBusy(true);
    try {
      const dto: { name: string; clientIds?: string[]; expiresInDays?: number } = {
        name: name.trim() || 'token',
      };
      if (picked.size > 0) dto.clientIds = [...picked];
      const d = Number(days);
      if (d > 0) dto.expiresInDays = d;
      const res = await api.createTokenForMe(dto);
      setCreated(res);
      setCopied(false);
      setName('');
      setDays('');
      setPicked(new Set());
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao criar token');
    } finally {
      setBusy(false);
    }
  }

  const [revoking, setRevoking] = useState<{ id: string; name: string } | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);

  async function revoke() {
    if (!revoking) return;
    setRevokeBusy(true);
    try {
      await api.revokeToken(revoking.id);
      setRevoking(null);
      await load();
    } catch (e) {
      setRevoking(null);
      setErr(e instanceof ApiError ? e.message : 'Falha ao revogar');
    } finally {
      setRevokeBusy(false);
    }
  }

  const snippet = created
    ? [
        '# Endereço e token do MCP. O formato exato de cada agente está na aba Conectar.',
        `SANKHYA_MCP_URL=${MCP_URL}`,
        `SANKHYA_MCP_TOKEN=${created.plaintext}`,
      ].join('\n')
    : '';

  return (
    <div {...stylex.props(s.grid)}>
      <h2 {...stylex.props(ui.h2)}>Meus tokens de agente</h2>
      {err && <Alert kind="err">{err}</Alert>}

      <Card>
        <div {...stylex.props(ui.stack)}>
          <strong>Gerar novo token</strong>
          <div {...stylex.props(ui.rowWrap)}>
            <div {...stylex.props(ui.grow)}>
              <Field label="Nome do token">
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="ex.: Codex do notebook"
                  maxLength={60}
                />
              </Field>
            </div>
            <Field label="Validade em dias (opcional)">
              <Input
                type="number"
                min={1}
                value={days}
                onChange={(e) => setDays(e.target.value)}
              />
            </Field>
          </div>

          <div>
            <span {...stylex.props(ui.muted)}>
              Clientes que o token alcança. Sem marcar nenhum, vale para todos os seus clientes,
              inclusive os concedidos depois, e o agente escolhe o cliente em cada sessão.
            </span>
            <div {...stylex.props(ui.rowWrap)} style={{ marginTop: 8 }}>
              {clients.length === 0 && (
                <span {...stylex.props(ui.muted)}>Nenhum cliente concedido a você ainda.</span>
              )}
              {clients.map((c) => (
                <label key={c.id} {...stylex.props(ui.row)}>
                  <input
                    type="checkbox"
                    checked={picked.has(c.id)}
                    onChange={() => toggle(c.id)}
                  />
                  <span>
                    {c.name} <EnvBadge environment={c.environment} />
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div {...stylex.props(ui.row)}>
            <Button variant="primary" onClick={create} disabled={busy}>
              {busy ? 'Gerando…' : 'Gerar token'}
            </Button>
          </div>

          {created && (
            <SecretOnce
              value={created.plaintext}
              noun="o token"
              copied={copied}
              onCopied={() => setCopied(true)}
            >
              <CopyButton
                value={snippet}
                label="Copiar URL + token"
                onCopied={() => setCopied(true)}
              />
              <Button
                variant="ghost"
                onClick={() => (copied ? setCreated(null) : setConfirmHide(true))}
              >
                Ocultar
              </Button>
            </SecretOnce>
          )}
        </div>
      </Card>

      <Card>
        <Scroll>
        <table {...stylex.props(ui.table)}>
          <thead>
            <tr>
              <th {...stylex.props(ui.th)}>Nome</th>
              <th {...stylex.props(ui.th)}>Alcança</th>
              <th {...stylex.props(ui.th)}>Validade</th>
              <th {...stylex.props(ui.th)}>Último uso</th>
              <th {...stylex.props(ui.th)}>Estado</th>
              <th {...stylex.props(ui.th)} />
            </tr>
          </thead>
          <tbody>
            {tokens.map((t) => (
              <tr key={t.id}>
                <td {...stylex.props(ui.td)}>{t.name}</td>
                <td {...stylex.props(ui.td)}>{scopeLabel(t.clientIds)}</td>
                <td {...stylex.props(ui.td)}>
                  {t.expiresAt ? new Date(t.expiresAt).toLocaleDateString('pt-BR') : 'sem validade'}
                </td>
                <td {...stylex.props(ui.td)}>
                  {t.lastUsedAt ? new Date(t.lastUsedAt).toLocaleString('pt-BR') : 'nunca usado'}
                </td>
                <td {...stylex.props(ui.td)}>
                  {t.active ? <Badge tone="ok">ativo</Badge> : <Badge tone="off">revogado</Badge>}
                </td>
                <td {...stylex.props(ui.td)}>
                  {t.active && (
                    <Button variant="danger" onClick={() => setRevoking({ id: t.id, name: t.name })}>
                      Revogar
                    </Button>
                  )}
                </td>
              </tr>
            ))}
            {tokens.length === 0 && (
              <tr>
                <td {...stylex.props(ui.td)} colSpan={6}>
                  <span {...stylex.props(ui.muted)}>
                    {loaded
                      ? 'Nenhum token ainda. Gere um acima ou pela tela Conectar.'
                      : 'Carregando seus tokens…'}
                  </span>
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </Scroll>
      </Card>

      <ConfirmDialog
        open={confirmHide}
        tone="danger"
        title="Ocultar sem copiar o token?"
        confirmLabel="Ocultar token"
        onConfirm={() => {
          setConfirmHide(false);
          setCreated(null);
        }}
        onCancel={() => setConfirmHide(false)}
      >
        <span>
          O token continua ativo, mas não aparece de novo. Se não guardou, revogue-o na lista abaixo e
          gere outro.
        </span>
      </ConfirmDialog>

      <ConfirmDialog
        open={revoking !== null}
        tone="danger"
        title={revoking ? `Revogar o token “${revoking.name}”?` : 'Revogar token?'}
        confirmLabel="Revogar token"
        busy={revokeBusy}
        onConfirm={revoke}
        onCancel={() => setRevoking(null)}
      >
        <span>Os agentes configurados com este token perdem o acesso. Não dá para desfazer.</span>
      </ConfirmDialog>
    </div>
  );
}
