import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { space } from '../tokens.stylex';
import {
  api,
  ApiError,
  type ApiType,
  type ClientPublic,
  type GrantRecord,
  type TestHistory,
  type TestResult,
  type UserPublic,
  type VpnNetwork,
} from '../api';
import { Button, Input, Field, Card, Alert, Badge, ui } from '../ui';
import { ToolTestModal } from './ToolTestModal';

const s = stylex.create({
  grid: { display: 'grid', gap: space.lg },
  form2: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
    gap: space.md,
  },
});

const EMPTY = {
  name: '',
  environment: '',
  baseUrl: '',
  apiType: 'legacy' as ApiType,
  vpnNetworkId: '',
  relayActionId: '',
  writeStrategy: '' as '' | 'auto' | 'relay' | 'direct',
  // ativador de eventos (cache)
  actActionId: '',
  actModuleId: '',
  actMasterEntity: 'DMEXE',
  actCluster: false,
  actEnabled: false,
  actAttempts: '2' as '1' | '2',
  erpUser: '',
  erpPassword: '',
  gwClientId: '',
  gwClientSecret: '',
  gwToken: '',
};

export function Clients() {
  const [clients, setClients] = useState<ClientPublic[]>([]);
  const [users, setUsers] = useState<UserPublic[]>([]);
  const [vpns, setVpns] = useState<VpnNetwork[]>([]);
  const [form, setForm] = useState({ ...EMPTY });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const [c, u, v] = await Promise.all([
        api.listClients(),
        api.listUsers(),
        api.listVpn().catch(() => [] as VpnNetwork[]),
      ]);
      setClients(c);
      setUsers(u);
      setVpns(v);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao carregar');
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
      const dto: Record<string, unknown> = {
        name: form.name.trim(),
        environment: form.environment.trim(),
        baseUrl: form.baseUrl.trim(),
        apiType: form.apiType,
        erpUser: form.erpUser,
        erpPassword: form.erpPassword,
      };
      if (form.vpnNetworkId) dto.vpnNetworkId = form.vpnNetworkId;
      if (form.relayActionId) dto.relayActionId = form.relayActionId.trim();
      if (form.writeStrategy) dto.writeStrategy = form.writeStrategy;
      if (form.actActionId.trim() && form.actModuleId.trim()) {
        dto.activator = {
          actionId: form.actActionId.trim(),
          moduleId: form.actModuleId.trim(),
          masterEntity: form.actMasterEntity.trim() || 'DMEXE',
          cluster: form.actCluster,
          enabled: form.actEnabled,
          attempts: Number(form.actAttempts) === 1 ? 1 : 2,
        };
      }
      if (form.apiType === 'gateway') {
        dto.gwClientId = form.gwClientId;
        dto.gwClientSecret = form.gwClientSecret;
        dto.gwToken = form.gwToken;
      }
      await api.createClient(dto);
      setForm({ ...EMPTY });
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao criar cliente');
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!confirm('Excluir este cliente e seus segredos? Ação irreversível.')) return;
    try {
      await api.deleteClient(id);
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao excluir');
    }
  }

  return (
    <div {...stylex.props(s.grid)}>
      <h2 {...stylex.props(ui.h2)}>Clientes / ambientes</h2>
      {err && <Alert kind="err">{err}</Alert>}

      <Card>
        <div {...stylex.props(ui.stack)}>
          <strong>Novo cliente</strong>
          <div {...stylex.props(s.form2)}>
            <Field label="Nome / empresa">
              <Input value={form.name} onChange={(e) => set('name', e.target.value)} />
            </Field>
            <Field label="Ambiente (ex.: producao)">
              <Input
                value={form.environment}
                onChange={(e) => set('environment', e.target.value)}
              />
            </Field>
            <Field label="URL base do ERP">
              <Input
                value={form.baseUrl}
                onChange={(e) => set('baseUrl', e.target.value)}
                placeholder="https://erp.cliente.com.br/mge"
              />
            </Field>
            <Field label="Tipo de API">
              <select
                value={form.apiType}
                onChange={(e) => set('apiType', e.target.value as ApiType)}
                {...stylex.props(ui.input)}
              >
                <option value="legacy">Legada (usuário/senha)</option>
                <option value="gateway">Nova / Gateway (Bearer)</option>
              </select>
            </Field>
            <Field label="Rede VPN (se baseUrl é LAN)">
              <select
                value={form.vpnNetworkId}
                onChange={(e) => set('vpnNetworkId', e.target.value)}
                {...stylex.props(ui.input)}
              >
                <option value="">— nenhuma (acesso direto) —</option>
                {vpns.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label} ({v.subnets.join(', ')})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Relay de escrita — IDBTNACAO (McpRelayAction)">
              <Input
                value={form.relayActionId}
                onChange={(e) => set('relayActionId', e.target.value)}
                placeholder="vazio = sem relay (ex.: 1042)"
              />
            </Field>
            <Field label="Estratégia de escrita de dicionário">
              <select
                value={form.writeStrategy}
                onChange={(e) =>
                  set('writeStrategy', e.target.value as typeof form.writeStrategy)
                }
                {...stylex.props(ui.input)}
              >
                <option value="">— auto (default) —</option>
                <option value="auto">auto</option>
                <option value="relay">relay</option>
                <option value="direct">direct</option>
              </select>
            </Field>
            <Field label="Ativador de cache — botão IDBTNACAO (vazio = sem ativador)">
              <Input
                value={form.actActionId}
                onChange={(e) => set('actActionId', e.target.value)}
                placeholder="ex.: 1109"
              />
            </Field>
            <Field label="Ativador de cache — módulo (CODMODULO)">
              <Input
                value={form.actModuleId}
                onChange={(e) => set('actModuleId', e.target.value)}
                placeholder="ex.: 264"
              />
            </Field>
            <Field label="Ativador de cache — entidade mestre">
              <Input
                value={form.actMasterEntity}
                onChange={(e) => set('actMasterEntity', e.target.value)}
                placeholder="DMEXE"
              />
            </Field>
            <Field label="Ativador de cache — cluster">
              <select
                value={form.actCluster ? 'sim' : 'nao'}
                onChange={(e) => set('actCluster', e.target.value === 'sim')}
                {...stylex.props(ui.input)}
              >
                <option value="nao">Não (nó único)</option>
                <option value="sim">Sim (cluster)</option>
              </select>
            </Field>
            <Field label="Ativador de cache — habilitado (ACTIVATE/RESET_EVENTS)">
              <select
                value={form.actEnabled ? 'sim' : 'nao'}
                onChange={(e) => set('actEnabled', e.target.value === 'sim')}
                {...stylex.props(ui.input)}
              >
                <option value="nao">Não (só REGISTER / descoberta de nós)</option>
                <option value="sim">Sim</option>
              </select>
            </Field>
            <Field label="Usuário do ERP">
              <Input value={form.erpUser} onChange={(e) => set('erpUser', e.target.value)} />
            </Field>
            <Field label="Senha do ERP">
              <Input
                type="password"
                value={form.erpPassword}
                onChange={(e) => set('erpPassword', e.target.value)}
              />
            </Field>
            {form.apiType === 'gateway' && (
              <>
                <Field label="Gateway client_id">
                  <Input
                    value={form.gwClientId}
                    onChange={(e) => set('gwClientId', e.target.value)}
                  />
                </Field>
                <Field label="Gateway client_secret">
                  <Input
                    type="password"
                    value={form.gwClientSecret}
                    onChange={(e) => set('gwClientSecret', e.target.value)}
                  />
                </Field>
                <Field label="Gateway X-Token (Bearer)">
                  <Input
                    type="password"
                    value={form.gwToken}
                    onChange={(e) => set('gwToken', e.target.value)}
                  />
                </Field>
              </>
            )}
          </div>
          <div>
            <Button variant="primary" onClick={create} disabled={busy}>
              {busy ? 'Salvando…' : 'Cadastrar cliente'}
            </Button>
          </div>
        </div>
      </Card>

      {clients.map((c) => (
        <ClientCard key={c.id} client={c} users={users} vpns={vpns} onChanged={load} onRemove={() => remove(c.id)} />
      ))}
      {clients.length === 0 && (
        <Card>
          <span {...stylex.props(ui.muted)}>Nenhum cliente cadastrado.</span>
        </Card>
      )}
    </div>
  );
}

