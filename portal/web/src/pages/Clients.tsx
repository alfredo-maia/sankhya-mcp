import { useEffect, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { ENV_PRESETS, envLabel, isPresetEnv, isProductionEnv, accessLabel } from '../env';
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
import {
  Button,
  Input,
  Field,
  Section,
  Card,
  Alert,
  Badge,
  Modal,
  ConfirmDialog,
  Drawer,
  EnvBadge,
  AccessBadge,
  roleLabel,
  vpnStatus,
  ui,
} from '../ui';
import { ToolTestModal } from './ToolTestModal';

type LocatableClass = 'McpRelayAction' | 'ModuleActivationAction';

const s = stylex.create({
  grid: { display: 'grid', gap: space.lg },
  locateRow: { display: 'flex', gap: space.sm, alignItems: 'stretch' },
  grow: { flex: 1, minWidth: 0 },
  nowrap: { whiteSpace: 'nowrap' },
  steps: { display: 'flex', flexDirection: 'column', gap: space.sm, margin: 0, paddingLeft: '1.1rem' },
  head: { display: 'flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  headTitle: { flex: '1 1 auto', marginRight: space.sm },
  search: { flex: '0 1 320px', minWidth: 200 },
  modalActions: { display: 'flex', gap: space.sm, flexWrap: 'wrap', marginTop: space.md },
  envNote: {
    gridColumn: '1 / -1',
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    flexWrap: 'wrap',
    fontSize: 13,
    color: colors.textMuted,
  },
  envNoteProd: { color: colors.prod, fontWeight: 600 },
  fieldErr: { gridColumn: '1 / -1', fontSize: 13, color: colors.danger, fontWeight: 600 },
  url: { color: colors.textMuted },
  block: {
    display: 'flex',
    flexDirection: 'column',
    gap: space.sm,
    paddingTop: space.md,
    borderTop: `1px solid ${colors.border}`,
  },
  blockTitle: { fontSize: 14, fontWeight: 700 },
  grantList: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column' },
  grantRow: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    padding: `${space.xs} 0`,
    borderBottom: `1px solid ${colors.border}`,
    fontSize: 14,
  },
  tech: { paddingTop: space.md, borderTop: `1px solid ${colors.border}` },
  techSummary: {
    cursor: 'pointer',
    fontSize: 14,
    fontWeight: 700,
    borderRadius: 6,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 4,
  },
  techList: {
    display: 'grid',
    gridTemplateColumns: 'minmax(140px, max-content) 1fr',
    gap: `${space.xs} ${space.md}`,
    margin: `${space.sm} 0 0`,
    fontSize: 13,
    '@media (max-width: 640px)': { gridTemplateColumns: '1fr' },
  },
  dt: { color: colors.textMuted, fontWeight: 600 },
  dd: { margin: 0 },
});

const OTHER_ENV = '__outro__';

const SECRET_LABEL: Record<string, string> = {
  erpUser: 'usuário do ERP',
  erpPassword: 'senha do ERP',
  gwClientId: 'client_id do Gateway',
  gwClientSecret: 'client_secret do Gateway',
  gwToken: 'X-Token do Gateway',
};

const WRITE_LABEL: Record<string, string> = {
  auto: 'pelo Botão de Ação quando necessário',
  relay: 'sempre pelo Botão de Ação',
  direct: 'direto, sem Botão de Ação',
};

const EMPTY = {
  name: '',
  environment: '',
  baseUrl: '',
  apiType: 'legacy' as ApiType,
  databaseType: '' as '' | 'oracle' | 'sqlserver',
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
  const [envCustom, setEnvCustom] = useState(false);
  const envRef = useRef<HTMLSelectElement>(null);
  const [triedSave, setTriedSave] = useState(false);
  const [confirmActivator, setConfirmActivator] = useState(false);
  const [deleting, setDeleting] = useState<ClientPublic | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [query, setQuery] = useState('');
  const [loaded, setLoaded] = useState(false);
  // retrato do formulário ao abrir: fechar com mudanças pede confirmação
  const snapshot = useRef('');

  const envIsProd = isProductionEnv(form.environment);
  const envMissing = triedSave && !form.environment.trim();
  const norm = (v: string) =>
    v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const q = norm(query.trim());
  const visible = q
    ? clients.filter((c) =>
        norm(`${c.name} ${c.environment} ${envLabel(c.environment)} ${c.baseUrl}`).includes(q),
      )
    : clients;
  const clientTitle = `${form.name.trim() || 'este cliente'} · ${envLabel(form.environment)}`;
  // Ligar o ativador (ACTIVATE/RESET_EVENTS em todos os nós) é a escrita de
  // maior alcance do cadastro: confirma quando passa de desligado para ligado.
  const enablingActivator =
    form.actEnabled &&
    !!form.actActionId.trim() &&
    !!form.actModuleId.trim() &&
    !(editing?.activator?.enabled ?? false);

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
      setLoaded(true);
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
    setTriedSave(false);
    setEnvCustom(!!c.environment && !isPresetEnv(c.environment));
    setEditing(c);
    setForm({
      ...EMPTY,
      name: c.name,
      environment: c.environment,
      baseUrl: c.baseUrl,
      apiType: c.apiType,
      databaseType: c.databaseType ?? '',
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
    setLocateMsg(null);
    setFormOpen(true);
  }

  function openNew() {
    setErr(null);
    setEditing(null);
    setForm({ ...EMPTY });
    setEnvCustom(false);
    setTriedSave(false);
    setLocateMsg(null);
    setFormOpen(true);
  }

  // tira o retrato quando o painel abre (depois de o form ser preenchido)
  useEffect(() => {
    if (formOpen) snapshot.current = JSON.stringify(form);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formOpen, editing?.id]);

  function requestClose() {
    if (busy) return;
    if (JSON.stringify(form) !== snapshot.current) setConfirmDiscard(true);
    else cancelEdit();
  }

  function cancelEdit() {
    setFormOpen(false);
    setConfirmDiscard(false);
    setEditing(null);
    setForm({ ...EMPTY });
    setEnvCustom(false);
    setTriedSave(false);
    setErr(null);
  }

  function requestSave() {
    setTriedSave(true);
    if (!form.environment.trim()) {
      // o erro fica no topo do formulário: leva o foco até ele
      envRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      envRef.current?.focus({ preventScroll: true });
      return;
    }
    if (enablingActivator) {
      setConfirmActivator(true);
      return;
    }
    save();
  }

  async function save() {
    setConfirmActivator(false);
    setErr(null);
    setBusy(true);
    try {
      const dto: Record<string, unknown> = {
        name: form.name.trim(),
        environment: form.environment.trim(),
        baseUrl: form.baseUrl.trim(),
        apiType: form.apiType,
      };
      // banco: no cadastro só se escolhido; na edição '' limpa (null)
      if (form.databaseType) dto.databaseType = form.databaseType;
      else if (editing) dto.databaseType = null;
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
      setEnvCustom(false);
      setTriedSave(false);
      setFormOpen(false);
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

  async function confirmRemove() {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      await api.deleteClient(deleting.id);
      if (editing?.id === deleting.id) cancelEdit();
      setDeleting(null);
      await load();
    } catch (e) {
      setDeleting(null);
      setErr(e instanceof ApiError ? e.message : 'Falha ao excluir');
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <div {...stylex.props(s.grid)}>
      <div {...stylex.props(s.head)}>
        <h2 {...stylex.props(ui.h2, s.headTitle)}>Clientes / ambientes</h2>
        <div {...stylex.props(s.search)}>
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar por nome, ambiente ou URL"
            aria-label="Buscar clientes"
          />
        </div>
        <Button variant="primary" onClick={openNew}>
          Novo cliente
        </Button>
      </div>
      {err && !formOpen && <Alert kind="err">{err}</Alert>}

      <Drawer
        open={formOpen}
        onClose={requestClose}
        title={
          editing ? (
            <span {...stylex.props(ui.rowWrap)}>
              Editar {editing.name} <EnvBadge environment={editing.environment} />
            </span>
          ) : (
            'Novo cliente'
          )
        }
        footer={
          <>
            <Button variant="primary" onClick={requestSave} disabled={busy}>
              {busy ? 'Salvando…' : editing ? 'Salvar alterações' : 'Cadastrar cliente'}
            </Button>
            <Button variant="ghost" onClick={requestClose} disabled={busy}>
              Cancelar
            </Button>
            {editing && (
              <>
                <span {...stylex.props(ui.grow)} />
                <Button variant="danger" onClick={() => setDeleting(editing)} disabled={busy}>
                  Excluir cliente
                </Button>
              </>
            )}
          </>
        }
      >
        <div {...stylex.props(ui.stack)}>
          {err && <Alert kind="err">{err}</Alert>}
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
              hint="Produção marca o cliente em todo o portal e no MCP, e pede confirmação antes de conceder escrita ou ligar o ativador. Use “Outro rótulo” só se precisar de um nome próprio (ex.: produção filial SP)."
            >
              <select
                ref={envRef}
                value={envCustom ? OTHER_ENV : form.environment}
                onChange={(e) => {
                  if (e.target.value === OTHER_ENV) {
                    setEnvCustom(true);
                    set('environment', '');
                  } else {
                    setEnvCustom(false);
                    set('environment', e.target.value);
                  }
                }}
                aria-invalid={envMissing || undefined}
                {...stylex.props(ui.input)}
              >
                <option value="">— escolha o ambiente —</option>
                {ENV_PRESETS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
                <option value={OTHER_ENV}>Outro rótulo…</option>
              </select>
            </Field>
            {envCustom && (
              <Field
                label="Rótulo do ambiente"
                hint="Texto livre. Se contiver “produção”, “production” ou “prod”, o portal e o MCP tratam como produção."
              >
                <Input
                  value={form.environment}
                  onChange={(e) => set('environment', e.target.value)}
                  placeholder="ex.: producao-filial"
                  aria-invalid={envMissing || undefined}
                  autoFocus
                />
              </Field>
            )}
            {form.environment.trim() && (
              <span {...stylex.props(s.envNote, envIsProd && s.envNoteProd)} role="status">
                <EnvBadge environment={form.environment} />
                {envIsProd
                  ? 'Tratado como produção: concessão de escrita e ativador pedem confirmação.'
                  : 'Não é tratado como produção.'}
              </span>
            )}
            {envMissing && (
              <span {...stylex.props(s.fieldErr)} role="alert">
                Escolha o ambiente antes de salvar.
              </span>
            )}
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
            <Field
              label="Banco do ERP"
              hint="Oracle ou SQL Server. O MCP usa para gravar botões, eventos e JARs no dialeto certo; sem ele essas gravações são recusadas (consultas funcionam). Confirme com quem administra o ERP."
            >
              <select
                value={form.databaseType}
                onChange={(e) => set('databaseType', e.target.value as typeof form.databaseType)}
                {...stylex.props(ui.input)}
              >
                <option value="">Não informado</option>
                <option value="oracle">Oracle</option>
                <option value="sqlserver">SQL Server</option>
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
            collapsible
            defaultOpen={!!form.relayActionId || !!form.writeStrategy}
          >
            <Field
              label="Botão de gravação (IDBTNACAO do McpRelayAction)"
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
            desc="Componente Java que ativa JARs de módulo e recarrega as personalizações do ERP em runtime (REGISTER / ACTIVATE / RESET_EVENTS). O cluster e os nós são descobertos sozinhos pelo REGISTER."
            divider
            collapsible
            defaultOpen={!!form.actActionId}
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
        </div>
      </Drawer>

      {!loaded && !err && <span {...stylex.props(ui.muted)}>Carregando clientes…</span>}
      {visible.map((c) => (
        <ClientCard
          key={c.id}
          client={c}
          users={users}
          vpns={vpns}
          editing={editing?.id === c.id}
          onEdit={() => startEdit(c)}
          onChanged={load}
        />
      ))}
      {loaded && clients.length > 0 && visible.length === 0 && (
        <Card>
          <div {...stylex.props(ui.stack)}>
            <span>Nenhum cliente encontrado para “{query.trim()}”.</span>
            <div>
              <Button onClick={() => setQuery('')}>Limpar busca</Button>
            </div>
          </div>
        </Card>
      )}

      <ConfirmDialog
        open={confirmDiscard}
        tone="danger"
        title="Descartar as alterações?"
        confirmLabel="Descartar"
        onConfirm={cancelEdit}
        onCancel={() => setConfirmDiscard(false)}
      >
        <span>O que foi digitado neste formulário será perdido.</span>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmActivator}
        tone={envIsProd ? 'prod' : 'primary'}
        title={`Ligar o ativador em ${clientTitle}?`}
        confirmLabel={envIsProd ? 'Ligar em produção' : 'Ligar o ativador'}
        busy={busy}
        onConfirm={save}
        onCancel={() => setConfirmActivator(false)}
      >
        <span>
          O ativador passa a recarregar as personalizações do ERP e a ativar JARs de módulo
          (ACTIVATE / RESET_EVENTS) <strong>em todos os nós</strong>
          {form.actCluster ? ' do cluster' : ''}.
        </span>
        {envIsProd && (
          <Alert kind="warn">
            Este é um ambiente de <strong>produção</strong>. Usuários conectados ao ERP sentem o
            recarregamento de caches.
          </Alert>
        )}
        <span {...stylex.props(ui.muted)}>
          Se ainda não rodou o REGISTER neste cliente, cancele e salve com “Ainda não” primeiro.
        </span>
      </ConfirmDialog>

      <ConfirmDialog
        open={deleting !== null}
        tone={deleting && isProductionEnv(deleting.environment) ? 'prod' : 'danger'}
        title={
          deleting
            ? `Excluir ${deleting.name} · ${envLabel(deleting.environment)}?`
            : 'Excluir cliente?'
        }
        confirmLabel="Excluir cliente e segredos"
        busy={deleteBusy}
        onConfirm={confirmRemove}
        onCancel={() => setDeleting(null)}
      >
        <span>
          Apaga o cadastro, os segredos do cofre e todas as concessões deste cliente. Agentes que
          usam este cliente param de funcionar. Não dá para desfazer.
        </span>
      </ConfirmDialog>
      {loaded && clients.length === 0 && (
        <Card>
          <div {...stylex.props(ui.stack)}>
            <strong>Nenhum cliente cadastrado ainda.</strong>
            <span {...stylex.props(ui.muted)}>
              Cadastre o primeiro ERP com URL e credenciais. Depois conceda acesso aos usuários que
              vão conectar agentes a ele.
            </span>
            <div>
              <Button variant="primary" onClick={openNew}>
                Cadastrar primeiro cliente
              </Button>
            </div>
          </div>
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
}: {
  client: ClientPublic;
  users: UserPublic[];
  vpns: VpnNetwork[];
  editing: boolean;
  onEdit: () => void;
  onChanged: () => void;
}) {
  const vpn = client.vpnNetworkId
    ? vpns.find((v) => v.id === client.vpnNetworkId)
    : undefined;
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
  const isProd = isProductionEnv(client.environment);
  const where = `${client.name} · ${envLabel(client.environment)}`;
  const [confirmGrant, setConfirmGrant] = useState(false);
  const [removing, setRemoving] = useState<GrantRecord | null>(null);
  const [grantBusy, setGrantBusy] = useState(false);
  const [granting, setGranting] = useState(false);

  function requestGrant() {
    if (!userId) return;
    // Escrita em produção é o estado de maior risco: confirma nomeando
    // usuário, cliente e ambiente.
    if (access === 'write' && isProd) {
      setConfirmGrant(true);
      return;
    }
    grant();
  }

  async function grant() {
    if (!userId) return;
    setErr(null);
    setGrantBusy(true);
    try {
      await api.createGrant(userId, client.id, access);
      setUserId('');
      setAccess('read');
      setConfirmGrant(false);
      setGranting(false);
      await loadGrants();
      onChanged();
    } catch (e) {
      setConfirmGrant(false);
      setErr(e instanceof ApiError ? e.message : 'Falha ao conceder');
    } finally {
      setGrantBusy(false);
    }
  }
  async function ungrant() {
    if (!removing) return;
    setGrantBusy(true);
    try {
      await api.deleteGrant(removing.id);
      setRemoving(null);
      await loadGrants();
    } catch (e) {
      setRemoving(null);
      setErr(e instanceof ApiError ? e.message : 'Falha ao revogar');
    } finally {
      setGrantBusy(false);
    }
  }

  async function loadHist() {
    try {
      setHist(await api.clientTests(client.id));
    } catch {
      /* histórico é opcional; ignora falha de leitura */
    }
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
        {/* identidade e saúde: só o que pede atenção vira selo */}
        <div {...stylex.props(ui.rowWrap)}>
          <strong {...stylex.props(ui.grow, ui.rowWrap)}>
            {client.name} <EnvBadge environment={client.environment} />
            {!client.active && <Badge tone="off">inativo</Badge>}
            {vpn && vpn.status === 'down' && <Badge tone="err">VPN {vpn.label} fora do ar</Badge>}
            {!client.databaseType && <Badge tone="warn">banco não informado</Badge>}
          </strong>
          <Button onClick={runTest} disabled={testing}>
            {testing ? 'Testando…' : 'Testar conexão'}
          </Button>
          <Button onClick={onEdit}>{editing ? 'Editando…' : 'Editar'}</Button>
        </div>
        <span {...stylex.props(ui.mono, s.url)}>{client.baseUrl}</span>

        {err && <Alert kind="err">{err}</Alert>}

        <ToolTestModal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          clientName={where}
          testing={testing}
          live={live}
          history={hist}
          onRetest={runTest}
        />

        {/* acesso: quem usa este cliente pelo agente */}
        <div {...stylex.props(s.block)}>
          <div {...stylex.props(ui.rowWrap)}>
            <span {...stylex.props(s.blockTitle, ui.grow)}>
              Acesso{grants.length > 0 ? ` (${grants.length})` : ''}
            </span>
            {!granting && (
              <Button variant="ghost" onClick={() => setGranting(true)}>
                Conceder acesso
              </Button>
            )}
          </div>
          {grants.length === 0 ? (
            <span {...stylex.props(ui.muted)}>Ninguém tem acesso a este cliente ainda.</span>
          ) : (
            <ul {...stylex.props(s.grantList)}>
              {grants.map((g) => (
                <li key={g.id} {...stylex.props(s.grantRow)}>
                  <span {...stylex.props(ui.grow)}>{userName(g.userId)}</span>
                  <AccessBadge access={g.access} />
                  <Button
                    variant="ghost"
                    onClick={() => setRemoving(g)}
                    aria-label={`Remover acesso de ${userName(g.userId)} a ${where}`}
                  >
                    Remover
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {granting && (
            <div {...stylex.props(ui.rowWrap)}>
              <select
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                aria-label={`Usuário que recebe acesso a ${where}`}
                {...stylex.props(ui.input)}
                style={{ maxWidth: 220 }}
              >
                <option value="">Escolha o usuário…</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.username} ({roleLabel(u.role)})
                  </option>
                ))}
              </select>
              <select
                value={access}
                onChange={(e) => setAccess(e.target.value as 'read' | 'write')}
                aria-label="Nível de acesso"
                {...stylex.props(ui.input)}
                style={{ maxWidth: 220 }}
              >
                <option value="read">Só leitura</option>
                <option value="write">
                  {isProd ? 'Leitura e escrita (produção)' : 'Leitura e escrita'}
                </option>
              </select>
              <Button variant="primary" onClick={requestGrant} disabled={!userId || grantBusy}>
                Conceder
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setGranting(false);
                  setUserId('');
                  setAccess('read');
                }}
              >
                Cancelar
              </Button>
            </div>
          )}
        </div>

        {/* configuração técnica: recolhida, em linguagem clara */}
        <details {...stylex.props(s.tech)}>
          <summary {...stylex.props(s.techSummary)}>Configuração técnica</summary>
          <dl {...stylex.props(s.techList)}>
            <dt {...stylex.props(s.dt)}>API</dt>
            <dd {...stylex.props(s.dd)}>
              {client.apiType === 'gateway' ? 'Gateway (Bearer do Autenticador)' : 'Legada (usuário e senha)'}
            </dd>
            <dt {...stylex.props(s.dt)}>Banco do ERP</dt>
            <dd {...stylex.props(s.dd)}>
              {client.databaseType === 'oracle'
                ? 'Oracle'
                : client.databaseType === 'sqlserver'
                  ? 'SQL Server'
                  : 'não informado: o MCP recusa gravações pela DMEXE até preencher'}
            </dd>
            {vpn && (
              <>
                <dt {...stylex.props(s.dt)}>Rede VPN</dt>
                <dd {...stylex.props(s.dd)}>
                  {vpn.label} · {vpnStatus(vpn.status).label}
                </dd>
              </>
            )}
            <dt {...stylex.props(s.dt)}>Segredos no cofre</dt>
            <dd {...stylex.props(s.dd)}>
              {client.secretFields.map((f) => SECRET_LABEL[f] ?? f).join(', ') || 'nenhum'}
            </dd>
            <dt {...stylex.props(s.dt)}>Gravação de dicionário</dt>
            <dd {...stylex.props(s.dd)}>
              {WRITE_LABEL[client.writeStrategy ?? 'auto']}
              {client.relayActionId
                ? ` · Botão de Ação ${client.relayActionId}`
                : ' · Botão de Ação não configurado'}
            </dd>
            <dt {...stylex.props(s.dt)}>Ativador de caches</dt>
            <dd {...stylex.props(s.dd)}>
              {client.activator
                ? (client.activator.enabled
                    ? 'ligado: recarrega caches e ativa JARs'
                    : 'só descoberta de nós (REGISTER)') +
                  (client.activator.expectedNodes?.length
                    ? ` · ${client.activator.expectedNodes.length} ${
                        client.activator.expectedNodes.length === 1 ? 'nó' : 'nós'
                      }`
                    : '') +
                  ` · botão ${client.activator.actionId}, módulo ${client.activator.moduleId}`
                : 'não configurado'}
            </dd>
          </dl>
        </details>

        <ConfirmDialog
          open={confirmGrant}
          tone="prod"
          title={`Liberar escrita em produção para ${userName(userId)}?`}
          confirmLabel="Conceder escrita em produção"
          busy={grantBusy}
          onConfirm={grant}
          onCancel={() => setConfirmGrant(false)}
        >
          <span>
            <strong>{userName(userId)}</strong> poderá, pelo agente, gravar no ERP de{' '}
            <strong>{where}</strong>: subir JARs, alterar botões, eventos e campos.
          </span>
          <Alert kind="warn">
            Ambiente de <strong>produção</strong>, e esta concessão é a única trava: com ela, os
            agentes dessa pessoa gravam direto no ERP. O portal registra os acessos, não as
            gravações.
          </Alert>
          <span {...stylex.props(ui.muted)}>
            Para só consultar, cancele e escolha “Só leitura”.
          </span>
        </ConfirmDialog>

        <ConfirmDialog
          open={removing !== null}
          tone="danger"
          title={removing ? `Remover o acesso de ${userName(removing.userId)}?` : 'Remover acesso?'}
          confirmLabel="Remover acesso"
          busy={grantBusy}
          onConfirm={ungrant}
          onCancel={() => setRemoving(null)}
        >
          {removing && (
            <span>
              {userName(removing.userId)} perde o acesso ({accessLabel(removing.access)}) a{' '}
              <strong>{where}</strong>. Os tokens de agente dessa pessoa deixam de liberar este
              cliente.
            </span>
          )}
        </ConfirmDialog>
      </div>
    </Card>
  );
}
