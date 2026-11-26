import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, type ClientPublic, type VpnNetwork, type VpnType } from '../api';
import {
  Button,
  Input,
  Field,
  Card,
  Alert,
  Status,
  ConfirmDialog,
  Drawer,
  EnvBadge,
  PageHeader,
  EmptyState,
  LoadError,
  Skeleton,
  relTime,
  ui,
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
  // Ações num lugar fixo (canto superior direito) em qualquer largura; o resto
  // da cabeça quebra linha à esquerda sem empurrar as ações.
  head: { display: 'flex', alignItems: 'baseline', gap: space.md },
  headMain: { flex: '1 1 auto', minWidth: 0, display: 'flex', alignItems: 'center', columnGap: space.md, rowGap: space.xs, flexWrap: 'wrap' },
  name: { fontSize: 15, fontWeight: 700, overflowWrap: 'anywhere' },
  type: { fontSize: 13, color: colors.textMuted },
  details: { display: 'flex', flexWrap: 'wrap', columnGap: space.lg, rowGap: 2, fontSize: 13, color: colors.textMuted },
  detailVal: { color: colors.text, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' },
  hint: { fontSize: 12.5, color: colors.textMuted, lineHeight: 1.45, fontWeight: 400 },
  footErr: { flexBasis: '100%', fontSize: 13, fontWeight: 600, color: colors.danger },
  textAction: { color: colors.primary },
  checked: { fontSize: 13, color: colors.textMuted, fontVariantNumeric: 'tabular-nums' },
  actions: { display: 'flex', alignItems: 'baseline', gap: space.md, flexShrink: 0 },
  usedBy: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: space.sm, rowGap: space.xs, fontSize: 13, color: colors.textMuted },
  usedByItem: { display: 'inline-flex', alignItems: 'center', gap: 6, color: colors.text },
  notes: { fontSize: 13, color: colors.textMuted, overflowWrap: 'anywhere' },
  notesVal: { color: colors.text },
});

// Um estado só por rede: desligada vence o teste do túnel; sem endereço de
// teste não há como saber se o túnel está no ar.
function netState(n: VpnNetwork): { tone: 'ok' | 'err' | 'off'; label: string } {
  if (!n.active) return { tone: 'off', label: 'Desligada' };
  if (n.status === 'up') return { tone: 'ok', label: 'No ar' };
  if (n.status === 'down') return { tone: 'err', label: 'Fora do ar' };
  return { tone: 'off', label: 'Sem verificação' };
}

const TYPE_LABEL: Record<VpnType, string> = {
  'fortinet-ssl': 'FortiGate SSL-VPN',
  ipsec: 'IPsec',
};