function ClientCard({
  client,
  users,
  vpns,
  onChanged,
  onRemove,
}: {
  client: ClientPublic;
  users: UserPublic[];
  vpns: VpnNetwork[];
  onChanged: () => void;
  onRemove: () => void;
}) {
  const vpn = client.vpnNetworkId
    ? vpns.find((v) => v.id === client.vpnNetworkId)
    : undefined;
  const vpnTone =
    vpn?.status === 'up' ? 'ok' : vpn?.status === 'down' ? 'warn' : undefined;
  const [grants, setGrants] = useState<GrantRecord[]>([]);
  const [userId, setUserId] = useState('');
  const [access, setAccess] = useState<'read' | 'write'>('read');
  const [err, setErr] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [live, setLive] = useState<TestResult | null>(null);
  const [hist, setHist] = useState<TestHistory | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  async function loadGrants() {
    try {
      setGrants(await api.listGrantsByClient(client.id));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao carregar concessões');
    }
  }
  useEffect(() => {
    loadGrants();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client.id]);

  const userName = (id: string) => users.find((u) => u.id === id)?.username ?? id;

  async function grant() {
    if (!userId) return;
    setErr(null);
    try {
      await api.createGrant(userId, client.id, access);
      setUserId('');
      await loadGrants();
      onChanged();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao conceder');
    }
  }
  async function ungrant(id: string) {
    try {
      await api.deleteGrant(id);
      await loadGrants();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Falha ao revogar');
    }
  }

  async function loadHist() {
    try {
      setHist(await api.clientTests(client.id));
    } catch {
      /* histórico é opcional; ignora falha de leitura */
    }
  }

  async function openTools() {
    setModalOpen(true);
    await loadHist();
  }

  async function runTest() {
    setErr(null);
    setModalOpen(true);
    setTesting(true);
    try {
      const r = await api.testClient(client.id);
      setLive(r);
      await loadHist();
    } catch (e) {
      setModalOpen(false);
      setErr(e instanceof ApiError ? e.message : 'Falha ao testar conexão');
    } finally {
      setTesting(false);
    }
  }

  return (
    <Card>
      <div {...stylex.props(ui.stack)}>
        <div {...stylex.props(ui.rowWrap)}>
          <strong {...stylex.props(ui.grow)}>
            {client.name} <span {...stylex.props(ui.muted)}>· {client.environment}</span>
          </strong>
          <Badge>{client.apiType}</Badge>
          {vpn && (
            <Badge tone={vpnTone}>
              VPN {vpn.label}
              {vpn.status ? ` · ${vpn.status}` : ''}
            </Badge>
          )}
          {client.active ? <Badge tone="ok">ativo</Badge> : <Badge tone="warn">inativo</Badge>}
          <Button onClick={runTest} disabled={testing}>
            {testing ? 'Testando…' : 'Testar conexão'}
          </Button>
          <Button variant="ghost" onClick={openTools}>
            Ferramentas
          </Button>
          <Button variant="danger" onClick={onRemove}>
            Excluir
          </Button>
        </div>
        <span {...stylex.props(ui.mono)}>{client.baseUrl}</span>
        <span {...stylex.props(ui.muted)}>
          Segredos no cofre: {client.secretFields.join(', ')}
        </span>

        {err && <Alert kind="err">{err}</Alert>}

        <ToolTestModal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          clientName={`${client.name} · ${client.environment}`}
          testing={testing}
          live={live}
          history={hist}
          onRetest={runTest}
        />

        <div {...stylex.props(ui.rowWrap)}>
          <select
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            {...stylex.props(ui.input)}
            style={{ maxWidth: 220 }}
          >
            <option value="">— conceder acesso a… —</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.username} ({u.role})
              </option>
            ))}
          </select>
          <select
            value={access}
            onChange={(e) => setAccess(e.target.value as 'read' | 'write')}
            {...stylex.props(ui.input)}
            style={{ maxWidth: 140 }}
          >
            <option value="read">read</option>
            <option value="write">write</option>
          </select>
          <Button onClick={grant} disabled={!userId}>
            Conceder
          </Button>
        </div>

        <div {...stylex.props(ui.rowWrap)}>
          {grants.map((g) => (
            <span key={g.id} {...stylex.props(ui.row)}>
              <Badge>
                {userName(g.userId)}: {g.access}
              </Badge>
              <Button variant="ghost" onClick={() => ungrant(g.id)}>
                ✕
              </Button>
            </span>
          ))}
          {grants.length === 0 && (
            <span {...stylex.props(ui.muted)}>Sem concessões.</span>
          )}
        </div>
      </div>
    </Card>
  );
}
