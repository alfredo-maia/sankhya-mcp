import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, type VpnNetwork, type VpnType } from '../api';
import {
  Button,
  Input,
  Field,
  Card,
  Alert,
  Status,
  ConfirmDialog,
  Drawer,
  PageHeader,
  ui,
  vpnStatus,
} from '../ui';

const s = stylex.create({
  grid: { display: 'grid', gap: space.lg, gridTemplateColumns: 'minmax(0, 1fr)' },
  list: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column' },
  item: {
    display: 'flex',
    flexDirection: 'column',
    gap: space.xs,
    borderBottom: { default: `1px solid ${colors.border}`, ':last-child': 'none' },
    paddingTop: { default: space.md, ':first-child': 0 },
    paddingBottom: { default: space.md, ':last-child': 0 },
  },
  head: { display: 'flex', alignItems: 'center', columnGap: space.md, rowGap: space.xs, flexWrap: 'wrap' },
  name: { fontSize: 15, fontWeight: 700, overflowWrap: 'anywhere' },
  type: { fontSize: 13, color: colors.textMuted },
  spacer: { flex: '1 1 auto' },
  details: { display: 'flex', flexWrap: 'wrap', columnGap: space.lg, rowGap: 2, fontSize: 13, color: colors.textMuted },
  detailVal: { color: colors.text, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' },
  hint: { fontSize: 12.5, color: colors.textMuted, lineHeight: 1.45, fontWeight: 400 },
  footErr: { flexBasis: '100%', fontSize: 13, fontWeight: 600, color: colors.danger },
  empty: { display: 'flex', alignItems: 'baseline', gap: space.sm, flexWrap: 'wrap', fontSize: 14, margin: 0 },
  emptyText: { color: colors.textMuted },
  textAction: { color: colors.primary },
});

const TYPE_LABEL: Record<VpnType, string> = {
  'fortinet-ssl': 'FortiGate SSL-VPN',
  ipsec: 'IPsec',
};

const EMPTY = {
  label: '',
  type: 'fortinet-ssl' as VpnType,
  gateway: '',
  subnets: '',
  probeTarget: '',
  notes: '',
};

export function VpnNetworks() {
  const [nets, setNets] = useState<VpnNetwork[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [form, setForm] = useState({ ...EMPTY });
  const [formOpen, setFormOpen] = useState(false);
  const [tried, setTried] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      setNets(await api.listVpn());
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao carregar redes VPN');
    } finally {
      setLoaded(true);
    }
  }
  useEffect(() => {
    load();
  }, []);

  function set<K extends keyof typeof form>(k: K, v: (typeof form)[K]) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  function openForm() {
    setForm({ ...EMPTY });
    setTried(false);
    setFormErr(null);
    setFormOpen(true);
  }

  const missing = [
    !form.label.trim() && 'Rótulo',
    !form.gateway.trim() && 'Gateway',
    !form.subnets.trim() && 'Sub-redes',
  ].filter(Boolean) as string[];

  async function create() {
    setTried(true);
    if (missing.length > 0) return;
    setFormErr(null);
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
      setFormOpen(false);
      await load();
    } catch (e) {
      setFormErr(e instanceof ApiError ? e.message : 'Falha ao criar rede VPN');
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
      <PageHeader
        title="Redes VPN"
        lede="Uma rede por túnel, não por cliente: vários ambientes do mesmo site usam a mesma VPN. O estado do túnel vem de uma conexão de teste a um endereço da rede do cliente."
        actions={
          <>
            {nets.length > 0 && (
              <Button variant="ghost" onClick={load}>
                Atualizar status
              </Button>
            )}
            <Button variant="primary" onClick={openForm}>
              Adicionar rede VPN
            </Button>
          </>
        }
      />
      {err && <Alert kind="err">{err}</Alert>}

      {loaded && nets.length === 0 && (
        <p {...stylex.props(s.empty)}>
          <span {...stylex.props(s.emptyText)}>Nenhuma rede VPN cadastrada.</span>
          <button type="button" onClick={openForm} {...stylex.props(ui.textAction, s.textAction)}>
            Cadastrar a primeira rede
          </button>
        </p>
      )}

      {nets.length > 0 && (
        <Card>
          <ul {...stylex.props(s.list)} aria-label="Redes VPN cadastradas">
            {nets.map((n) => {
              const st = vpnStatus(n.status);
              return (
                <li key={n.id} {...stylex.props(s.item)}>
                  <div {...stylex.props(s.head)}>
                    <span {...stylex.props(s.name)}>{n.label}</span>
                    <span {...stylex.props(s.type)}>{TYPE_LABEL[n.type] ?? n.type}</span>
                    <Status tone={st.tone ?? 'off'}>Túnel {st.label}</Status>
                    {n.active ? <Status tone="ok">Ativa</Status> : <Status tone="off">Inativa</Status>}
                    <span {...stylex.props(s.spacer)} />
                    <button
                      type="button"
                      onClick={() => setRemoving(n)}
                      {...stylex.props(ui.textAction, ui.textActionDanger)}
                    >
                      Excluir
                    </button>
                  </div>
                  <div {...stylex.props(s.details)}>
                    <span>
                      Gateway <span {...stylex.props(ui.mono, s.detailVal)}>{n.gateway}</span>
                    </span>
                    <span>
                      Sub-redes <span {...stylex.props(s.detailVal)}>{n.subnets.join(', ')}</span>
                    </span>
                    {n.probeTarget && (
                      <span>
                        Teste <span {...stylex.props(s.detailVal)}>{n.probeTarget}</span>
                      </span>
                    )}
                  </div>
                  {n.notes && <span {...stylex.props(ui.muted)}>{n.notes}</span>}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <Drawer
        open={formOpen}
        onClose={() => !busy && setFormOpen(false)}
        title="Nova rede VPN"
        footer={
          <>
            {(formErr || (tried && missing.length > 0)) && (
              <span {...stylex.props(s.footErr)} role="alert">
                {formErr ?? `Preencha: ${missing.join(', ')}.`}
              </span>
            )}
            <Button variant="primary" onClick={create} disabled={busy}>
              {busy ? 'Salvando…' : 'Adicionar rede VPN'}
            </Button>
            <Button variant="ghost" onClick={() => setFormOpen(false)} disabled={busy}>
              Cancelar
            </Button>
          </>
        }
      >
        <Field label="Rótulo">
          <Input
            value={form.label}
            onChange={(e) => set('label', e.target.value)}
            aria-describedby="vpn-label-hint"
            aria-invalid={(tried && !form.label.trim()) || undefined}
          />
          <span id="vpn-label-hint" {...stylex.props(s.hint)}>
            Nome curto do túnel, ex.: social-lan
          </span>
        </Field>
        <Field label="Tipo">
          <select
            value={form.type}
            onChange={(e) => set('type', e.target.value as VpnType)}
            {...stylex.props(ui.input)}
          >
            <option value="fortinet-ssl">{TYPE_LABEL['fortinet-ssl']}</option>
            <option value="ipsec">{TYPE_LABEL.ipsec}</option>
          </select>
        </Field>
        <Field label="Gateway">
          <Input
            placeholder="vpn.cliente.com:443"
            value={form.gateway}
            onChange={(e) => set('gateway', e.target.value)}
            aria-describedby="vpn-gw-hint"
            aria-invalid={(tried && !form.gateway.trim()) || undefined}
          />
          <span id="vpn-gw-hint" {...stylex.props(s.hint)}>
            Endereço público do túnel, host:porta. A credencial do túnel não fica aqui: vai no{' '}
            <span {...stylex.props(ui.mono)}>env_file</span> do sidecar openfortivpn, no deploy.
          </span>
        </Field>
        <Field label="Sub-redes da rede do cliente">
          <Input
            placeholder="192.168.100.0/24"
            value={form.subnets}
            onChange={(e) => set('subnets', e.target.value)}
            aria-describedby="vpn-subnets-hint"
            aria-invalid={(tried && !form.subnets.trim()) || undefined}
          />
          <span id="vpn-subnets-hint" {...stylex.props(s.hint)}>
            Notação CIDR, separadas por vírgula, ex.: 192.168.100.0/24, 10.0.0.0/16
          </span>
        </Field>
        <Field label="Endereço de teste (opcional)">
          <Input
            placeholder="192.168.100.92:8180"
            value={form.probeTarget}
            onChange={(e) => set('probeTarget', e.target.value)}
            aria-describedby="vpn-probe-hint"
          />
          <span id="vpn-probe-hint" {...stylex.props(s.hint)}>
            host:porta na rede do cliente. Uma conexão TCP a este endereço diz se o túnel está no ar.
          </span>
        </Field>
        <Field label="Observações (opcional)">
          <Input value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        </Field>
      </Drawer>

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
