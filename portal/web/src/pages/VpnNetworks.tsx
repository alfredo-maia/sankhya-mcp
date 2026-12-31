import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { api, ApiError, type ClientPublic, type UserPublic, type VpnNetwork, type VpnTestResult, type VpnType } from '../api';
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
  netErr: { fontSize: 13, color: colors.danger, overflowWrap: 'anywhere' },
});

// Várias VPNs podem estar conectadas; só as ativas têm estado de túnel.
const FAIL_LABEL: Record<string, string> = {
  route_conflict: 'Rotas em conflito',
  auth_failed: 'Senha recusada',
  cert_mismatch: 'Certificado diferente',
  unreachable: 'Gateway sem resposta',
  error: 'Falha ao conectar',
};
function netState(n: VpnNetwork): { tone: 'ok' | 'warn' | 'err' | 'off'; label: string } {
  if (n.pendente) return { tone: 'warn', label: 'Aguardando aprovação' };
  if (!n.active) return { tone: 'off', label: 'Desligada' };
  if (!n.isActive) return { tone: 'off', label: 'Desconectada' };
  if (n.status === 'up') return { tone: 'ok', label: 'Conectada' };
  if (n.status === 'connecting') return { tone: 'warn', label: 'Conectando…' };
  if (n.status === 'down') return { tone: 'err', label: FAIL_LABEL[n.tunnelState ?? ''] ?? 'Fora do ar' };
  return { tone: 'err', label: 'Serviço de VPN sem resposta' };
}

function testMessage(r: VpnTestResult): string {
  if (r.ok) {
    return `VPN ${r.label} conectada.${r.routes.length ? ` Rotas recebidas: ${r.routes.join(', ')}.` : ''}`;
  }
  if (r.status === 'connecting') return `VPN ${r.label} ainda conectando. Acompanhe o estado na lista.`;
  return `VPN ${r.label} não conectou: ${r.lastError ?? FAIL_LABEL[r.tunnelState ?? ''] ?? 'sem detalhe'}`;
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
  username: '',
  password: '',
  trustedCert: '',
  notes: '',
};

