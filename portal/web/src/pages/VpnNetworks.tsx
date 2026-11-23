import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { space } from '../tokens.stylex';
import { api, ApiError, type VpnNetwork, type VpnType } from '../api';
import { Button, Input, Field, Card, Alert, Badge, ConfirmDialog, ui } from '../ui';

const s = stylex.create({
  grid: { display: 'grid', gap: space.lg },
  form2: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
    gap: space.md,
  },
});

const EMPTY = {
  label: '',
  type: 'fortinet-ssl' as VpnType,
  gateway: '',
  subnets: '',
  probeTarget: '',
  notes: '',
};

function statusTone(st?: string): 'ok' | 'warn' | undefined {
  if (st === 'up') return 'ok';
  if (st === 'down') return 'warn';
  return undefined;
}

export function VpnNetworks() {
  const [nets, setNets] = useState<VpnNetwork[]>([]);
  const [form, setForm] = useState({ ...EMPTY });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      setNets(await api.listVpn());
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao carregar redes VPN');
    }
  }
  useEffect(() => {
    load();
  }, []);

  function set<K extends keyof typeof form>(k: K, v: (typeof form)[K]) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  async function create() {
    setErr(null);
    setBusy(true);
    try {
      const subnets = form.subnets
        .split(/[\s,]+/)
        .map((x) => x.trim())
        .filter(Boolean);
      const dto: Record<string, unknown> = {
        label: form.label.trim(),
        type: form.type,
        gateway: form.gateway.trim(),
        subnets,
      };
      if (form.probeTarget.trim()) dto.probeTarget = form.probeTarget.trim();
      if (form.notes.trim()) dto.notes = form.notes.trim();
      await api.createVpn(dto);
      setForm({ ...EMPTY });
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao criar rede VPN');
    } finally {
      setBusy(false);
    }
  }

  const [removing, setRemoving] = useState<VpnNetwork | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  async function remove() {
    if (!removing) return;
    setRemoveBusy(true);
    try {
      await api.deleteVpn(removing.id);
      setRemoving(null);
      await load();
    } catch (e) {
      setRemoving(null);
      setErr(e instanceof ApiError ? e.message : 'Falha ao excluir');
    } finally {
      setRemoveBusy(false);
    }
  }

  return (
    <div {...stylex.props(s.grid)}>
      <h2 {...stylex.props(ui.h2)}>Redes VPN</h2>
      <Card>
        <div {...stylex.props(ui.stack)}>
          <span {...stylex.props(ui.muted)}>
            Rede é por túnel (não por cliente): vários ambientes de um mesmo site
            compartilham a mesma VPN. A credencial do túnel fica no{' '}
            <span {...stylex.props(ui.mono)}>env_file</span> do sidecar
            openfortivpn no deploy — nunca aqui. O status é aferido por conexão
            TCP ao <span {...stylex.props(ui.mono)}>probeTarget</span>.
          </span>
          <div {...stylex.props(s.form2)}>
            <Field label="Rótulo (ex.: social-lan)">
              <Input value={form.label} onChange={(e) => set('label', e.target.value)} />
            </Field>
            <Field label="Tipo">
              <select
                value={form.type}
                onChange={(e) => set('type', e.target.value as VpnType)}
                {...stylex.props(ui.input)}
              >
                <option value="fortinet-ssl">FortiGate SSL-VPN</option>
                <option value="ipsec">IPsec</option>
              </select>
            </Field>
            <Field label="Gateway (host:porta público)">
              <Input
                placeholder="vpn.cliente.com:443"
                value={form.gateway}
                onChange={(e) => set('gateway', e.target.value)}
              />
            </Field>
            <Field label="Subnets LAN (CIDR, vírgula)">
              <Input
                placeholder="192.168.100.0/24"
                value={form.subnets}
                onChange={(e) => set('subnets', e.target.value)}
              />
            </Field>
            <Field label="Probe (host:porta na LAN)">
              <Input
                placeholder="192.168.100.92:8180"
                value={form.probeTarget}
                onChange={(e) => set('probeTarget', e.target.value)}
              />
            </Field>
            <Field label="Observações">
              <Input value={form.notes} onChange={(e) => set('notes', e.target.value)} />
            </Field>
          </div>
          {err && <Alert kind="err">{err}</Alert>}
          <div {...stylex.props(ui.rowWrap)}>
            <Button onClick={create} disabled={busy || !form.label || !form.gateway || !form.subnets}>
              {busy ? 'Salvando…' : 'Adicionar rede VPN'}
            </Button>
            <Button variant="ghost" onClick={load}>
              Atualizar status
            </Button>
          </div>
        </div>
      </Card>

      {nets.map((n) => (
        <Card key={n.id}>
          <div {...stylex.props(ui.stack)}>
            <div {...stylex.props(ui.rowWrap)}>
              <strong {...stylex.props(ui.grow)}>{n.label}</strong>
              <Badge>{n.type}</Badge>
              <Badge tone={statusTone(n.status)}>túnel: {n.status ?? 'unknown'}</Badge>
              {n.active ? <Badge tone="ok">ativa</Badge> : <Badge tone="warn">inativa</Badge>}
              <Button variant="danger" onClick={() => setRemoving(n)}>
                Excluir
              </Button>
            </div>
            <span {...stylex.props(ui.mono)}>gateway: {n.gateway}</span>
            <span {...stylex.props(ui.muted)}>subnets: {n.subnets.join(', ')}</span>
            {n.probeTarget && (
              <span {...stylex.props(ui.muted)}>probe: {n.probeTarget}</span>
            )}
            {n.notes && <span {...stylex.props(ui.muted)}>{n.notes}</span>}
          </div>
        </Card>
      ))}
      {nets.length === 0 && (
        <Card>
          <span {...stylex.props(ui.muted)}>Nenhuma rede VPN cadastrada.</span>
        </Card>
      )}

      <ConfirmDialog
        open={removing !== null}
        tone="danger"
        title={removing ? `Excluir a rede ${removing.label}?` : 'Excluir rede VPN?'}
        confirmLabel="Excluir rede"
        busy={removeBusy}
        onConfirm={remove}
        onCancel={() => setRemoving(null)}
      >
        <span>
          Clientes vinculados a esta rede ficam sem VPN e o MCP deixa de alcançar ERPs que só
          respondem pela rede interna.
        </span>
      </ConfirmDialog>
    </div>
  );
}
