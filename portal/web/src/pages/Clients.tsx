import { useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, fonts, space } from '../tokens.stylex';
import { ENV_PRESETS, envLabel, isPresetEnv, isProductionEnv, accessLabel } from '../env';
import {
  api,
  ApiError,
  ACTIVATOR_CLASSES,
  apiTypeLabel,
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
  PageHeader,
  Segmented,
  Status,
  LoadError,
  Skeleton,
  relTime,
  roleLabel,
  vpnStatus,
  ui,
  breakableUrl,
} from '../ui';
import { ToolTestModal } from './ToolTestModal';
import { useLeaveGuard } from '../leave-guard';
import { podeConceder, podeEditar, precisaDeConcessao } from '../perfil';

type LocatableClass = 'McpRelayAction' | 'ModuleActivationAction';

const s = stylex.create({
  grid: { display: 'grid', gap: space.lg, gridTemplateColumns: 'minmax(0, 1fr)' },
  locateRow: { display: 'flex', gap: space.sm, alignItems: 'stretch' },
  grow: { flex: 1, minWidth: 0 },
  nowrap: { whiteSpace: 'nowrap' },
  steps: { display: 'flex', flexDirection: 'column', gap: space.sm, margin: 0, paddingLeft: '1.1rem' },
  footErr: { flexBasis: '100%', fontSize: 13, fontWeight: 600, color: colors.danger },
  // busca antes do botão principal nas duas larguras; no celular, em largura cheia
  search: {
    width: 320,
    maxWidth: '100%',
    flexShrink: 0,
    '@media (max-width: 640px)': { width: '100%' },
  },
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
  envNoteProd: { color: colors.prodInk, fontWeight: 600 },
  fieldErr: { gridColumn: '1 / -1', fontSize: 13, color: colors.danger, fontWeight: 600 },
  // campo + mensagem de erro logo abaixo (fora do <label>, para não entrar no nome acessível)
  fieldWrap: { display: 'flex', flexDirection: 'column', gap: space.xs, minWidth: 0 },
  inlineErr: { fontSize: 13, fontWeight: 600, lineHeight: 1.4, color: colors.danger },
  url: { color: colors.textMuted },
  block: {
    display: 'flex',
    flexDirection: 'column',
    gap: space.sm,
    paddingTop: space.md,
    borderTop: `1px solid ${colors.border}`,
  },
  blockTitle: { fontSize: 14, fontWeight: 700 },
  grantOk: { fontSize: 13, color: colors.success, fontWeight: 600 },
  pickRow: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    padding: `${space.sm} 0`,
    borderBottom: `1px solid ${colors.border}`,
    fontSize: 14,
    cursor: 'pointer',
  },
  grantList: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column' },
  // linha de acesso: pessoa + nível escolhido na própria linha (o mesmo controle de Usuários)
  grantRow: {
    flexWrap: 'wrap',
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    padding: `${space.sm} 0`,
    borderBottom: `1px solid ${colors.border}`,
    fontSize: 14,
  },
  grantHead: { flex: '1 1 160px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 },
  grantName: { overflowWrap: 'anywhere' },
  grantWas: { fontSize: 12.5, color: colors.textMuted },
  // barra de salvar: só aparece com alteração pendente
  grantSave: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: space.sm },
  tech: { display: 'flex', flexDirection: 'column', gap: space.xs, paddingTop: space.md, borderTop: `1px solid ${colors.border}` },
  techList: {
    display: 'grid',
    gridTemplateColumns: 'minmax(140px, max-content) 1fr',
    gap: `${space.xs} ${space.md}`,
    margin: 0,
    fontSize: 13,
    '@media (max-width: 640px)': { gridTemplateColumns: '1fr' },
  },
  dt: { color: colors.textMuted, fontWeight: 600 },
  dd: { margin: 0 },

  // formulário: no máximo 2 colunas (1 no celular), dentro de cada Section
  formGrid: {
    gridColumn: '1 / -1',
    display: 'grid',
    gridTemplateColumns: {
      default: 'repeat(2, minmax(0, 1fr))',
      '@media (max-width: 640px)': 'minmax(0, 1fr)',
    },
    gap: space.md,
    alignItems: 'start',
  },
  full: { gridColumn: '1 / -1' },
  envGroup: { gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6 },
  envRow: { display: 'flex', alignItems: 'center', gap: space.md, flexWrap: 'wrap' },
  envLabel: { fontSize: 13, fontWeight: 600, color: colors.text },
  fieldNote: { fontSize: 12.5, color: colors.textMuted, lineHeight: 1.4 },

  // lista densa: uma linha por cliente (grade de tabela), detalhe abre embaixo
  listCard: { padding: 0, overflow: 'hidden' },
  list: { listStyle: 'none', margin: 0, padding: 0 },
  item: { borderBottom: `1px solid ${colors.border}`, ':last-child': { borderBottom: 'none' } },
  itemSaved: { outline: `2px solid ${colors.focus}`, outlineOffset: -2 },
  cols: {
    display: 'grid',
    gridTemplateColumns:
      'minmax(0, 1.5fr) minmax(0, 1.3fr) 72px 96px minmax(0, 0.9fr) minmax(0, 1.5fr) 56px',
    columnGap: space.md,
    alignItems: 'center',
    padding: `${space.sm} ${space.md}`,
  },
  headRow: {
    fontSize: 12.5,
    fontWeight: 600,
    color: colors.textMuted,
    borderBottom: `1px solid ${colors.border}`,
    paddingTop: space.xs,
    paddingBottom: space.xs,
    '@media (max-width: 640px)': { display: 'none' },
  },
  row: {
    '@media (max-width: 640px)': {
      gridTemplateColumns: 'minmax(0, 1fr) auto',
      rowGap: space.xs,
    },
  },
  rowOpen: { backgroundColor: colors.surfaceAlt },
  // fatos da linha: células da grade no desktop, uma linha corrida no celular
  facts: {
    display: { default: 'contents', '@media (max-width: 640px)': 'flex' },
    gridColumn: { default: null, '@media (max-width: 640px)': '1 / -1' },
    flexWrap: 'wrap',
    columnGap: space.md,
    rowGap: 2,
    paddingLeft: { default: 0, '@media (max-width: 640px)': 20 },
  },
  cell: { minWidth: 0, fontSize: 13.5, color: colors.text },
  cellMuted: { color: colors.textMuted },
  cellEmptyMobile: { '@media (max-width: 640px)': { display: 'none' } },
  hostCell: { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 },
  host: {
    fontFamily: fonts.mono,
    fontSize: 12.5,
    color: colors.textMuted,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  health: { fontSize: 12.5, fontVariantNumeric: 'tabular-nums' },
  access: { fontVariantNumeric: 'tabular-nums' },
  // ações em texto: cor de ação explícita (o botão nativo herda preto no tema escuro)
  actionInk: { color: colors.primary },
  actCell: {
    justifySelf: 'end',
    gridRow: { default: null, '@media (max-width: 640px)': 1 },
    gridColumn: { default: null, '@media (max-width: 640px)': 2 },
  },
  toggle: {
    appearance: 'none',
    border: 'none',
    background: 'none',
    color: colors.text,
    padding: `${space.xs} 0`,
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    flexWrap: 'wrap',
    minWidth: 0,
    textAlign: 'left',
    fontSize: 14.5,
    cursor: 'pointer',
    borderRadius: 6,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: 2,
  },
  chev: { width: 12, color: colors.textMuted, flexShrink: 0, transitionProperty: 'transform', transitionDuration: { default: '120ms', '@media (prefers-reduced-motion: reduce)': '0s' } },
  chevOpen: { transform: 'rotate(90deg)' },
  rowName: { fontWeight: 700, overflowWrap: 'anywhere' },
  detail: {
    display: 'flex',
    flexDirection: 'column',
    gap: space.md,
    padding: `${space.sm} ${space.md} ${space.md}`,
    paddingLeft: { default: 36, '@media (max-width: 640px)': space.md },
    backgroundColor: colors.surfaceAlt,
  },
  adminNote: { margin: 0, marginTop: `calc(${space.sm} - ${space.lg})`, lineHeight: 1.5, maxWidth: '68ch', textWrap: 'pretty' },
  skelRow: {
    minHeight: 47,
    boxSizing: 'border-box',
    borderBottom: `1px solid ${colors.border}`,
    ':last-child': { borderBottom: 'none' },
  },
  detailHead: { display: 'flex', gap: space.sm, alignItems: 'center', flexWrap: 'wrap' },
});