/** `admin`: (Master) muda qualquer rede e aprova; o Administrador muda as que o servidor deixar (`podeEditar`). */
export function VpnNetworks({ admin }: { admin: boolean }) {
  const [nets, setNets] = useState<VpnNetwork[]>([]);
  const [clients, setClients] = useState<ClientPublic[]>([]);
  const [users, setUsers] = useState<UserPublic[]>([]);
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
      const [v, c, u] = await Promise.all([
        api.listVpn(),
        api.listClients().catch(() => null),
        admin ? api.listUsers().catch(() => []) : [],
      ]);
      setUsers(u);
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
    // estado do túnel muda sozinho (queda, reconexão): recarrega a cada 15 s
    const t = setInterval(() => {
      setTick((x) => x + 1);
      void load();
    }, 15_000);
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
      username: '',
      password: '',
      trustedCert: '',
      notes: n.notes ?? '',
    });
    setTried(false);
    setFormErr(null);
    setFormOpen(true);
  }

  const missing = [
    !form.label.trim() && 'Rótulo',
    !form.gateway.trim() && 'Gateway',
    // credencial: obrigatória ao criar; na edição, vazia = manter a salva
    !editing?.hasCredential && !form.username.trim() && 'Usuário da VPN',
    !editing?.hasCredential && !form.password && 'Senha da VPN',
  ].filter(Boolean) as string[];

  async function create() {
    setTried(true);
    if (missing.length > 0) return;
    setFormErr(null);
    setErr(null);
    setBusy(true);
    try {
      const dto: Record<string, unknown> = {
        label: form.label.trim(),
        type: form.type,
        gateway: form.gateway.trim(),
      };
      // senha/usuário/certificado vazios = manter os salvos
      if (form.username.trim()) dto.username = form.username.trim();
      if (form.password) dto.password = form.password;
      if (form.trustedCert.trim()) dto.trustedCert = form.trustedCert.trim();
      if (editing) {
        // vazio limpa o campo; sem mudança não vai, porque pode haver anotação que a pessoa não vê
        if (form.notes.trim() !== (editing.notes ?? '')) dto.notes = form.notes.trim();
        await api.updateVpn(editing.id, dto);
      } else {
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

  // Testar: conecta esta rede sem mexer nas outras. Se ela já está conectada,
  // reconecta (cai por alguns segundos), então pede confirmação.
  const [testing, setTesting] = useState<string | null>(null);
  const [confirmTest, setConfirmTest] = useState<VpnNetwork | null>(null);
  const [testResult, setTestResult] = useState<VpnTestResult | null>(null);
  const [disconnecting, setDisconnecting] = useState<string | null>(null);

  function askTest(n: VpnNetwork) {
    // em uso por empresa de fora do alcance: o servidor só informa o estado, sem reconectar
    if (n.isActive && n.status === 'up' && n.podeDesconectar !== false) setConfirmTest(n);
    else void runTest(n);
  }

  async function runTest(n: VpnNetwork) {
    setConfirmTest(null);
    setErr(null);
    setTestResult(null);
    setTesting(n.id);
    try {
      setTestResult(await api.testVpn(n.id));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao testar a VPN');
    } finally {
      setTesting(null);
      await load();
    }
  }

  async function disconnect(n: VpnNetwork) {
    setErr(null);
    setTestResult(null);
    setDisconnecting(n.id);
    try {
      await api.disconnectVpn(n.id);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao desconectar a VPN');
    } finally {
      setDisconnecting(null);
      await load();
    }
  }

  // guarda a rede como estava na tela: a aprovação vale só para ela
  const [aprovando, setAprovando] = useState<VpnNetwork | null>(null);
  const [aprovarBusy, setAprovarBusy] = useState(false);
  const autorDe = (n: VpnNetwork) => users.find((u) => u.id === n.createdBy && (n.pendente || u.role !== 'admin'));

  async function aprovar() {
    if (!aprovando) return;
    setErr(null);
    setAprovarBusy(true);
    try {
      await api.aprovarVpn(aprovando.id, aprovando.updatedAt);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível aprovar a VPN.');
    } finally {
      setAprovando(null);
      setAprovarBusy(false);
      await load();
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
        lede="Testar conecta a rede escolhida sem derrubar as outras; as rotas da rede interna vêm do próprio FortiGate. Se as rotas de uma VPN se sobrepõem às de outra já conectada, ela não sobe. Clientes vinculados a uma VPN só são acessados pelo MCP quando ela está conectada."
        actions={
          <>
            {nets.length > 0 && (
              <Button variant="ghost" disabled={refreshing} aria-busy={refreshing} onClick={() => void refresh()}>
                Atualizar
              </Button>
            )}
            <Button variant="primary" onClick={openForm}>
              Adicionar rede VPN
            </Button>
          </>
        }
      />
      {err && <Alert kind="err">{err}</Alert>}
      {testResult && <Alert kind={testResult.ok ? 'ok' : 'err'}>{testMessage(testResult)}</Alert>}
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
              const usam = clients.filter((c) => c.vpnNetworkId === n.id);
              return (
                <li key={n.id} {...stylex.props(s.item)}>
                  <div {...stylex.props(s.head)}>
                    <div {...stylex.props(s.headMain)}>
                      <span {...stylex.props(s.name)}>{n.label}</span>
                      <span {...stylex.props(s.type)}>{typeLabel(n.type)}</span>
                      <Status tone={st.tone}>{st.label}</Status>
                      {n.isActive && n.status === 'up' && n.connectedAt && (
                        <span {...stylex.props(s.checked)}>
                          desde <time dateTime={n.connectedAt}>{relTime(n.connectedAt)}</time>
                        </span>
                      )}
                    </div>
                    <span {...stylex.props(s.actions)}>
                      {admin && n.pendente && (
                        <button
                          type="button"
                          onClick={() => setAprovando(n)}
                          aria-label={`Aprovar a VPN ${n.label}`}
                          {...stylex.props(ui.textAction, s.textAction)}
                        >
                          Aprovar
                        </button>
                      )}
                      {n.active && !n.pendente && (
                        <button
                          type="button"
                          onClick={() => askTest(n)}
                          disabled={testing !== null}
                          aria-busy={testing === n.id}
                          aria-label={`Testar a VPN ${n.label}`}
                          {...stylex.props(ui.textAction, s.textAction)}
                        >
                          {testing === n.id ? 'Testando…' : 'Testar'}
                        </button>
                      )}
                      {n.isActive && n.podeDesconectar !== false && (
                        <button
                          type="button"
                          onClick={() => void disconnect(n)}
                          disabled={disconnecting !== null}
                          aria-busy={disconnecting === n.id}
                          aria-label={`Desconectar a VPN ${n.label}`}
                          {...stylex.props(ui.textAction, s.textAction)}
                        >
                          {disconnecting === n.id ? 'Desconectando…' : 'Desconectar'}
                        </button>
                      )}
                      {(admin || n.podeEditar) && (
                        <>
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
                        </>
                      )}
                    </span>
                  </div>
                  <div {...stylex.props(s.details)}>
                    <span>
                      Gateway <span {...stylex.props(ui.mono, s.detailVal)}>{n.gateway}</span>
                    </span>
                    {n.isActive && (n.routes?.length ?? 0) > 0 && (
                      <span>
                        Rotas recebidas <span {...stylex.props(ui.mono, s.detailVal)}>{n.routes!.join(', ')}</span>
                      </span>
                    )}
                    {autorDe(n) && (
                      <span>
                        Cadastrada por <span {...stylex.props(s.detailVal)}>{autorDe(n)!.name}</span>
                      </span>
                    )}
                    {!n.hasCredential && <span>Sem usuário e senha</span>}
                    {clientsOk && usam.length === 0 && <span>Nenhum cliente</span>}
                  </div>
                  {n.isActive && n.lastError && (
                    <span {...stylex.props(s.netErr)} role="status">
                      {n.lastError}
                    </span>
                  )}
                  {usam.length > 0 && (
                    <div {...stylex.props(s.usedBy)}>
                      <span>Usada por:</span>
                      {usam.map((c, i) => (
                        <span key={c.id} {...stylex.props(s.usedByItem)}>
                          {c.name}
                          <span>
                            <EnvBadge environment={c.environment} />
                            {i < usam.length - 1 && <span aria-hidden="true">,</span>}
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
        {!admin && (
          <span {...stylex.props(s.hint)}>
            {editing && !editing.pendente
              ? 'Mudar o gateway, o tipo, o usuário, a senha ou o certificado desconecta esta VPN até ela ser aprovada de novo.'
              : 'A VPN só conecta depois de aprovada.'}
          </span>
        )}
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
            Endereço público do FortiGate, <code {...stylex.props(ui.mono, ui.monoWords)}>host:porta</code>. A rede interna não precisa ser informada: as rotas vêm do FortiGate ao conectar.
          </span>
        </Field>
        <Field label="Usuário da VPN">
          <Input
            value={form.username}
            autoComplete="off"
            placeholder={editing?.hasCredential ? 'deixe em branco para manter' : undefined}
            onChange={(e) => set('username', e.target.value)}
            aria-invalid={(tried && !editing?.hasCredential && !form.username.trim()) || undefined}
          />
        </Field>
        <Field label="Senha da VPN">
          <Input
            type="password"
            value={form.password}
            autoComplete="new-password"
            placeholder={editing?.hasCredential ? 'deixe em branco para manter' : undefined}
            onChange={(e) => set('password', e.target.value)}
            aria-describedby="vpn-pass-hint"
            aria-invalid={(tried && !editing?.hasCredential && !form.password) || undefined}
          />
          <span id="vpn-pass-hint" {...stylex.props(s.hint)}>
            Usuário e senha da VPN (não são os do ERP). Ficam cifrados no portal e a senha não volta para esta tela.
          </span>
        </Field>
        <Field label="Certificado do gateway (opcional)">
          <Input
            mono
            value={form.trustedCert}
            placeholder={editing ? 'deixe em branco para manter' : 'hash SHA-256 (64 caracteres)'}
            onChange={(e) => set('trustedCert', e.target.value)}
            aria-describedby="vpn-cert-hint"
          />
          <span id="vpn-cert-hint" {...stylex.props(s.hint)}>
            O <code {...stylex.props(ui.mono, ui.monoWords)}>trusted-cert</code> do openfortivpn. Se ficar em branco e o gateway usar certificado próprio, o Testar mostra o valor a cadastrar.
          </span>
        </Field>
        <Field label="Observações (opcional)">
          <Input value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        </Field>
      </Drawer>

      <ConfirmDialog
        open={confirmTest !== null}
        title={confirmTest ? `Reconectar a VPN ${confirmTest.label}?` : 'Reconectar VPN?'}
        confirmLabel="Reconectar"
        onConfirm={() => confirmTest && void runTest(confirmTest)}
        onCancel={() => setConfirmTest(null)}
      >
        <span>
          A VPN {confirmTest?.label} já está conectada. Testar de novo derruba e sobe o túnel
          dela, e os clientes que dependem dela ficam sem acesso por alguns segundos. As outras
          VPNs não são afetadas.
        </span>
      </ConfirmDialog>

      <ConfirmDialog
        open={aprovando !== null}
        title={aprovando ? `Aprovar a VPN ${aprovando.label}?` : 'Aprovar VPN?'}
        confirmLabel="Aprovar"
        busy={aprovarBusy}
        onConfirm={() => void aprovar()}
        onCancel={() => setAprovando(null)}
      >
        <span>
          Ela passa a poder conectar em {aprovando?.gateway}. As rotas que esse gateway enviar valem para o servidor
          inteiro: aprove só se você reconhece a empresa e o endereço.
        </span>
      </ConfirmDialog>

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
