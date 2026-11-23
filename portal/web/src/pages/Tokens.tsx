import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { space, colors } from '../tokens.stylex';
import {
  api,
  ApiError,
  type AgentTokenPublic,
  type CreatedToken,
  type MyClient,
} from '../api';
import { Button, Input, Field, Card, Alert, Badge, Scroll, EnvBadge, ConfirmDialog, ui } from '../ui';

const s = stylex.create({
  grid: { display: 'grid', gap: space.lg },
  secretBox: {
    backgroundColor: colors.surfaceAlt,
    border: `1px dashed ${colors.border}`,
    borderRadius: 8,
    padding: space.md,
    display: 'flex',
    flexDirection: 'column',
    gap: space.sm,
  },
});

export function Tokens() {
  const [tokens, setTokens] = useState<AgentTokenPublic[]>([]);
  const [clients, setClients] = useState<MyClient[]>([]);
  const [name, setName] = useState('');
  const [days, setDays] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const [t, c] = await Promise.all([api.listTokens(), api.myClients()]);
      setTokens(t);
      setClients(c);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao carregar');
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
        '# Configure seu agente (Codex / Claude / Cursor / Antigravity):',
        'SANKHYA_MCP_URL=https://<host-do-mcp>/mcp',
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
              <Field label="Nome (ex.: codex-notebook)">
                <Input value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
            </div>
            <Field label="Expira em (dias, opcional)">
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
              Escopo (opcional) — sem seleção, o token vale para todos os clientes concedidos:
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
            <div {...stylex.props(s.secretBox)}>
              <Alert kind="ok">
                Copie agora — o token só é exibido <strong>uma vez</strong>.
              </Alert>
              <code {...stylex.props(ui.mono)}>{created.plaintext}</code>
              <div {...stylex.props(ui.row)}>
                <Button onClick={() => navigator.clipboard?.writeText(created.plaintext)}>
                  Copiar token
                </Button>
                <Button onClick={() => navigator.clipboard?.writeText(snippet)}>
                  Copiar snippet de config
                </Button>
                <Button variant="ghost" onClick={() => setCreated(null)}>
                  Ocultar
                </Button>
              </div>
            </div>
          )}
        </div>
      </Card>

      <Card>
        <Scroll>
        <table {...stylex.props(ui.table)}>
          <thead>
            <tr>
              <th {...stylex.props(ui.th)}>Nome</th>
              <th {...stylex.props(ui.th)}>Escopo</th>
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
                <td {...stylex.props(ui.td)}>
                  {t.clientIds ? `${t.clientIds.length} cliente(s)` : 'todos'}
                </td>
                <td {...stylex.props(ui.td)}>
                  {t.expiresAt ? new Date(t.expiresAt).toLocaleDateString() : '—'}
                </td>
                <td {...stylex.props(ui.td)}>
                  {t.lastUsedAt ? new Date(t.lastUsedAt).toLocaleString() : 'nunca'}
                </td>
                <td {...stylex.props(ui.td)}>
                  {t.active ? <Badge tone="ok">ativo</Badge> : <Badge tone="warn">revogado</Badge>}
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
                  <span {...stylex.props(ui.muted)}>Nenhum token ainda.</span>
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </Scroll>
      </Card>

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