const SECRET_LABEL: Record<string, string> = {
  erpUser: 'usuário do ERP',
  erpPassword: 'senha do ERP',
  gwClientId: 'client_id do Gateway',
  gwClientSecret: 'client_secret do Gateway',
  gwToken: 'X-Token do Gateway',
};

// mesmos rótulos da gaveta de acessos em Usuários
const LEVEL_LABEL = { none: 'Sem acesso', read: 'Leitura', write: 'Escrita' } as const;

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
  especial: false,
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
  actClusterInvalidation: '' as '' | 'activate' | 'internal',
  erpUser: '',
  erpPassword: '',
  gwClientId: '',
  gwClientSecret: '',
  gwToken: '',
};

export function Clients({ eu }: { eu: UserPublic }) {
  const [clients, setClients] = useState<ClientPublic[]>([]);
  const [users, setUsers] = useState<UserPublic[]>([]);
  const adminCount = users.filter((u) => u.role === 'admin' && u.active).length;
  const [vpns, setVpns] = useState<VpnNetwork[]>([]);
  // lista de VPN falhou: cliente com VPN não pode aparecer como "direto"
  const [vpnsFailed, setVpnsFailed] = useState(false);
  const [form, setForm] = useState({ ...EMPTY });
  const [editing, setEditing] = useState<ClientPublic | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState<LocatableClass | null>(null);
  const [locateMsg, setLocateMsg] = useState<string | null>(null);
  const [notFound, setNotFound] = useState<{ className: LocatableClass; detail: string } | null>(null);
  const [activatorVer, setActivatorVer] = useState<string>('');
  const [envCustom, setEnvCustom] = useState(false);
  const envRef = useRef<HTMLDivElement>(null);
  const [triedSave, setTriedSave] = useState(false);
  const [confirmActivator, setConfirmActivator] = useState(false);
  const [deleting, setDeleting] = useState<ClientPublic | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [query, setQuery] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  // retrato do formulário ao abrir: fechar com mudanças pede confirmação
  const snapshot = useRef('');

  const envIsProd = isProductionEnv(form.environment);
  const envMissing = triedSave && !form.environment.trim();
  const [notice, setNotice] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  // todas as concessões numa chamada (null = carregando)
  const [allGrants, setAllGrants] = useState<GrantRecord[] | null>(null);
  const [grantsErr, setGrantsErr] = useState<string | null>(null);
  // linha aberta (detalhe: acessos, teste, configuração técnica)
  const [openId, setOpenId] = useState<string | null>(null);
  // Obrigatórios: identificação sempre; credenciais só no cadastro (na edição,
  // em branco = manter as atuais, que não voltam da API).
  type Missing = { key: string; label: string; msg: string };
  // modo só API Gateway: sem URL, usuário e senha do ERP; os dois modos com token pedem as 3 chaves
  const gwOnly = form.apiType === 'gateway';
  const usesGw = form.apiType === 'gateway' || form.apiType === 'legacy_token';
  // na edição, trocar de modo exige as credenciais completas do modo novo (o servidor recusa sem elas)
  const needSecrets = !editing || form.apiType !== editing.apiType;
  const missing: Missing[] = [
    !form.name.trim() && { key: 'name', label: 'Nome', msg: 'Informe o nome do cliente.' },
    !form.environment.trim() && {
      key: 'environment',
      label: 'Ambiente',
      msg: envCustom ? 'Escreva o rótulo do ambiente.' : 'Escolha o ambiente antes de salvar.',
    },
    !gwOnly && !/^https?:\/\/\S+/i.test(form.baseUrl.trim()) && {
      key: 'baseUrl',
      label: 'URL base',
      msg: form.baseUrl.trim()
        ? 'A URL precisa começar com http:// ou https://.'
        : 'Informe a URL base do ERP.',
    },
    needSecrets && !gwOnly && !form.erpUser.trim() && { key: 'erpUser', label: 'Usuário do ERP', msg: 'Informe o usuário do ERP.' },
    needSecrets && !gwOnly && !form.erpPassword && { key: 'erpPassword', label: 'Senha do ERP', msg: 'Informe a senha do ERP.' },
    needSecrets && usesGw && !form.gwClientId.trim() && { key: 'gwClientId', label: 'client_id', msg: 'Informe o client_id.' },
    needSecrets && usesGw && !form.gwClientSecret && { key: 'gwClientSecret', label: 'client_secret', msg: 'Informe o client_secret.' },
    needSecrets && usesGw && !form.gwToken && { key: 'gwToken', label: 'X-Token', msg: 'Informe o X-Token.' },
  ].filter(Boolean) as Missing[];
  // erro de um campo (só depois da primeira tentativa de salvar; some ao corrigir)
  const fieldError = (key: string) =>
    triedSave ? missing.find((m) => m.key === key)?.msg : undefined;
  const errId = (key: string) => `client-form-err-${key}`;
  // atributos do input inválido: aria-invalid, aria-describedby e borda vermelha
  const invalidProps = (key: string) =>
    fieldError(key)
      ? {
          'aria-invalid': true as const,
          'aria-describedby': errId(key),
          style: { borderColor: colors.danger },
        }
      : {};
  const errorText = (key: string) => {
    const msg = fieldError(key);
    return msg ? (
      <span id={errId(key)} {...stylex.props(s.inlineErr)}>
        {msg}
      </span>
    ) : null;
  };
  // formulário com alterações: Voltar do navegador / trocar de tela pergunta antes
  useLeaveGuard(
    formOpen && JSON.stringify(form) !== snapshot.current,
    'O formulário do cliente tem alterações não salvas. Sair mesmo assim?',
  );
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
        setLocateMsg(r.detail);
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
    setLoadErr(null);
    try {
      const [c, u, v] = await Promise.all([
        api.listClients(),
        api.listUsers(),
        api.listVpn().catch(() => null),
      ]);
      setClients(c);
      setUsers(u);
      setVpns(v ?? []);
      setVpnsFailed(v === null);
      setLoaded(true);
      setLoadErr(null);
    } catch (e) {
      setLoadErr(e instanceof ApiError ? e.message : 'Não foi possível carregar os clientes.');
    }
  }
  async function loadGrants() {
    try {
      setAllGrants(await api.listGrants());
      setGrantsErr(null);
    } catch (e) {
      setGrantsErr(e instanceof ApiError ? e.message : 'Não foi possível carregar quem tem acesso.');
      setAllGrants((g) => g ?? []);
    }
  }
  useEffect(() => {
    load();
    loadGrants();
  }, []);
  const grantsByClient = useMemo(() => {
    const m = new Map<string, GrantRecord[]>();
    for (const g of allGrants ?? []) m.set(g.clientId, [...(m.get(g.clientId) ?? []), g]);
    return m;
  }, [allGrants]);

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
      especial: !!c.especial,
      // cliente API Gateway: a URL gravada é a do Gateway; ao mudar para legado, pede a do ERP
      baseUrl: c.apiType === 'gateway' ? '' : c.baseUrl,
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
      actClusterInvalidation: c.activator?.clusterInvalidation ?? '',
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
    if (missing.length > 0) {
      // leva o foco ao primeiro campo que falta (o resumo fica no rodapé)
      const first = missing[0].key;
      const el =
        first === 'environment' && !envCustom
          ? envRef.current?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')
          : document.querySelector<HTMLElement>(`[data-field="${first}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el?.focus({ preventScroll: true });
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
        apiType: form.apiType,
      };
      if (editing) dto.versao = editing.updatedAt;
      if (eu.role === 'admin') dto.especial = form.especial;
      // no modo API Gateway o ERP não tem URL própria, nem usuário e senha
      if (!gwOnly) dto.baseUrl = form.baseUrl.trim();
      // banco: no cadastro só se escolhido; na edição '' limpa (null)
      if (form.databaseType) dto.databaseType = form.databaseType;
      else if (editing) dto.databaseType = null;
      // Segredos: no cadastro são obrigatórios; na edição só se preenchidos
      // (em branco = manter os atuais, que não voltam da API).
      if (!gwOnly && (!editing || form.erpUser)) dto.erpUser = form.erpUser;
      if (!gwOnly && (!editing || form.erpPassword)) dto.erpPassword = form.erpPassword;
      dto.vpnNetworkId = gwOnly ? '' : form.vpnNetworkId; // '' = sem rede / desvincula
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
          ...(form.actClusterInvalidation
            ? { clusterInvalidation: form.actClusterInvalidation }
            : {}),
        };
      } else if (editing) {
        dto.activator = null; // na edição, limpar o ativador
      }
      if (usesGw) {
        if (!editing || form.gwClientId) dto.gwClientId = form.gwClientId;
        if (!editing || form.gwClientSecret) dto.gwClientSecret = form.gwClientSecret;
        if (!editing || form.gwToken) dto.gwToken = form.gwToken;
      }
      const saved = editing
        ? await api.updateClient(editing.id, dto)
        : await api.createClient(dto);
      setNotice(
        editing
          ? `Alterações em ${saved.name} salvas.`
          : `Cliente ${saved.name} cadastrado. Agora conceda acesso a quem vai conectar agentes a ele.`,
      );
      setSavedId(saved.id);
      setOpenId(saved.id);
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
            ? 'Não foi possível salvar as alterações.'
            : 'Não foi possível cadastrar o cliente.',
      );
      // alguém mudou o cliente: ao reabrir, o formulário traz a versão atual
      if (e instanceof ApiError && e.status === 409) await load();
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
      <PageHeader
        title="Clientes"
        lede="Cada ERP e ambiente que o MCP alcança, e quem tem acesso a cada um."
        actions={
          // lista vazia: o estado vazio já traz o único botão principal
          loaded && clients.length === 0 ? undefined : (
            <>
              <div {...stylex.props(s.search)}>
                <Input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Buscar nome, ambiente ou URL"
                  aria-label="Buscar clientes"
                  disabled={!!loadErr}
                />
              </div>
              <Button variant="primary" onClick={openNew}>
                Novo cliente
              </Button>
            </>
          )
        }
      />
      {err && !formOpen && <Alert kind="err">{err}</Alert>}
      {notice && !formOpen && <Alert kind="ok">{notice}</Alert>}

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
            {(err || (triedSave && missing.length > 0)) && (
              <span {...stylex.props(s.footErr)} role="alert">
                {err ??
                  (missing.length === 1
                    ? 'Falta preencher 1 campo obrigatório.'
                    : `Faltam ${missing.length} campos obrigatórios.`)}
              </span>
            )}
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
          <span {...stylex.props(ui.muted)}>
            Campos com * são obrigatórios
            {editing
              ? '. Senhas e segredos não voltam para a tela: deixe em branco para manter os atuais.'
              : '.'}
            {editing && eu.role === 'gerente' &&
              ' Para mudar o endereço, o tipo de API ou a VPN, digite de novo as credenciais.'}
          </span>
          {locateMsg && <Alert kind="ok">{locateMsg}</Alert>}
          <Section title="Identificação" desc="Como o cliente aparece no portal e no MCP.">
            <div {...stylex.props(s.formGrid)}>
              <div {...stylex.props(s.fieldWrap)}>
                <Field
                  label="Nome / empresa *"
                  hint="Nome do cliente ou empresa. Serve só para identificar este cadastro no portal."
                >
                  <Input
                    value={form.name}
                    data-field="name"
                    {...invalidProps('name')}
                    onChange={(e) => set('name', e.target.value)}
                    placeholder="ex.: Zapi"
                  />
                </Field>
                {errorText('name')}
              </div>
              <div ref={envRef} {...stylex.props(s.envGroup)}>
                <span {...stylex.props(s.envLabel)}>Ambiente *</span>
                <div {...stylex.props(s.envRow)}>
                  <Segmented
                    label="Ambiente"
                    invalid={envMissing && !envCustom}
                    describedBy={envMissing && !envCustom ? errId('environment') : undefined}
                    value={
                      envCustom
                        ? null
                        : ENV_PRESETS.find((p) => p.value === form.environment.trim().toLowerCase())
                            ?.value ?? null
                    }
                    onChange={(id) => {
                      setEnvCustom(false);
                      set('environment', id);
                    }}
                    items={ENV_PRESETS.map((p) => ({
                      id: p.value as string,
                      label: p.label,
                      tone: isProductionEnv(p.value) ? ('prod' as const) : undefined,
                    }))}
                  />
                  {!envCustom && (
                    <button
                      type="button"
                      onClick={() => {
                        setEnvCustom(true);
                        set('environment', '');
                      }}
                      {...stylex.props(ui.textAction, s.actionInk)}
                    >
                      Outro rótulo…
                    </button>
                  )}
                </div>
                <span {...stylex.props(s.fieldNote)}>
                  Produção marca o cliente em todo o portal e no MCP, e pede confirmação antes de
                  conceder escrita ou ligar o ativador.
                </span>
              </div>
              {envCustom && (
                <Field
                  label="Rótulo do ambiente"
                  hint="Texto livre, para um nome próprio (ex.: produção filial SP). Se contiver “produção”, “production” ou “prod”, o portal e o MCP tratam como produção."
                >
                  <Input
                    value={form.environment}
                    onChange={(e) => set('environment', e.target.value)}
                    data-field="environment"
                    {...invalidProps('environment')}
                    autoFocus
                  />
                </Field>
              )}
              {envCustom && form.environment.trim() && (
                <span {...stylex.props(s.envNote, envIsProd && s.envNoteProd)} role="status">
                  <EnvBadge environment={form.environment} />
                  {envIsProd
                    ? 'Tratado como produção: concessão de escrita e ativador pedem confirmação.'
                    : 'Não é tratado como produção.'}
                </span>
              )}
              {envMissing && (
                <span id={errId('environment')} {...stylex.props(s.fieldErr)}>
                  {fieldError('environment')}
                </span>
              )}
              {eu.role === 'admin' && (
                <div {...stylex.props(s.fieldWrap)}>
                  <label {...stylex.props(s.pickRow)}>
                    <input
                      type="checkbox"
                      checked={form.especial}
                      onChange={(e) => set('especial', e.target.checked)}
                      aria-describedby="especial-ajuda"
                    />
                    <span>Cliente Especial</span>
                  </label>
                  <span id="especial-ajuda" {...stylex.props(ui.muted)}>
                    Só o Master vê e usa este cliente e a VPN dele. Para todos os outros ele some do portal, do MCP e do
                    WhatsApp, mesmo para quem já tinha acesso.
                  </span>
                </div>
              )}
            </div>
          </Section>

          <Section
            title="Conexão"
            desc="Por onde o MCP alcança o ERP."
            divider
          >
            <div {...stylex.props(s.formGrid)}>
              {!gwOnly && (
              <div {...stylex.props(s.full, s.fieldWrap)}>
                <Field
                  label="URL base do ERP *"
                  hint={
                    <>
                      Endereço do ERP terminando em <code {...stylex.props(ui.mono, ui.monoWords)}>/mge</code> (ex.:{' '}
                      <code {...stylex.props(ui.mono, ui.monoWords)}>https://erp.cliente.com.br/mge</code>). É validado contra a
                      credencial e a rede.
                    </>
                  }
                >
                  <Input
                    mono
                    value={form.baseUrl}
                    data-field="baseUrl"
                    {...invalidProps('baseUrl')}
                    onChange={(e) => set('baseUrl', e.target.value)}
                  />
                </Field>
                {errorText('baseUrl')}
              </div>
              )}
              <Field
                label="Tipo de API"
                hint="Legada: o MCP entra no ERP com usuário e senha. Legada + token: o mesmo login, com o token do Gateway anexado quando o ERP exige. API Gateway: só pelo api.sankhya.com.br, com client_id, client_secret e X-Token, sem URL, usuário e senha do ERP; quem age é o usuário de integração do token."
              >
                <select
                  value={form.apiType}
                  onChange={(e) => set('apiType', e.target.value as ApiType)}
                  {...stylex.props(ui.input)}
                >
                  <option value="legacy">Legada (usuário e senha)</option>
                  <option value="legacy_token">Legada + token do Gateway</option>
                  <option value="gateway">API Gateway (sem usuário e senha)</option>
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
              {!gwOnly && (
              <div {...stylex.props(s.full)}>
                <Field
                  label="Rede VPN"
                  hint="Se o ERP fica numa rede interna (LAN), escolha a VPN que o alcança. O MCP só entra no ERP quando essa VPN está conectada (em Redes VPN). Se é acessível direto pela internet, deixe em “Nenhuma”."
                >
                  <select
                    value={form.vpnNetworkId}
                    onChange={(e) => set('vpnNetworkId', e.target.value)}
                    {...stylex.props(ui.input)}
                  >
                    <option value="">Nenhuma (acesso direto pela internet)</option>
                    {form.vpnNetworkId && !vpns.some((v) => v.id === form.vpnNetworkId) && (
                      <option value={form.vpnNetworkId}>
                        {vpnsFailed ? 'Rede atual (lista de VPN não carregada)' : 'Rede atual (não encontrada)'}
                      </option>
                    )}
                    {vpns.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} ({v.gateway})
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              )}
            </div>
          </Section>

          <Section
            title="Credenciais"
            desc="Com que usuário o MCP entra no ERP."
            divider
          >
            <div {...stylex.props(s.formGrid)}>
              {gwOnly && (
                <span {...stylex.props(s.full, s.fieldNote)}>
                  No modo API Gateway o MCP não entra com usuário e senha: quem age no ERP é o usuário de integração
                  definido no token (tela Configurações Gateway do Sankhya).
                </span>
              )}
              {!gwOnly && (<>
              <div {...stylex.props(s.fieldWrap)}>
                <Field
                  label={editing ? 'Usuário do ERP' : 'Usuário do ERP *'}
                  hint="Usuário com que o MCP entra no ERP (ex.: SUP)."
                >
                  <Input
                    value={form.erpUser}
                    data-field="erpUser"
                    autoComplete="off"
                    placeholder={editing ? 'deixe em branco para manter' : undefined}
                    {...invalidProps('erpUser')}
                    onChange={(e) => set('erpUser', e.target.value)}
                  />
                </Field>
                {errorText('erpUser')}
              </div>
              <div {...stylex.props(s.fieldWrap)}>
                <Field label={editing ? 'Senha do ERP' : 'Senha do ERP *'}>
                  <Input
                    type="password"
                    value={form.erpPassword}
                    data-field="erpPassword"
                    autoComplete="new-password"
                    placeholder={editing ? 'deixe em branco para manter' : undefined}
                    {...invalidProps('erpPassword')}
                    onChange={(e) => set('erpPassword', e.target.value)}
                  />
                </Field>
                {errorText('erpPassword')}
                <span {...stylex.props(s.fieldNote)}>
                  Guardada cifrada no cofre; a tela nunca mostra o valor de volta.
                  {editing && ' Em branco, o usuário e a senha atuais continuam valendo.'}
                </span>
              </div>
              </>)}
              {usesGw && (
                <>
                  <div {...stylex.props(s.fieldWrap)}>
                    <Field
                      label="client_id do Gateway"
                      hint="Identificador do aplicativo no Autenticador (API Gateway) do ERP."
                    >
                      <Input
                        value={form.gwClientId}
                        data-field="gwClientId"
                        autoComplete="off"
                        placeholder={editing ? 'deixe em branco para manter' : undefined}
                        {...invalidProps('gwClientId')}
                        onChange={(e) => set('gwClientId', e.target.value)}
                      />
                    </Field>
                    {errorText('gwClientId')}
                  </div>
                  <div {...stylex.props(s.fieldWrap)}>
                    <Field
                      label="client_secret do Gateway"
                      hint="Segredo do aplicativo no Autenticador. Guardado cifrado no cofre."
                    >
                      <Input
                        type="password"
                        value={form.gwClientSecret}
                        data-field="gwClientSecret"
                        autoComplete="new-password"
                        placeholder={editing ? 'deixe em branco para manter' : undefined}
                        {...invalidProps('gwClientSecret')}
                        onChange={(e) => set('gwClientSecret', e.target.value)}
                      />
                    </Field>
                    {errorText('gwClientSecret')}
                  </div>
                  <div {...stylex.props(s.fieldWrap)}>
                    <Field
                      label="X-Token do Gateway"
                      hint="Token emitido pelo Autenticador, enviado no cabeçalho das chamadas. Guardado cifrado."
                    >
                      <Input
                        type="password"
                        value={form.gwToken}
                        data-field="gwToken"
                        autoComplete="new-password"
                        placeholder={editing ? 'deixe em branco para manter' : undefined}
                        {...invalidProps('gwToken')}
                        onChange={(e) => set('gwToken', e.target.value)}
                      />
                    </Field>
                    {errorText('gwToken')}
                  </div>
                </>
              )}
            </div>
          </Section>

          <Section
            title="Escrita de dicionário — opcional"
            desc="Como o MCP grava campos, botões e eventos. Para criar campos na versão 4.36 do Sankhya é preciso gravar por dentro do ERP, usando o Botão de Ação. Clique em “Localizar no ERP” para preencher automaticamente."
            divider
            collapsible
            defaultOpen={!!form.relayActionId || !!form.writeStrategy}
          >
            <div {...stylex.props(s.formGrid)}>
              <div {...stylex.props(s.full)}>
                <Field
                  label="Botão de gravação no ERP"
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
              </div>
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
            </div>
          </Section>

          <Section
            title="Ativador de caches — opcional"
            desc="Componente Java que ativa JARs de módulo e recarrega as personalizações do ERP sem reiniciar. O cluster e os nós do ERP são descobertos sozinhos na primeira execução."
            divider
            collapsible
            defaultOpen={!!form.actActionId}
          >
            <div {...stylex.props(s.formGrid)}>
              <div {...stylex.props(s.full)}>
                <Field
                  label="Botão do ativador no ERP"
                  hint="ID do Botão de Ação (IDBTNACAO) do ModuleActivationAction no ERP. Use “Localizar no ERP” para achar com as credenciais informadas (preenche também o módulo). Vazio = cliente sem ativador."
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
              </div>
              <Field
                label="Módulo do ativador"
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
                  <option value="nao">Ainda não — só descobrir os nós do ERP</option>
                  <option value="sim">Sim — recarregar caches e ativar JAR</option>
                </select>
              </Field>
              {form.actCluster && (
                <Field
                  label="Invalidação em cluster"
                  hint="Como o upload invalida o cache nos outros nós. “ACTIVATE” usa o handshake por nó (precisa do registro por nó/VPN). “Interna (sem VPN)” faz o fan-out por dentro do ERP a partir do nó atendente — exige o ativador 1.5.0+ e a credencial de serviço via -Ddm.mcp.nodeauth.* em cada nó. Na dúvida, deixe em ACTIVATE."
                >
                  <select
                    value={form.actClusterInvalidation || 'activate'}
                    onChange={(e) =>
                      set(
                        'actClusterInvalidation',
                        e.target.value as typeof form.actClusterInvalidation,
                      )
                    }
                    {...stylex.props(ui.input)}
                  >
                    <option value="activate">ACTIVATE — handshake por nó (padrão)</option>
                    <option value="internal">Interna (sem VPN) — fan-out por dentro do ERP</option>
                  </select>
                </Field>
              )}
            </div>
          </Section>
        </div>
      </Drawer>

      {loadErr && <LoadError message={loadErr} onRetry={load} />}
      {!loaded && !loadErr && (
        <Card xstyle={s.listCard}>
          <div aria-busy="true" aria-label="Carregando clientes" role="region">
            <div {...stylex.props(s.cols, s.headRow)} aria-hidden="true">
              <span>Cliente</span>
              <span>Endereço</span>
              <span>API</span>
              <span>Banco</span>
              <span>VPN</span>
              <span>Acesso</span>
              <span />
            </div>
            {[0, 1, 2].map((i) => (
              <div key={i} {...stylex.props(s.cols, s.row, s.skelRow)} aria-hidden="true">
                <span {...stylex.props(s.hostCell)}>
                  <Skeleton width="60%" height={14} />
                </span>
                <span {...stylex.props(s.facts)}>
                  <Skeleton width="80%" />
                  <Skeleton width={40} />
                  <Skeleton width={56} />
                  <Skeleton width="60%" />
                  <Skeleton width="75%" />
                </span>
                <span {...stylex.props(s.actCell)}>
                  <Skeleton width={40} />
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}
      {grantsErr && <Alert kind="err">{grantsErr}</Alert>}
      {visible.length > 0 && (
        <Card xstyle={s.listCard}>
          <div {...stylex.props(s.cols, s.headRow)} aria-hidden="true">
            <span>Cliente</span>
            <span>Endereço</span>
            <span>API</span>
            <span>Banco</span>
            <span>VPN</span>
            <span>Acesso</span>
            <span />
          </div>
          <ul
            {...stylex.props(s.list)}
            aria-label="Clientes cadastrados"
            aria-describedby={adminCount > 0 ? 'clients-admin-note' : undefined}
          >
            {visible.map((c) => (
              <ClientRow
                key={c.id}
                eu={eu}
                client={c}
                users={users}
                vpns={vpns}
                vpnsFailed={vpnsFailed}
                grants={allGrants === null ? null : c.especial ? [] : (grantsByClient.get(c.id) ?? []).filter((g) => precisaDeConcessao(users.find((u) => u.id === g.userId)?.role ?? 'leitor'))}
                open={openId === c.id}
                onToggle={() => setOpenId((cur) => (cur === c.id ? null : c.id))}
                editing={editing?.id === c.id}
                highlight={savedId === c.id}
                onEdit={() => startEdit(c)}
                onGrantsChanged={loadGrants}
              />
            ))}
          </ul>
        </Card>
      )}
      {/* escrita implícita dos admins: dita uma vez, junto da coluna Acesso */}
      {visible.length > 0 && adminCount > 0 && (
        <p id="clients-admin-note" {...stylex.props(ui.muted, s.adminNote)}>
          O acesso de cada cliente não conta Master e administradores: eles têm escrita, inclusive em
          produção, sem concessão. Cliente Especial é só do Master.
        </p>
      )}
      {loaded && clients.length > 0 && visible.length === 0 && (
        <Card>
          <div {...stylex.props(ui.stack)}>
            <span>Nenhum cliente para “{query.trim()}”.</span>
            <div>
              <button
                type="button"
                onClick={() => setQuery('')}
                {...stylex.props(ui.textAction, s.actionInk)}
              >
                Limpar busca
              </button>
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
                número do botão (IDBTNACAO) manualmente.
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

/** Host da URL base para a linha (o endereço completo vai no title e no detalhe). */
function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

function ClientRow({
  eu,
  client,
  users,
  vpns,
  vpnsFailed,
  grants: grantsProp,
  open,
  onToggle,
  editing,
  highlight,
  onEdit,
  onGrantsChanged,
}: {
  eu: UserPublic;
  client: ClientPublic;
  users: UserPublic[];
  vpns: VpnNetwork[];
  /** a lista de VPN não carregou: id sem rede vira "não carregada", não "direto" */
  vpnsFailed: boolean;
  /** concessões deste cliente (vêm da página numa chamada só); null = carregando */
  grants: GrantRecord[] | null;
  open: boolean;
  onToggle: () => void;
  editing: boolean;
  highlight?: boolean;
  onEdit: () => void;
  onGrantsChanged: () => Promise<void>;
}) {
  const vpn = client.vpnNetworkId
    ? vpns.find((v) => v.id === client.vpnNetworkId)
    : undefined;
  const grantsLoaded = grantsProp !== null;
  const grants = grantsProp ?? [];
  const writers = grants.filter((g) => g.access === 'write').length;
  // retorno da última mudança de acesso (some na próxima ação)
  const [grantMsg, setGrantMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [live, setLive] = useState<TestResult | null>(null);
  const [hist, setHist] = useState<TestHistory | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const loadGrants = onGrantsChanged;
  // último teste: só o que já existe no estado (rodado nesta sessão); nada inventado
  const lastTest = live
    ? { at: live.finishedAt, ok: live.ok }
    : hist?.snapshot
      ? { at: hist.snapshot.updatedAt, ok: hist.snapshot.ok }
      : null;
  const detailId = `cli-${client.id}-detalhe`;

  const userName = (id: string) => users.find((u) => u.id === id)?.username ?? id;
  const concede = podeConceder(client);
  // só o Master vê quem cadastrou; sem registro (clientes antigos), foi ele
  const autor = !client.createdBy
    ? 'Master'
    : users.find((u) => u.id === client.createdBy)?.username ?? 'usuário excluído';
  const isProd = isProductionEnv(client.environment);
  const where = `${client.name} · ${envLabel(client.environment)}`;
  // nível por pessoa, editado na linha; nada muda até salvar (como em Usuários)
  const [staged, setStaged] = useState<Record<string, 'none' | 'read' | 'write'>>({});
  const [confirmSave, setConfirmSave] = useState<'prod' | 'remove' | null>(null);
  const [grantBusy, setGrantBusy] = useState(false);
  // recém-salvo: rola até a linha e destaca, para o fim do cadastro ser visível
  const cardRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (highlight) cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [highlight]);
  // concessão unificada: painel "cliente → pessoas" (o mesmo padrão de Usuários)
  const [granting, setGranting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkAccess, setBulkAccess] = useState<'read' | 'write'>('read');
  const [pendingGrant, setPendingGrant] = useState<{ userIds: string[]; access: 'read' | 'write' } | null>(null);
  // admin tem escrita implícita (dito no topo da página); não entra na concessão
  const grantable = users.filter(
    (u) => precisaDeConcessao(u.role) && u.active,
  );

  /** Escrita em produção passa por confirmação nomeando pessoas e cliente. */
  function requestApply(userIds: string[], acc: 'read' | 'write') {
    if (userIds.length === 0) return;
    if (acc === 'write' && isProd) setPendingGrant({ userIds, access: acc });
    else applyGrant(userIds, acc);
  }

  async function applyGrant(userIds: string[], acc: 'read' | 'write') {
    setPendingGrant(null);
    setErr(null);
    setGrantMsg(null);
    setGrantBusy(true);
    const done: string[] = [];
    try {
      // a API faz upsert: conceder de novo só ajusta o nível
      for (const id of userIds) {
        await api.createGrant(id, client.id, acc);
        done.push(id);
      }
      setGranting(false);
      setPicked(new Set());
      await loadGrants();
      setGrantMsg(
        `${userIds.length === 1 ? userName(userIds[0]) + ' agora tem' : `${userIds.length} pessoas agora têm`} ${
          acc === 'write' ? 'leitura e escrita' : 'só leitura'
        } em ${where}.`,
      );
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : 'Não foi possível conceder o acesso.';
      setErr(
        done.length > 0
          ? `${msg} Já concedido para: ${done.map(userName).join(', ')}.`
          : msg,
      );
      await loadGrants();
    } finally {
      setGrantBusy(false);
    }
  }

  // só o que difere do que está gravado vira chamada à API
  const changes = grants
    .filter((g) => staged[g.userId] !== undefined && staged[g.userId] !== g.access)
    .map((g) => ({ userId: g.userId, grant: g, from: g.access, to: staged[g.userId] }));
  const prodWrites = isProd ? changes.filter((x) => x.to === 'write') : [];
  const removals = changes.filter((x) => x.to === 'none');
  // tirar escrita de quem já grava é um rebaixamento
  const downgrades = changes.filter((x) => x.from === 'write' && x.to === 'read');
  const prodNames = (pendingGrant ? pendingGrant.userIds : prodWrites.map((x) => x.userId)).map(userName);

  function requestSave() {
    if (changes.length === 0) return;
    if (prodWrites.length > 0) setConfirmSave('prod');
    else if (removals.length > 0) setConfirmSave('remove');
    else saveGrants();
  }

  async function saveGrants() {
    setConfirmSave(null);
    setErr(null);
    setGrantMsg(null);
    setGrantBusy(true);
    const done: string[] = [];
    try {
      for (const x of changes) {
        if (x.to === 'none') await api.deleteGrant(x.grant.id);
        // a API faz upsert: conceder de novo só ajusta o nível
        else await api.createGrant(x.userId, client.id, x.to);
        done.push(x.userId);
      }
      const granted = changes.length - removals.length;
      const parts = [
        granted > 0 ? `${granted} ${granted === 1 ? 'pessoa alterada' : 'pessoas alteradas'}` : null,
        removals.length > 0 ? `${removals.length} ${removals.length === 1 ? 'acesso removido' : 'acessos removidos'}` : null,
      ].filter(Boolean);
      setStaged({});
      await loadGrants();
      setGrantMsg(`Acessos a ${where} salvos: ${parts.join(', ')}.`);
    } catch (e) {
      const why = e instanceof ApiError ? e.message : 'falha de conexão';
      // diz o que já foi aplicado; o resto continua pendente na linha
      setErr(
        done.length > 0
          ? `Parou no meio: ${why} Já aplicado: ${done.map(userName).join(', ')}. Os demais continuam pendentes; tente de novo.`
          : why,
      );
      setStaged((prev) => {
        const next = { ...prev };
        for (const id of done) delete next[id];
        return next;
      });
      await loadGrants();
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
    <li ref={cardRef} {...stylex.props(s.item, highlight && s.itemSaved)}>
      {/* linha: identidade, conexão, saúde e quem acessa; o resto abre no detalhe */}
      <div {...stylex.props(s.cols, s.row, open && s.rowOpen)}>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={detailId}
          {...stylex.props(s.toggle)}
        >
          <svg viewBox="0 0 12 12" aria-hidden="true" {...stylex.props(s.chev, open && s.chevOpen)}>
            <path d="M4 2.5 7.5 6 4 9.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span {...stylex.props(s.rowName)}>{client.name}</span>
          <EnvBadge environment={client.environment} />
          {!client.active && <Badge tone="off">inativo</Badge>}
          {client.especial && <Badge>Cliente Especial</Badge>}
        </button>
        <div {...stylex.props(s.facts)}>
          <span {...stylex.props(s.cell, s.hostCell)}>
            <span {...stylex.props(s.host)} title={client.baseUrl}>
              {hostOf(client.baseUrl)}
            </span>
            {lastTest && (
              <span {...stylex.props(s.health)} title={new Date(lastTest.at).toLocaleString('pt-BR')}>
                <Status tone={lastTest.ok ? 'ok' : 'err'}>
                  {lastTest.ok ? 'ok' : 'falhou'} {relTime(lastTest.at)}
                </Status>
              </span>
            )}
          </span>
          <span {...stylex.props(s.cell)}>{apiTypeLabel(client.apiType)}</span>
          <span {...stylex.props(s.cell)}>
            {client.databaseType === 'oracle' ? (
              'Oracle'
            ) : client.databaseType === 'sqlserver' ? (
              'SQL Server'
            ) : (
              <span title="Sem o banco, o MCP recusa gravações de botões, eventos e JARs">
                <Status tone="warn">sem banco</Status>
              </span>
            )}
          </span>
          <span
            {...stylex.props(s.cell, !vpn && s.cellMuted, !client.vpnNetworkId && s.cellEmptyMobile)}
            title={!vpn && client.vpnNetworkId ? client.vpnNetworkId : undefined}
          >
            {vpn ? (
              vpn.status === 'down' ? (
                <Status tone="err">VPN {vpn.label} fora do ar</Status>
              ) : (
                `VPN ${vpn.label}`
              )
            ) : client.vpnNetworkId ? (
              vpnsFailed ? 'VPN (não carregada)' : 'VPN (não encontrada)'
            ) : (
              'direto'
            )}
          </span>
          <span {...stylex.props(s.cell, s.cellMuted, s.access)}>
            {!grantsLoaded
              ? 'carregando…'
              : grants.length === 0
                ? client.especial ? 'só o Master' : eu.role === 'admin' ? 'Master e administradores' : 'administradores'
                : `${grants.length} ${grants.length === 1 ? 'pessoa' : 'pessoas'}${
                    writers > 0 ? ` · ${writers} com escrita` : ' · só leitura'
                  }`}
          </span>
        </div>
        <span {...stylex.props(s.actCell)}>
          {podeEditar(client) && (
            <button type="button" onClick={onEdit} {...stylex.props(ui.textAction, s.actionInk)}>
              {editing ? 'Editando…' : 'Editar'}
            </button>
          )}
        </span>
      </div>

      {open && (
      <div id={detailId} {...stylex.props(s.detail)}>
        <div {...stylex.props(s.detailHead)}>
          <span {...stylex.props(ui.mono, ui.monoWords, s.url, ui.grow)}>{breakableUrl(client.baseUrl)}</span>
          <Button variant="ghost" onClick={runTest} disabled={testing}>
            {testing ? 'Testando…' : 'Testar conexão'}
          </Button>
        </div>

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
            {concede && (
              <Button
                variant="ghost"
                onClick={() => {
                  setPicked(new Set());
                  setBulkAccess('read');
                  setGranting(true);
                }}
              >
                Conceder acesso
              </Button>
            )}
          </div>
          {grantMsg && (
            <span {...stylex.props(s.grantOk)} role="status">
              {grantMsg}
            </span>
          )}
          {!grantsLoaded ? (
            <span {...stylex.props(ui.muted)} role="status">
              Carregando quem tem acesso…
            </span>
          ) : grants.length === 0 ? (
            <span {...stylex.props(ui.muted)}>
              {client.especial
                ? 'Cliente Especial: só o Master. Quem já tinha acesso volta a ter se você desmarcar.'
                : eu.role === 'admin'
                  ? 'Só o Master e os administradores. Nenhuma concessão para outras pessoas ainda.'
                  : 'Só os administradores. Nenhuma concessão para outras pessoas ainda.'}
            </span>
          ) : (
            <>
              {downgrades.length > 0 && (
                <Alert kind="warn">
                  Rebaixa para só leitura: <strong>{downgrades.map((x) => userName(x.userId)).join(', ')}</strong>.
                  Os agentes {downgrades.length === 1 ? 'dessa pessoa' : 'dessas pessoas'} deixam de gravar
                  neste cliente.
                </Alert>
              )}
              <ul {...stylex.props(s.grantList)}>
                {grants.map((g) => {
                  const now = staged[g.userId] ?? g.access;
                  return (
                    <li key={g.id} {...stylex.props(s.grantRow)}>
                      <span {...stylex.props(s.grantHead)}>
                        <span {...stylex.props(s.grantName)}>{userName(g.userId)}</span>
                        {now !== g.access && (
                          <span {...stylex.props(s.grantWas)}>Antes: {LEVEL_LABEL[g.access]}</span>
                        )}
                      </span>
                      {!concede ? (
                        <span {...stylex.props(ui.rowWrap)}>
                          <AccessBadge access={g.access} />
                        </span>
                      ) : (
                      <Segmented<'none' | 'read' | 'write'>
                        label={`Acesso de ${userName(g.userId)} a ${where}`}
                        value={now}
                        onChange={(v) =>
                          setStaged((prev) => {
                            const next = { ...prev };
                            if (v === g.access) delete next[g.userId];
                            else next[g.userId] = v;
                            return next;
                          })
                        }
                        items={[
                          { id: 'none', label: LEVEL_LABEL.none },
                          { id: 'read', label: LEVEL_LABEL.read },
                          { id: 'write', label: LEVEL_LABEL.write, tone: isProd ? 'prod' : 'warn' },
                        ]}
                      />
                      )}
                    </li>
                  );
                })}
              </ul>
              {changes.length > 0 && (
                <div {...stylex.props(s.grantSave)}>
                  <Button variant="primary" onClick={requestSave} disabled={grantBusy}>
                    {grantBusy ? 'Salvando…' : 'Salvar acessos'}
                  </Button>
                  <Button variant="ghost" onClick={() => setStaged({})} disabled={grantBusy}>
                    Descartar
                  </Button>
                  <span {...stylex.props(ui.muted)} aria-live="polite">
                    {`${changes.length} ${changes.length === 1 ? 'alteração pendente' : 'alterações pendentes'}`}
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        <Drawer
          open={granting}
          onClose={() => !grantBusy && setGranting(false)}
          size="sm"
          title={
            <span {...stylex.props(ui.rowWrap)}>
              Conceder acesso a {client.name} <EnvBadge environment={client.environment} />
            </span>
          }
          footer={
            <>
              <Button
                variant="primary"
                onClick={() => requestApply([...picked], bulkAccess)}
                disabled={grantBusy || picked.size === 0}
              >
                {grantBusy
                  ? 'Concedendo…'
                  : picked.size === 0
                    ? 'Escolha as pessoas'
                    : `Conceder a ${picked.size} ${picked.size === 1 ? 'pessoa' : 'pessoas'}`}
              </Button>
              <Button variant="ghost" onClick={() => setGranting(false)} disabled={grantBusy}>
                Cancelar
              </Button>
            </>
          }
        >
          <Field label="Nível de acesso">
            <select
              value={bulkAccess}
              onChange={(e) => setBulkAccess(e.target.value as 'read' | 'write')}
              {...stylex.props(ui.input)}
            >
              <option value="read">Só leitura</option>
              <option value="write">{isProd ? 'Leitura e escrita (produção)' : 'Leitura e escrita'}</option>
            </select>
          </Field>
          <span {...stylex.props(ui.muted)}>
            Quem já tem acesso fica com o nível escolhido aqui.
            {eu.role === 'admin' ? ' Master e administradores não aparecem: já têm escrita.' : ' Administradores não aparecem: já têm escrita.'}
          </span>
          <ul {...stylex.props(s.grantList)}>
            {grantable.map((u) => {
              const current = grants.find((g) => g.userId === u.id);
              return (
                <li key={u.id}>
                  <label {...stylex.props(s.pickRow)}>
                    <input
                      type="checkbox"
                      checked={picked.has(u.id)}
                      onChange={() =>
                        setPicked((prev) => {
                          const next = new Set(prev);
                          next.has(u.id) ? next.delete(u.id) : next.add(u.id);
                          return next;
                        })
                      }
                    />
                    <span {...stylex.props(ui.grow)}>
                      {u.username} <span {...stylex.props(ui.muted)}>({roleLabel(u.role)})</span>
                    </span>
                    {current && <AccessBadge access={current.access} />}
                  </label>
                </li>
              );
            })}
            {grantable.length === 0 && (
              <li>
                <span {...stylex.props(ui.muted)}>
                  Nenhum operador ou leitor ativo. Crie usuários em Usuários.
                </span>
              </li>
            )}
          </ul>
        </Drawer>

        {/* configuração técnica: recolhida, em linguagem clara */}
        <div {...stylex.props(s.tech)}>
          <span {...stylex.props(s.blockTitle)}>Configuração técnica</span>
          <dl {...stylex.props(s.techList)}>
            {eu.role === 'admin' && (
              <>
                <dt {...stylex.props(s.dt)}>Cadastrado por</dt>
                <dd {...stylex.props(s.dd)}>{autor}</dd>
              </>
            )}
            <dt {...stylex.props(s.dt)}>API</dt>
            <dd {...stylex.props(s.dd)}>
              {apiTypeLabel(client.apiType)}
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
                ? ` (ID ${client.relayActionId})`
                : (client.writeStrategy ?? 'auto') === 'direct'
                  ? ''
                  : ', mas o botão ainda não foi configurado'}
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
        </div>

        <ConfirmDialog
          open={pendingGrant !== null || confirmSave === 'prod'}
          tone="prod"
          title={
            pendingGrant || confirmSave === 'prod'
              ? `Liberar escrita em produção para ${prodNames.join(', ')}?`
              : ''
          }
          confirmLabel="Conceder escrita em produção"
          busy={grantBusy}
          onConfirm={() =>
            pendingGrant ? applyGrant(pendingGrant.userIds, pendingGrant.access) : saveGrants()
          }
          onCancel={() => {
            setPendingGrant(null);
            setConfirmSave(null);
          }}
        >
          <span>
            {prodNames.length === 1 ? 'Essa pessoa poderá' : 'Essas pessoas poderão'},
            pelo agente, gravar no ERP de <strong>{where}</strong>: subir JARs, alterar botões,
            eventos e campos.
          </span>
          <Alert kind="warn">
            Ambiente de <strong>produção</strong>, e esta concessão é a única trava: com ela, os
            agentes gravam direto no ERP. O portal registra os acessos, não as gravações.
          </Alert>
          {!pendingGrant && removals.length > 0 && (
            <span>
              Também remove o acesso de{' '}
              <strong>{removals.map((x) => userName(x.userId)).join(', ')}</strong>.
            </span>
          )}
          <span {...stylex.props(ui.muted)}>
            Para só consultar, cancele e escolha “{pendingGrant ? 'Só leitura' : LEVEL_LABEL.read}”.
          </span>
        </ConfirmDialog>

        <ConfirmDialog
          open={confirmSave === 'remove'}
          tone="danger"
          title={`Remover o acesso de ${removals.map((x) => userName(x.userId)).join(', ')}?`}
          confirmLabel="Remover acesso"
          busy={grantBusy}
          onConfirm={saveGrants}
          onCancel={() => setConfirmSave(null)}
        >
          {removals.length > 0 && (
            <span>
              {removals.length === 1
                ? `${userName(removals[0].userId)} perde o acesso (${accessLabel(removals[0].from)})`
                : 'Essas pessoas perdem o acesso'}{' '}
              a <strong>{where}</strong>. Os tokens de agente{' '}
              {removals.length === 1 ? 'dessa pessoa deixam' : 'delas deixam'} de liberar este cliente.
            </span>
          )}
        </ConfirmDialog>
      </div>
      )}
    </li>
  );
}
