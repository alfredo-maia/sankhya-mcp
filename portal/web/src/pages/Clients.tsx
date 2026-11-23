import { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { space } from '../tokens.stylex';
import {
  api,
  ApiError,
  ACTIVATOR_CLASSES,
  type ApiType,
  type ClientPublic,
  type GrantRecord,
  type TestHistory,
  type TestResult,
  type UserPublic,
  type VpnNetwork,
} from '../api';
import { Button, Input, Field, Section, Card, Alert, Badge, Modal, ui } from '../ui';
import { ToolTestModal } from './ToolTestModal';

type LocatableClass = 'McpRelayAction' | 'ModuleActivationAction';

const s = stylex.create({
  grid: { display: 'grid', gap: space.lg },
  locateRow: { display: 'flex', gap: space.sm, alignItems: 'stretch' },
  grow: { flex: 1, minWidth: 0 },
  nowrap: { whiteSpace: 'nowrap' },
  steps: { display: 'flex', flexDirection: 'column', gap: space.sm, margin: 0, paddingLeft: '1.1rem' },
  modalActions: { display: 'flex', gap: space.sm, flexWrap: 'wrap', marginTop: space.md },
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
  const [editing, setEditing] = useState<ClientPublic | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState<LocatableClass | null>(null);
  const [locateMsg, setLocateMsg] = useState<string | null>(null);
  const [notFound, setNotFound] = useState<{ className: LocatableClass; detail: string } | null>(null);
  const [activatorVer, setActivatorVer] = useState<string>('');

  useEffect(() => {
    api
      .activatorInfo()
      .then((i) => setActivatorVer(i.version))
      .catch(() => setActivatorVer(''));
  }, []);

  // Localiza um Botão de Ação no ERP com as credenciais do cadastro.
  async function locate(className: LocatableClass) {
    setLocating(className);
    setLocateMsg(null);
    setErr(null);
    try {
      const body: Parameters<typeof api.locateButton>[0] = { className };
      if (editing) body.clientId = editing.id;
      else {
        body.baseUrl = form.baseUrl.trim();
        body.erpUser = form.erpUser;
        body.erpPassword = form.erpPassword;
      }
      const r = await api.locateButton(body);
      if (r.found && r.actionId) {
        if (className === 'McpRelayAction') {
          set('relayActionId', r.actionId);
          if (!form.writeStrategy) set('writeStrategy', 'auto');
        } else {
          set('actActionId', r.actionId);
          if (r.moduleId) set('actModuleId', r.moduleId);
        }
        setLocateMsg(`✓ ${r.detail}`);
      } else {
        setNotFound({ className, detail: r.detail });
      }
    } catch (e) {
      setNotFound({
        className,
        detail: e instanceof ApiError ? e.message : 'Falha ao localizar no ERP.',
      });
    } finally {
      setLocating(null);
    }
  }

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

  function startEdit(c: ClientPublic) {
    setErr(null);
    setEditing(c);
    setForm({
      ...EMPTY,
      name: c.name,
      environment: c.environment,
      baseUrl: c.baseUrl,
      apiType: c.apiType,
      vpnNetworkId: c.vpnNetworkId ?? '',
      relayActionId: c.relayActionId ?? '',
      writeStrategy: c.writeStrategy ?? '',
      actActionId: c.activator?.actionId ?? '',
      actModuleId: c.activator?.moduleId ?? '',
      actMasterEntity: c.activator?.masterEntity ?? 'DMEXE',
      actCluster: c.activator?.cluster ?? false,
      actEnabled: c.activator?.enabled ?? false,
      actAttempts: c.activator?.attempts === 1 ? '1' : '2',
      // segredos ficam em branco: não voltam da API; vazio = manter os atuais
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function cancelEdit() {
    setEditing(null);
    setForm({ ...EMPTY });
    setErr(null);
  }

  async function save() {
    setErr(null);
    setBusy(true);
    try {
      const dto: Record<string, unknown> = {
        name: form.name.trim(),
        environment: form.environment.trim(),
        baseUrl: form.baseUrl.trim(),
        apiType: form.apiType,
      };
      // Segredos: no cadastro são obrigatórios; na edição só se preenchidos
      // (em branco = manter os atuais, que não voltam da API).
      if (!editing || form.erpUser) dto.erpUser = form.erpUser;
      if (!editing || form.erpPassword) dto.erpPassword = form.erpPassword;
      dto.vpnNetworkId = form.vpnNetworkId; // '' = sem rede / desvincula
      dto.relayActionId = form.relayActionId.trim(); // '' = sem relay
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
      } else if (editing) {
        dto.activator = null; // na edição, limpar o ativador
      }
      if (form.apiType === 'gateway') {
        if (!editing || form.gwClientId) dto.gwClientId = form.gwClientId;
        if (!editing || form.gwClientSecret) dto.gwClientSecret = form.gwClientSecret;
        if (!editing || form.gwToken) dto.gwToken = form.gwToken;
      }
      if (editing) await api.updateClient(editing.id, dto);
      else await api.createClient(dto);
      setForm({ ...EMPTY });
      setEditing(null);
      await load();
    } catch (e) {
      setErr(
        e instanceof ApiError
          ? e.message
          : editing
            ? 'Falha ao salvar alterações'
            : 'Falha ao criar cliente',
      );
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
          <strong>
            {editing
              ? `Editar cliente: ${editing.name} · ${editing.environment}`
              : 'Novo cliente'}
          </strong>
          {editing && (
            <span {...stylex.props(ui.muted)}>
              Deixe os campos de senha/segredo em branco para manter os atuais (eles
              não são exibidos de volta).
            </span>
          )}
          {locateMsg && <Alert kind="ok">{locateMsg}</Alert>}
          <Section
            title="Identificação e conexão"
            desc="Como o portal identifica o cliente e por onde o MCP alcança o ERP."
          >
            <Field
              label="Nome / empresa"
              hint="Nome do cliente ou empresa. Serve só para identificar este cadastro no portal."
            >
              <Input
                value={form.name}
                onChange={(e) => set('name', e.target.value)}
                placeholder="ex.: Zapi"
              />
            </Field>
            <Field
              label="Ambiente"
              hint="Qual ambiente deste ERP (produção, homologação, teste…). Aparece junto do nome na lista."
            >
              <Input
                value={form.environment}
                onChange={(e) => set('environment', e.target.value)}
                placeholder="ex.: producao"
              />
            </Field>
            <Field
              label="URL base do ERP"
              hint="Endereço do ERP terminando em /mge (ex.: https://erp.cliente.com.br/mge). É validado contra a credencial e a rede."
            >
              <Input
                value={form.baseUrl}
                onChange={(e) => set('baseUrl', e.target.value)}
                placeholder="https://erp.cliente.com.br/mge"
              />
            </Field>
            <Field
              label="Rede VPN"
              hint="Se o ERP fica numa rede interna (LAN), escolha a VPN que o alcança. Se é acessível direto pela internet, deixe em “nenhuma”."
            >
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
          </Section>

          <Section
            title="Acesso ao ERP"
            desc="Tipo de autenticação e credenciais que o MCP usa para conectar. Os segredos são guardados cifrados no cofre e nunca exibidos de volta."
            divider
          >
            <Field
              label="Tipo de API"
              hint="Legada: login por usuário e senha. Nova / Gateway: autenticação por Bearer Token do Autenticador Sankhya (exige client_id, client_secret e X-Token)."
            >
              <select
                value={form.apiType}
                onChange={(e) => set('apiType', e.target.value as ApiType)}
                {...stylex.props(ui.input)}
              >
                <option value="legacy">Legada (usuário/senha)</option>
                <option value="gateway">Nova / Gateway (Bearer)</option>
              </select>
            </Field>
            <Field label="Usuário do ERP" hint="Usuário com que o MCP entra no ERP (ex.: SUP).">
              <Input value={form.erpUser} onChange={(e) => set('erpUser', e.target.value)} />
            </Field>
            <Field
              label="Senha do ERP"
              hint="Senha desse usuário. Guardada cifrada no cofre; a tela nunca mostra o valor de volta."
            >
              <Input
                type="password"
                value={form.erpPassword}
                onChange={(e) => set('erpPassword', e.target.value)}
              />
            </Field>
            {form.apiType === 'gateway' && (
              <>
                <Field
                  label="Gateway — client_id"
                  hint="client_id do Autenticador (API Gateway) do ERP."
                >
                  <Input
                    value={form.gwClientId}
                    onChange={(e) => set('gwClientId', e.target.value)}
                  />
                </Field>
                <Field
                  label="Gateway — client_secret"
                  hint="client_secret do Autenticador. Guardado cifrado no cofre."
                >
                  <Input
                    type="password"
                    value={form.gwClientSecret}
                    onChange={(e) => set('gwClientSecret', e.target.value)}
                  />
                </Field>
                <Field
                  label="Gateway — X-Token (Bearer)"
                  hint="Token Bearer emitido pelo Autenticador, enviado no header das chamadas. Guardado cifrado."
                >
                  <Input
                    type="password"
                    value={form.gwToken}
                    onChange={(e) => set('gwToken', e.target.value)}
                  />
                </Field>
              </>
            )}
          </Section>

          <Section
            title="Escrita de dicionário — opcional"
            desc="Como o MCP grava campos, botões e eventos. Para criar campos na versão 4.36 do Sankhya é preciso gravar por dentro do ERP, usando o Botão de Ação. Clique em “Localizar no ERP” para preencher automaticamente."
            divider
          >
            <Field
              label="Botão de Ação Ativador (IDBTNACAO)"
              hint="ID do Botão de Ação (IDBTNACAO) que aponta para a classe McpRelayAction no ERP. É por ele que a gravação de dicionário roda por dentro do ERP (necessário na 4.36). Use “Localizar no ERP” para achar com as credenciais informadas. Vazio = não usar."
            >
              <div {...stylex.props(s.locateRow)}>
                <span {...stylex.props(s.grow)}>
                  <Input
                    value={form.relayActionId}
                    onChange={(e) => set('relayActionId', e.target.value)}
                    placeholder="ex.: 1042 (ou use Localizar)"
                  />
                </span>
                <Button
                  type="button"
                  onClick={() => locate('McpRelayAction')}
                  disabled={locating !== null}
                  xstyle={s.nowrap}
                >
                  {locating === 'McpRelayAction' ? 'Localizando…' : 'Localizar no ERP'}
                </Button>
              </div>
            </Field>
            <Field
              label="Usar Botão de Ação para gravar?"
              hint="Define como o MCP grava campos/botões/eventos. “Quando necessário” usa o Botão de Ação só nas gravações que a 4.36 trava (recomendado). “Sempre” usa em tudo. “Não” grava direto — pode falhar ao criar campos na 4.36."
            >
              <select
                value={form.writeStrategy || 'auto'}
                onChange={(e) =>
                  set('writeStrategy', e.target.value as typeof form.writeStrategy)
                }
                {...stylex.props(ui.input)}
              >
                <option value="auto">Sim, quando necessário (recomendado)</option>
                <option value="relay">Sim, sempre</option>
                <option value="direct">Não (gravação direta)</option>
              </select>
            </Field>
          </Section>

          <Section
            title="Ativador de caches — opcional"
            desc="Componente Java que ativa JARs de módulo e recarrega as personalizações do ERP em runtime — caches de entidades, botões, ações agendadas, listeners/eventos e demais customizações (REGISTER / ACTIVATE / RESET_EVENTS). O cluster e os nós são descobertos sozinhos pelo REGISTER — você não precisa digitá-los."
            divider
          >
            <Field
              label="Botão do ativador (IDBTNACAO)"
              hint="ID do Botão de Ação do ModuleActivationAction no ERP. Use “Localizar no ERP” para achar com as credenciais informadas (preenche também o módulo). Vazio = cliente sem ativador."
            >
              <div {...stylex.props(s.locateRow)}>
                <span {...stylex.props(s.grow)}>
                  <Input
                    value={form.actActionId}
                    onChange={(e) => set('actActionId', e.target.value)}
                    placeholder="ex.: 1109 (ou use Localizar)"
                  />
                </span>
                <Button
                  type="button"
                  onClick={() => locate('ModuleActivationAction')}
                  disabled={locating !== null}
                  xstyle={s.nowrap}
                >
                  {locating === 'ModuleActivationAction'
                    ? 'Localizando…'
                    : 'Localizar no ERP'}
                </Button>
              </div>
            </Field>
            <Field
              label="Módulo do ativador (CODMODULO)"
              hint="Código do módulo (CODMODULO) que hospeda o JAR do ativador no ERP."
            >
              <Input
                value={form.actModuleId}
                onChange={(e) => set('actModuleId', e.target.value)}
                placeholder="ex.: 264"
              />
            </Field>
            <Field
              label="Entidade mestre do botão"
              hint="Entidade mestre do botão do ativador. Normalmente DMEXE."
            >
              <Input
                value={form.actMasterEntity}
                onChange={(e) => set('actMasterEntity', e.target.value)}
                placeholder="DMEXE"
              />
            </Field>
            <Field
              label="É cluster?"
              hint="Preenchido sozinho: ao rodar o REGISTER, o ativador descobre se o ambiente é cluster (vários nós) ou nó único e grava aqui. Você só precisa ajustar se quiser forçar manualmente."
            >
              <select
                value={form.actCluster ? 'sim' : 'nao'}
                onChange={(e) => set('actCluster', e.target.value === 'sim')}
                {...stylex.props(ui.input)}
              >
                <option value="nao">Não — nó único</option>
                <option value="sim">Sim — cluster (vários nós)</option>
              </select>
            </Field>
            <Field
              label="Já pode recarregar caches e ativar o JAR?"
              hint="Autoriza o ativador a recarregar as personalizações do ERP em runtime — os caches de entidades, botões, ações agendadas, listeners/eventos e demais customizações — e a ativar JARs de módulo (ACTIVATE/RESET_EVENTS), em todos os nós. “Ainda não” = só descobrir os nós (REGISTER), sem nenhum efeito no ERP. Recomendado: deixe em “Ainda não”, rode o REGISTER uma vez (descobre os nós e o cluster) e depois mude para “Sim”."
            >
              <select
                value={form.actEnabled ? 'sim' : 'nao'}
                onChange={(e) => set('actEnabled', e.target.value === 'sim')}
                {...stylex.props(ui.input)}
              >
                <option value="nao">Ainda não — só descobrir os nós (REGISTER)</option>
                <option value="sim">Sim — recarregar caches e ativar JAR</option>
              </select>
            </Field>
          </Section>
          <div {...stylex.props(ui.row)}>
            <Button variant="primary" onClick={save} disabled={busy}>
              {busy
                ? 'Salvando…'
                : editing
                  ? 'Salvar alterações'
                  : 'Cadastrar cliente'}
            </Button>
            {editing && (
              <Button variant="ghost" onClick={cancelEdit} disabled={busy}>
                Cancelar
              </Button>
            )}
          </div>
        </div>
      </Card>

      {clients.map((c) => (
        <ClientCard
          key={c.id}
          client={c}
          users={users}
          vpns={vpns}
          editing={editing?.id === c.id}
          onEdit={() => startEdit(c)}
          onChanged={load}
          onRemove={() => remove(c.id)}
        />
      ))}
      {clients.length === 0 && (
        <Card>
          <span {...stylex.props(ui.muted)}>Nenhum cliente cadastrado.</span>
        </Card>
      )}

      <Modal
        open={notFound !== null}
        title="Botão de Ação não encontrado no ERP"
        onClose={() => setNotFound(null)}
      >
        {notFound && (
          <div {...stylex.props(ui.stack)}>
            <span {...stylex.props(ui.muted)}>{notFound.detail}</span>
            <span>
              Para usar{' '}
              {notFound.className === 'McpRelayAction'
                ? 'a gravação de dicionário por dentro do ERP'
                : 'o ativador de cache de eventos'}
              , instale o componente e crie o Botão de Ação:
            </span>
            <ol {...stylex.props(s.steps)}>
              <li>
                Baixe o JAR do ativador{activatorVer ? ` (versão ${activatorVer})` : ''}{' '}
                aqui pelo portal.
              </li>
              <li>
                Instale pela tela <strong>Módulos Adicionais</strong> do ERP — em
                cada nó do cluster.
              </li>
              <li>
                No Construtor de Telas, crie um <strong>Botão de Ação</strong> do tipo
                Rotina Java apontando para a classe{' '}
                <code {...stylex.props(ui.mono)}>
                  {ACTIVATOR_CLASSES[notFound.className]}
                </code>{' '}
                (Controla Acesso = Sim).
              </li>
              <li>
                Volte aqui e clique em <strong>Localizar de novo</strong> — ou digite o
                IDBTNACAO manualmente.
              </li>
            </ol>
            <span {...stylex.props(ui.muted)}>
              Passo a passo completo e checksum na aba <strong>Ativador</strong>.
            </span>
            <div {...stylex.props(s.modalActions)}>
              <Button
                variant="primary"
                type="button"
                onClick={() => {
                  api
                    .downloadActivatorJar()
                    .catch((e) =>
                      setErr(e instanceof ApiError ? e.message : 'Falha ao baixar o JAR'),
                    );
                }}
              >
                Baixar JAR{activatorVer ? ` ${activatorVer}` : ''}
              </Button>
              <Button
                type="button"
                onClick={() => {
                  const cls = notFound.className;
                  setNotFound(null);
                  locate(cls);
                }}
                disabled={locating !== null}
              >
                Localizar de novo
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function ClientCard({
  client,
  users,
  vpns,
  editing,
  onEdit,
  onChanged,
  onRemove,
}: {
  client: ClientPublic;
  users: UserPublic[];
  vpns: VpnNetwork[];
  editing: boolean;
  onEdit: () => void;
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
          <Button onClick={onEdit}>{editing ? 'Editando…' : 'Editar'}</Button>
          <Button variant="danger" onClick={onRemove}>
            Excluir
          </Button>
        </div>
        <span {...stylex.props(ui.mono)}>{client.baseUrl}</span>
        <span {...stylex.props(ui.muted)}>
          Segredos no cofre: {client.secretFields.join(', ')}
        </span>
        <span {...stylex.props(ui.muted)}>
          Relay: {client.relayActionId ? `botão ${client.relayActionId}` : '—'}
          {' · '}Escrita: {client.writeStrategy ?? 'auto'}
          {' · '}Ativador:{' '}
          {client.activator
            ? `botão ${client.activator.actionId} / módulo ${client.activator.moduleId}` +
              (client.activator.enabled ? ' · habilitado' : ' · só REGISTER') +
              (client.activator.expectedNodes?.length
                ? ` · ${client.activator.expectedNodes.length} nó(s)`
                : '')
            : '—'}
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