// Tipo que a API devolver fora da lista acima não aparece cru em minúsculas.
function typeLabel(t: string): string {
  return TYPE_LABEL[t as VpnType] ?? t.replace(/[-_]+/g, ' ').replace(/^\p{Ll}/u, (c) => c.toUpperCase());
}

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
  const [clients, setClients] = useState<ClientPublic[]>([]);
  const [, setTick] = useState(0);
  const [loaded, setLoaded] = useState(false);
  // falha ao carregar a lista: nunca vira "nenhuma rede cadastrada"
  const [loadErr, setLoadErr] = useState<string | null>(null);
  // clientes não carregados: não afirmar "Nenhum cliente"
  const [clientsOk, setClientsOk] = useState(false);
  const [form, setForm] = useState({ ...EMPTY });
  const [editing, setEditing] = useState<VpnNetwork | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [tried, setTried] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  async function load() {
    setLoadErr(null);
    try {
      const [v, c] = await Promise.all([
        api.listVpn(),
        api.listClients().catch(() => null),
      ]);
      setNets(v);
      setClients(c ?? []);
      setClientsOk(c !== null);
      setLoaded(true);
    } catch (e) {
      // sem conexão e sem permissão têm frase própria; o resto não aparece cru
      setLoadErr(
        e instanceof ApiError && (e.status === 0 || e.status === 403)
          ? e.message
          : 'Não foi possível carregar as redes VPN.',
      );
    }
  }
  // botão Verificar túneis: mesmo retorno de carregamento da Segurança
  async function refresh() {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  }
  useEffect(() => {
    load();
    const t = setInterval(() => setTick((x) => x + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  function set<K extends keyof typeof form>(k: K, v: (typeof form)[K]) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  function openForm() {
    setEditing(null);
    setForm({ ...EMPTY });
    setTried(false);
    setFormErr(null);
    setFormOpen(true);
  }

  function openEdit(n: VpnNetwork) {
    setEditing(n);
    setForm({
      label: n.label,
      type: n.type,
      gateway: n.gateway,
      subnets: n.subnets.join(', '),
      probeTarget: n.probeTarget ?? '',
      notes: n.notes ?? '',
    });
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
      if (editing) {
        // vazio limpa o campo na API (vira null)
        dto.probeTarget = form.probeTarget.trim();
        dto.notes = form.notes.trim();
        await api.updateVpn(editing.id, dto);
      } else {
        if (form.probeTarget.trim()) dto.probeTarget = form.probeTarget.trim();
        if (form.notes.trim()) dto.notes = form.notes.trim();
        await api.createVpn(dto);
      }
      setForm({ ...EMPTY });
      setFormOpen(false);
      setEditing(null);
      await load();
    } catch (e) {
      setFormErr(
        e instanceof ApiError
          ? e.message
          : editing
            ? 'Falha ao salvar rede VPN'
            : 'Falha ao criar rede VPN',
      );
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
              <Button variant="ghost" disabled={refreshing} aria-busy={refreshing} onClick={() => void refresh()}>
                Verificar túneis
              </Button>
            )}
            <Button variant="primary" onClick={openForm}>
              Adicionar rede VPN
            </Button>
          </>
        }
      />
      {err && <Alert kind="err">{err}</Alert>}
      {loadErr && <LoadError message={loadErr} onRetry={() => void refresh()} />}

      {!loaded && !loadErr && (
        <Card>
          <ul {...stylex.props(s.list)} aria-busy="true" aria-label="Carregando redes VPN">
            {[0, 1].map((i) => (
              <li key={i} {...stylex.props(s.item)} aria-hidden="true">
                <Skeleton width="40%" height={14} />
                <Skeleton width="70%" />
              </li>
            ))}
          </ul>
        </Card>
      )}

      {loaded && !loadErr && nets.length === 0 && (
        <Card>
          <EmptyState action={<Button onClick={openForm}>Cadastrar a primeira rede</Button>}>
            Nenhuma rede VPN cadastrada.
          </EmptyState>
        </Card>
      )}

      {nets.length > 0 && (
        <Card>
          <ul {...stylex.props(s.list)} aria-label="Redes VPN cadastradas">
            {nets.map((n) => {
              const st = netState(n);
              const users = clients.filter((c) => c.vpnNetworkId === n.id);
              return (
                <li key={n.id} {...stylex.props(s.item)}>
                  <div {...stylex.props(s.head)}>
                    <div {...stylex.props(s.headMain)}>
                      <span {...stylex.props(s.name)}>{n.label}</span>
                      <span {...stylex.props(s.type)}>{typeLabel(n.type)}</span>
                      <Status tone={st.tone}>{st.label}</Status>
                      {n.active && n.status && n.status !== 'unknown' && n.checkedAt && (
                        <span {...stylex.props(s.checked)}>
                          verificado <time dateTime={n.checkedAt}>{relTime(n.checkedAt)}</time>
                        </span>
                      )}
                    </div>
                    <span {...stylex.props(s.actions)}>
                      <button
                        type="button"
                        onClick={() => openEdit(n)}
                        {...stylex.props(ui.textAction, s.textAction)}
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => setRemoving(n)}
                        aria-label={`Excluir a rede ${n.label}`}
                        {...stylex.props(ui.textAction, ui.textActionDanger)}
                      >
                        Excluir
                      </button>
                    </span>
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
                    {clientsOk && users.length === 0 && <span>Nenhum cliente</span>}
                  </div>
                  {users.length > 0 && (
                    <div {...stylex.props(s.usedBy)}>
                      <span>Usada por:</span>
                      {users.map((c, i) => (
                        <span key={c.id} {...stylex.props(s.usedByItem)}>
                          {c.name}
                          <span>
                            <EnvBadge environment={c.environment} />
                            {i < users.length - 1 && <span aria-hidden="true">,</span>}
                          </span>
                        </span>
                      ))}
                    </div>
                  )}
                  {n.notes && (
                    <span {...stylex.props(s.notes)}>
                      Observações: <span {...stylex.props(s.notesVal)}>{n.notes}</span>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <Drawer
        open={formOpen}
        onClose={() => !busy && setFormOpen(false)}
        title={editing ? `Editar rede ${editing.label}` : 'Nova rede VPN'}
        size="sm"
        footer={
          <>
            {(formErr || (tried && missing.length > 0)) && (
              <span {...stylex.props(s.footErr)} role="alert">
                {formErr ?? `Preencha: ${missing.join(', ')}.`}
              </span>
            )}
            <Button variant="primary" onClick={create} disabled={busy}>
              {busy ? 'Salvando…' : editing ? 'Salvar alterações' : 'Adicionar rede VPN'}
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
            Nome curto do túnel, ex.: <code {...stylex.props(ui.mono, ui.monoWords)}>social-lan</code>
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
            mono
            placeholder="ex.: vpn.cliente.com:443"
            value={form.gateway}
            onChange={(e) => set('gateway', e.target.value)}
            aria-describedby="vpn-gw-hint"
            aria-invalid={(tried && !form.gateway.trim()) || undefined}
          />
          <span id="vpn-gw-hint" {...stylex.props(s.hint)}>
            Endereço público do túnel, <code {...stylex.props(ui.mono, ui.monoWords)}>host:porta</code>. A credencial do túnel não fica aqui: vai no{' '}
            <span {...stylex.props(ui.mono)}>env_file</span> do sidecar openfortivpn, no deploy.
          </span>
        </Field>
        <Field label="Sub-redes da rede do cliente">
          <Input
            mono
            value={form.subnets}
            onChange={(e) => set('subnets', e.target.value)}
            aria-describedby="vpn-subnets-hint"
            aria-invalid={(tried && !form.subnets.trim()) || undefined}
          />
          <span id="vpn-subnets-hint" {...stylex.props(s.hint)}>
            Notação CIDR, separadas por vírgula, ex.: <code {...stylex.props(ui.mono, ui.monoWords)}>192.168.100.0/24, 10.0.0.0/16</code>
          </span>
        </Field>
        <Field label="Endereço de teste (opcional)">
          <Input
            mono
            placeholder="ex.: 192.168.100.92:8180"
            value={form.probeTarget}
            onChange={(e) => set('probeTarget', e.target.value)}
            aria-describedby="vpn-probe-hint"
          />
          <span id="vpn-probe-hint" {...stylex.props(s.hint)}>
            <code {...stylex.props(ui.mono, ui.monoWords)}>host:porta</code> na rede do cliente. Uma conexão TCP a este endereço diz se o túnel está no ar.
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
