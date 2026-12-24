import { useEffect, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import { envLabel } from '../env';
import {
  api,
  ApiError,
  type ClientPublic,
  type FeaturesConfig,
  type FeatureLimits,
  type MemoryFeature,
  type GlossarioItem,
  GLOSSARIO_LIMITES,
  formatPhone,
} from '../api';
import {
  Button,
  Input,
  Field,
  Section,
  Card,
  Alert,
  Badge,
  Status,
  Tabs,
  Switch,
  EnvBadge,
  PageHeader,
  LoadError,
  Skeleton,
  ConfirmDialog,
  ui,
} from '../ui';
import { useLeaveGuard } from '../leave-guard';
import { WaNumberPairing } from './WaNumberPairing';
import { CompanyBrandingFields, emptyBranding, type BrandingForm } from './CompanyBrandingFields';
import { ReceitasSalvas } from './ReceitasSalvas';
import { Aprendizados } from './Aprendizados';

const s = stylex.create({
  grid: { display: 'grid', gap: space.lg, gridTemplateColumns: 'minmax(0, 1fr)' },
  search: {
    width: 320,
    maxWidth: '100%',
    flexShrink: 0,
    '@media (max-width: 640px)': { width: '100%' },
  },
  footErr: { flexBasis: '100%', fontSize: 13, fontWeight: 600, color: colors.danger },
  // página da empresa
  pageHead: { display: 'flex', flexDirection: 'column', gap: space.xs, alignItems: 'flex-start' },
  back: { fontSize: 14, color: colors.textMuted, padding: 0 },
  pageTitle: { margin: 0, fontSize: 24, fontWeight: 700, letterSpacing: '-0.01em', display: 'flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  saveBar: {
    position: 'sticky',
    bottom: 0,
    zIndex: 2,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: space.sm,
    padding: `${space.sm} 0`,
    backgroundColor: colors.bg,
    borderTop: `1px solid ${colors.border}`,
  },
  saveHint: { marginRight: 'auto', fontSize: 13, color: colors.textMuted },
  actionInk: { color: colors.primary },

  // lista densa: uma linha por empresa (grade de tabela)
  listCard: { padding: 0, overflow: 'hidden' },
  list: { listStyle: 'none', margin: 0, padding: 0 },
  item: { borderBottom: `1px solid ${colors.border}`, ':last-child': { borderBottom: 'none' } },
  itemSaved: { outline: `2px solid ${colors.focus}`, outlineOffset: -2 },
  cols: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1.5fr) minmax(0, 1fr) minmax(0, 1.6fr) minmax(0, 1fr) 72px',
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
  nameCell: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  rowName: { fontWeight: 700, overflowWrap: 'anywhere' },
  // fatos: células da grade no desktop, uma linha corrida no celular
  facts: {
    display: { default: 'contents', '@media (max-width: 640px)': 'flex' },
    gridColumn: { default: null, '@media (max-width: 640px)': '1 / -1' },
    flexWrap: 'wrap',
    columnGap: space.md,
    rowGap: 2,
  },
  cell: { minWidth: 0, fontSize: 13.5, color: colors.text },
  cellMuted: { color: colors.textMuted },
  subFlags: { fontSize: 12.5, color: colors.textMuted },
  actCell: {
    justifySelf: 'end',
    gridRow: { default: null, '@media (max-width: 640px)': 1 },
    gridColumn: { default: null, '@media (max-width: 640px)': 2 },
  },
  skelRow: {
    minHeight: 47,
    boxSizing: 'border-box',
    borderBottom: `1px solid ${colors.border}`,
    ':last-child': { borderBottom: 'none' },
  },

  // formulário do editor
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
  fieldNote: { fontSize: 12.5, color: colors.textMuted, lineHeight: 1.4 },

  // glossário da empresa: um cartão por termo
  gloList: { listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: space.md },
  gloItem: {
    display: 'grid',
    gridTemplateColumns: {
      default: 'minmax(0, 1fr) minmax(0, 2fr) auto',
      '@media (max-width: 640px)': 'minmax(0, 1fr)',
    },
    gap: space.md,
    alignItems: 'start',
    paddingBottom: space.md,
    borderBottom: `1px solid ${colors.border}`,
    ':last-child': { borderBottom: 'none', paddingBottom: 0 },
  },
  gloDef: { minHeight: 64, resize: 'vertical', fontFamily: 'inherit', lineHeight: 1.4 },
  gloRemove: { alignSelf: 'center', color: colors.danger },
  gloFoot: { display: 'flex', alignItems: 'center', gap: space.md, flexWrap: 'wrap' },
  gloCount: { fontSize: 12.5, color: colors.textMuted },
  gloOver: { color: colors.danger, fontWeight: 600 },
});

/** Tamanho do glossário como o portal conta: termo + definição, sem espaços nas pontas. */
function glossarioChars(items: GlossarioItem[]): number {
  return items.reduce((n, x) => n + x.termo.trim().length + x.definicao.trim().length, 0);
}

/** Lista que vai para o portal: sem itens vazios; vazia = null (sem glossário). */
function glossarioFrom(items: GlossarioItem[]): GlossarioItem[] | null {
  const list = items
    .map((x) => ({ termo: x.termo.trim(), definicao: x.definicao.trim() }))
    .filter((x) => x.termo || x.definicao);
  return list.length ? list : null;
}


interface FeatureForm {
  kbEnabled: boolean;
  memEnabled: boolean;
  memCapture: boolean;
  memTeam: boolean;
  memBriefing: boolean;
  retentionDays: string;
  briefingMaxChars: string;
  recallLimit: string;
  waEnabled: boolean;
  waMaxPerDay: string;
  /** Tabelas protegidas, separadas por vírgula ou espaço; vazio = padrão do sistema. */
  waBlocked: string;
  /** Dias que vale o login pelo link do WhatsApp; vazio = padrão (7). */
  waLoginDays: string;
  /** Memória de longo prazo do assistente, por pessoa. */
  waMemoria: boolean;
  /** Dias que cada lembrança vale; vazio = padrão (90). */
  waMemoriaDias: string;
  /** Relatórios em imagem e PDF pelo WhatsApp. */
  waGraficos: boolean;
  /** Horas da sessão por login; vazio = padrão (8). */
  secSessionHours: string;
  secOauthOnly: boolean;
  secErpPermissions: boolean;
  secCentral: 'desligada' | 'observar' | 'aplicar';
}

function formFrom(f: FeaturesConfig | null | undefined): FeatureForm {
  const lim = f?.memory?.limits;
  const num = (v: number | null | undefined) => (v != null ? String(v) : '');
  return {
    kbEnabled: f?.knowledgeBase?.enabled ?? false,
    memEnabled: f?.memory?.enabled ?? false,
    memCapture: f?.memory?.capture ?? false,
    memTeam: f?.memory?.team ?? false,
    memBriefing: f?.memory?.briefing ?? false,
    retentionDays: num(lim?.retentionDays),
    briefingMaxChars: num(lim?.briefingMaxChars),
    recallLimit: num(lim?.recallLimit),
    waEnabled: f?.whatsapp?.enabled ?? false,
    waMaxPerDay: num(f?.whatsapp?.maxPerDay),
    waBlocked: (f?.whatsapp?.blockedTables ?? []).join(', '),
    waLoginDays: num(f?.whatsapp?.loginValidityDays),
    waMemoria: f?.whatsapp?.memoria ?? false,
    waMemoriaDias: num(f?.whatsapp?.memoriaDias),
    waGraficos: f?.whatsapp?.graficos ?? false,
    secSessionHours: num(f?.security?.sessionHours),
    secOauthOnly: f?.security?.oauthOnly ?? false,
    secErpPermissions: f?.security?.erpPermissions !== false,
    secCentral: f?.security?.centralCertificacao ?? 'desligada',
  };
}

/** Monta o `features` a partir do formulário (vazio = sem limite/null). */
function featuresFrom(form: FeatureForm): FeaturesConfig {
  const numOrNull = (v: string) => {
    const t = v.trim();
    if (!t) return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  };
  const limits: FeatureLimits = {
    retentionDays: numOrNull(form.retentionDays),
    briefingMaxChars: numOrNull(form.briefingMaxChars),
    recallLimit: numOrNull(form.recallLimit),
  };
  const hasLimit =
    limits.retentionDays != null ||
    limits.briefingMaxChars != null ||
    limits.recallLimit != null;
  // sub-opções e limites só fazem sentido com a memória ligada
  const memory: MemoryFeature = form.memEnabled
    ? {
        enabled: true,
        capture: form.memCapture,
        team: form.memTeam,
        briefing: form.memBriefing,
        limits: hasLimit ? limits : null,
      }
    : { enabled: false };
  return {
    knowledgeBase: { enabled: form.kbEnabled },
    memory,
    whatsapp: form.waEnabled
      ? {
          enabled: true,
          maxPerDay: numOrNull(form.waMaxPerDay),
          blockedTables: blockedFrom(form.waBlocked),
          loginValidityDays: numOrNull(form.waLoginDays),
          memoria: form.waMemoria,
          memoriaDias: numOrNull(form.waMemoriaDias),
          graficos: form.waGraficos,
        }
      : { enabled: false },
    security: {
      sessionHours: numOrNull(form.secSessionHours),
      oauthOnly: form.secOauthOnly,
      erpPermissions: form.secErpPermissions,
      centralCertificacao: form.secCentral,
    },
  };
}

/** "tsiusu, TFP*" -> ['TSIUSU', 'TFP*']; vazio = null (padrão do sistema). */
function blockedFrom(text: string): string[] | null {
  const list = [...new Set(text.split(/[\s,;]+/).map((t) => t.trim().toUpperCase()).filter(Boolean))];
  return list.length ? list : null;
}

/** Resumo das sub-flags de memória ligadas, para a lista. */
function memorySummary(f: FeaturesConfig | null | undefined): string {
  const m = f?.memory;
  if (!m?.enabled) return '';
  const on: string[] = [];
  if (m.capture) on.push('captura');
  if (m.team) on.push('time');
  if (m.briefing) on.push('briefing');
  return on.join(', ');
}

type CompanyTab = 'recursos' | 'glossario' | 'relatorios' | 'aprendizados' | 'whatsapp' | 'pagina' | 'seguranca';
const TABS: { id: CompanyTab; label: string }[] = [
  { id: 'recursos', label: 'Recursos' },
  { id: 'glossario', label: 'Glossário' },
  { id: 'relatorios', label: 'Relatórios salvos' },
  { id: 'aprendizados', label: 'Aprendizados' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'pagina', label: 'Página da empresa' },
  { id: 'seguranca', label: 'Segurança' },
];
const isTab = (v: string | undefined): v is CompanyTab => TABS.some((t) => t.id === v);

/** "#/integracoes/<id>/<aba>" → { id, tab } (link direto para a empresa e a aba). */
function companyFromHash(): { id: string | null; tab: CompanyTab } {
  const [, id, t] = window.location.hash.replace(/^#\/?/, '').split('/');
  return { id: id || null, tab: isTab(t) ? t : 'recursos' };
}
const setHash = (h: string) => {
  if (window.location.hash !== h) window.location.hash = h;
};

export function Integracoes() {
  const [clients, setClients] = useState<ClientPublic[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const [editing, setEditing] = useState<ClientPublic | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FeatureForm>(formFrom(null));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [tab, setTab] = useState<CompanyTab>(() => companyFromHash().tab);
  // site, identidade visual e WhatsApp da empresa (salvos junto com os recursos)
  const [company, setCompany] = useState<BrandingForm & { whatsappNumber: string }>({ website: '', branding: emptyBranding(), whatsappNumber: '' });
  // glossário da empresa (definições de negócio para todos os usuários), salvo junto
  const [glossario, setGlossario] = useState<GlossarioItem[]>([]);
  const snapshot = useRef('');

  async function load() {
    setLoadErr(null);
    try {
      const c = await api.listClients();
      setClients(c);
      setLoaded(true);
    } catch (e) {
      setLoadErr(e instanceof ApiError ? e.message : 'Não foi possível carregar as empresas.');
    }
  }
  useEffect(() => {
    load();
  }, []);

  // abre a empresa do link (#/integracoes/<id>/<aba>) quando a lista chega
  const opened = useRef(false);
  useEffect(() => {
    if (!loaded || opened.current) return;
    opened.current = true;
    const { id, tab: t } = companyFromHash();
    const c = id ? clients.find((x) => x.id === id) : null;
    if (c) {
      startEdit(c, false);
      setTab(t);
    } else if (id) setHash('#/integracoes');
  }, [loaded, clients]);

  function set<K extends keyof FeatureForm>(k: K, v: FeatureForm[K]) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  const current = () => JSON.stringify([form, company, glossario]);
  const dirty = formOpen && current() !== snapshot.current;
  const listView = !(formOpen && editing);

  // Voltar do navegador: sai da empresa (pergunta se houver alteração não salva)
  const clientsRef = useRef(clients);
  clientsRef.current = clients;
  const state = useRef({ formOpen, dirty, editingId: editing?.id ?? null });
  state.current = { formOpen, dirty, editingId: editing?.id ?? null };
  useEffect(() => {
    const onHash = () => {
      const { id, tab: t } = companyFromHash();
      const cur = state.current;
      if (!cur.formOpen) {
        // link de uma empresa com a lista aberta (colado, ou Avançar do navegador)
        const c = id ? clientsRef.current.find((x) => x.id === id) : null;
        if (c) {
          startEdit(c, false);
          setTab(t);
        }
        return;
      }
      if (id === cur.editingId) {
        setTab(t);
        return;
      }
      if (cur.dirty) {
        setHash(`#/integracoes/${cur.editingId}`);
        setConfirmDiscard(true);
      } else {
        closeEdit();
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  function goTab(t: CompanyTab) {
    setTab(t);
    if (editing) setHash(`#/integracoes/${editing.id}${t === 'recursos' ? '' : `/${t}`}`);
  }
  useLeaveGuard(
    dirty,
    'As alterações de recursos desta empresa não foram salvas. Sair mesmo assim?',
  );

  function startEdit(c: ClientPublic, push = true) {
    setErr(null);
    setNotice(null);
    if (push) {
      setTab('recursos');
      setHash(`#/integracoes/${c.id}`);
    }
    setEditing(c);
    const next = formFrom(c.features);
    const comp = {
      website: c.website ?? '',
      branding: { ...emptyBranding(), ...(c.branding ?? {}) },
      whatsappNumber: c.whatsappNumber ? formatPhone(c.whatsappNumber) : '',
    };
    const glo = (c.glossario ?? []).map((x) => ({ termo: x.termo, definicao: x.definicao }));
    setForm(next);
    setCompany(comp);
    setGlossario(glo);
    snapshot.current = JSON.stringify([next, comp, glo]);
    setFormOpen(true);
  }

  function closeEdit() {
    setFormOpen(false);
    setConfirmDiscard(false);
    setEditing(null);
    setErr(null);
    window.scrollTo({ top: 0 });
  }

  function cancelEdit() {
    closeEdit();
    setHash('#/integracoes');
  }

  function requestClose() {
    if (busy) return;
    if (current() !== snapshot.current) setConfirmDiscard(true);
    else cancelEdit();
  }

  function setTermo(i: number, patch: Partial<GlossarioItem>) {
    setGlossario((g) => g.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  }
  const gloChars = glossarioChars(glossario);
  const gloOver = gloChars > GLOSSARIO_LIMITES.total;

  async function save() {
    if (!editing) return;
    if (gloOver) {
      setErr(`O glossário passa de ${GLOSSARIO_LIMITES.total} caracteres. Encurte as definições.`);
      setTab('glossario');
      return;
    }
    if (glossario.some((x) => !x.termo.trim() !== !x.definicao.trim())) {
      setErr('Glossário: preencha o termo e a definição de cada item (ou remova o item).');
      setTab('glossario');
      return;
    }
    setErr(null);
    setBusy(true);
    try {
      const features = featuresFrom(form);
      const b = company.branding;
      const hasBranding = !!(b.displayName || b.primaryColor || b.logoDataUrl || b.iconDataUrl);
      const saved = await api.updateClient(editing.id, {
        features,
        website: company.website.trim() || null,
        whatsappNumber: company.whatsappNumber.trim() || null,
        glossario: glossarioFrom(glossario),
        branding: hasBranding
          ? { displayName: b.displayName, primaryColor: b.primaryColor, logoDataUrl: b.logoDataUrl, iconDataUrl: b.iconDataUrl, source: b.source }
          : null,
      });
      setNotice(`Recursos de ${saved.name} salvos.`);
      setSavedId(saved.id);
      cancelEdit();
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Não foi possível salvar os recursos.');
    } finally {
      setBusy(false);
    }
  }

  const norm = (v: string) =>
    v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const q = norm(query.trim());
  const visible = q
    ? clients.filter((c) => norm(`${c.name} ${c.environment} ${envLabel(c.environment)}`).includes(q))
    : clients;

  return (
    <div {...stylex.props(s.grid)}>
      {listView && (
        <>
        <PageHeader
          title="Integrações / Recursos"
          lede="Ligue ou desligue recursos opt-in por empresa — base de conhecimento, memória e assistente no WhatsApp — e defina seus limites."
          actions={
            loaded && clients.length === 0 ? undefined : (
              <div {...stylex.props(s.search)}>
                <Input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Buscar empresa ou ambiente"
                  aria-label="Buscar empresas"
                  disabled={!!loadErr}
                />
              </div>
            )
          }
        />
        {err && !formOpen && <Alert kind="err">{err}</Alert>}
        {notice && !formOpen && <Alert kind="ok">{notice}</Alert>}

        </>
      )}
      {formOpen && editing && (
        <>
          <div {...stylex.props(s.pageHead)}>
            <button type="button" onClick={requestClose} {...stylex.props(ui.textAction, s.back)}>
              ‹ Integrações
            </button>
            <h1 {...stylex.props(s.pageTitle)}>
              {editing.name} <EnvBadge environment={editing.environment} />
            </h1>
            <span {...stylex.props(ui.muted)}>Recursos desligados por padrão. Ligue só o que esta empresa contratou.</span>
          </div>
          <Tabs<CompanyTab>
            label={`Configurações de ${editing.name}`}
            value={tab}
            onChange={goTab}
            items={TABS}
          />
          <Card>
            <div role="tabpanel" aria-label={TABS.find((t) => t.id === tab)?.label as string} {...stylex.props(ui.stack)}>
              {tab === 'recursos' && (
                <>
                  <Section
                    title="Base de conhecimento"
                    desc="Permite que os agentes consultem e gravem a base de conhecimento da empresa."
                  >
                    <div {...stylex.props(s.formGrid)}>
                      <Field
                        label="Base de conhecimento"
                        hint="Quando ligada, os agentes desta empresa têm acesso à base de conhecimento."
                      >
                        <Switch checked={form.kbEnabled} onChange={(v) => set('kbEnabled', v)} />
                      </Field>
                    </div>
                  </Section>

                  <Section
                    title="Memória"
                    desc="Memória de projeto dos agentes: captura automática, memória do time, briefing e limites."
                    divider
                  >
                    <div {...stylex.props(s.formGrid)}>
                      <Field
                        label="Memória"
                        hint="Liga o recurso de memória. As sub-opções e os limites abaixo só valem com a memória ligada."
                      >
                        <Switch checked={form.memEnabled} onChange={(v) => set('memEnabled', v)} />
                      </Field>
                      <Field
                        label="Captura automática"
                        hint="Captura observações da sessão automaticamente, sem pedido explícito."
                      >
                        <Switch checked={form.memCapture} onChange={(v) => set('memCapture', v)} disabled={!form.memEnabled} />
                      </Field>
                      <Field
                        label="Memória do time"
                        hint="Compartilha a memória entre os agentes do time desta empresa."
                      >
                        <Switch checked={form.memTeam} onChange={(v) => set('memTeam', v)} disabled={!form.memEnabled} />
                      </Field>
                      <Field
                        label="Briefing automático"
                        hint="Gera um briefing de contexto no início da sessão."
                      >
                        <Switch checked={form.memBriefing} onChange={(v) => set('memBriefing', v)} disabled={!form.memEnabled} />
                      </Field>

                      <div {...stylex.props(s.full)}>
                        <span {...stylex.props(s.fieldNote)}>
                          Limites — deixe em branco para não aplicar limite.
                        </span>
                      </div>
                      <Field
                        label="Retenção (dias)"
                        hint="Por quantos dias a memória é mantida. Vazio = sem limite."
                      >
                        <Input
                          type="number"
                          min={0}
                          value={form.retentionDays}
                          disabled={!form.memEnabled}
                          onChange={(e) => set('retentionDays', e.target.value)}
                          placeholder="sem limite"
                        />
                      </Field>
                      <Field
                        label="Máx. de caracteres do briefing"
                        hint="Tamanho máximo do briefing gerado. Vazio = sem limite."
                      >
                        <Input
                          type="number"
                          min={0}
                          value={form.briefingMaxChars}
                          disabled={!form.memEnabled}
                          onChange={(e) => set('briefingMaxChars', e.target.value)}
                          placeholder="sem limite"
                        />
                      </Field>
                      <Field
                        label="Limite de recall"
                        hint="Quantidade máxima de itens trazidos por consulta de memória. Vazio = sem limite."
                      >
                        <Input
                          type="number"
                          min={0}
                          value={form.recallLimit}
                          disabled={!form.memEnabled}
                          onChange={(e) => set('recallLimit', e.target.value)}
                          placeholder="sem limite"
                        />
                      </Field>
                    </div>
                  </Section>
                </>
              )}
              {tab === 'glossario' && (
                <Section
                  title="Glossário da empresa"
                  desc="Definições de negócio que valem para todos os usuários desta empresa, no assistente do WhatsApp e nos agentes do MCP. Ex.: “vendas” = TOPs 55, 97 e 123; “PJs” = parceiros com TIPPESSOA='J'."
                >
                  {glossario.length > 0 && (
                    <ol {...stylex.props(s.gloList)} aria-label="Termos do glossário">
                      {glossario.map((x, i) => (
                        <li key={i} {...stylex.props(s.gloItem)}>
                          <Field label="Termo" hint={`${x.termo.trim().length} de ${GLOSSARIO_LIMITES.termo}`}>
                            <Input
                              value={x.termo}
                              maxLength={GLOSSARIO_LIMITES.termo}
                              onChange={(e) => setTermo(i, { termo: e.target.value })}
                              placeholder="vendas"
                            />
                          </Field>
                          <Field label="Definição" hint={`${x.definicao.trim().length} de ${GLOSSARIO_LIMITES.definicao}`}>
                            <textarea
                              value={x.definicao}
                              maxLength={GLOSSARIO_LIMITES.definicao}
                              rows={2}
                              onChange={(e) => setTermo(i, { definicao: e.target.value })}
                              placeholder="TOPs 55, 97 e 123, sem a empresa 3"
                              {...stylex.props(ui.input, s.gloDef)}
                            />
                          </Field>
                          <button
                            type="button"
                            onClick={() => setGlossario((g) => g.filter((_, j) => j !== i))}
                            aria-label={`Remover o termo ${x.termo.trim() || i + 1}`}
                            {...stylex.props(ui.textAction, s.gloRemove)}
                          >
                            Remover
                          </button>
                        </li>
                      ))}
                    </ol>
                  )}
                  {glossario.length === 0 && (
                    <span {...stylex.props(ui.muted)}>Nenhum termo ainda. O assistente e os agentes seguem só o que cada pessoa explicar.</span>
                  )}
                  <div {...stylex.props(s.gloFoot)}>
                    <Button
                      onClick={() => setGlossario((g) => [...g, { termo: '', definicao: '' }])}
                      disabled={glossario.length >= GLOSSARIO_LIMITES.termos}
                    >
                      Adicionar termo
                    </Button>
                    <span {...stylex.props(s.gloCount, gloOver && s.gloOver)} aria-live="polite">
                      {glossario.length} de {GLOSSARIO_LIMITES.termos} termos · {gloChars} de {GLOSSARIO_LIMITES.total} caracteres
                    </span>
                  </div>
                  <span {...stylex.props(s.fieldNote)}>
                    Não coloque senha, token, e-mail, CPF, CNPJ nem telefone: o glossário vale para todos os usuários e é recusado se tiver esses dados. Ele explica termos; não muda o que cada pessoa pode consultar.
                  </span>
                </Section>
              )}
              {tab === 'relatorios' && <ReceitasSalvas clientId={editing.id} />}
              {tab === 'aprendizados' && <Aprendizados clientId={editing.id} />}
              {tab === 'whatsapp' && (
                <>
                  <Section
                    title="Assistente no WhatsApp"
                    desc="Responde pelo número da empresa a quem tem “Permite WhatsApp” e também no número de cada usuário vinculado na aba Conectar. Só leitura e só responde quando a pessoa escreve."
                  >
                    <div {...stylex.props(s.formGrid)}>
                      <Field
                        label="Assistente"
                        hint="Liga o assistente nesta empresa: no número da empresa (logo abaixo) e no número de cada usuário vinculado na aba Conectar."
                      >
                        <Switch checked={form.waEnabled} onChange={(v) => set('waEnabled', v)} />
                      </Field>
                      <Field
                        label="Perguntas por dia, por usuário"
                        hint="Vazio usa o padrão do servidor (60). Vale só com o assistente ligado."
                      >
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={1000}
                          value={form.waMaxPerDay}
                          disabled={!form.waEnabled}
                          onChange={(e) => set('waMaxPerDay', e.target.value)}
                          placeholder="60"
                        />
                      </Field>
                      <Field
                        label="Tabelas protegidas"
                        hint="O assistente não consulta estas tabelas. Vazio usa o padrão: usuários, folha, contas bancárias e parâmetros (TSIUSU, TFP*, TSICTA, TSIPAR). Use * no fim para prefixo."
                      >
                        <Input
                          value={form.waBlocked}
                          disabled={!form.waEnabled}
                          onChange={(e) => set('waBlocked', e.target.value)}
                          placeholder="TSIUSU, TFP*, TSICTA, TSIPAR"
                          spellCheck={false}
                        />
                      </Field>
                      <Field
                        label="Validade do login (dias)"
                        hint="Quanto tempo vale o login feito pelo link do WhatsApp. Depois o assistente manda um link novo. Vazio usa o padrão (7). De 1 a 90."
                      >
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={90}
                          value={form.waLoginDays}
                          disabled={!form.waEnabled}
                          onChange={(e) => set('waLoginDays', e.target.value)}
                          placeholder="7"
                        />
                      </Field>
                      <Field
                        label="Memória de longo prazo"
                        hint="O assistente lembra preferências e assuntos de cada pessoa entre conversas. A memória de uma pessoa nunca aparece para outra, nem em outra empresa. Quem escrever /esquecer apaga a própria memória."
                      >
                        <Switch checked={form.waMemoria} onChange={(v) => set('waMemoria', v)} disabled={!form.waEnabled} />
                      </Field>
                      <Field
                        label="Validade da memória (dias)"
                        hint="Depois desse prazo cada lembrança é apagada. Vazio usa o padrão (90). De 1 a 365."
                      >
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={365}
                          value={form.waMemoriaDias}
                          disabled={!form.waEnabled || !form.waMemoria}
                          onChange={(e) => set('waMemoriaDias', e.target.value)}
                          placeholder="90"
                        />
                      </Field>
                      <Field
                        label="Gráficos e PDF"
                        hint="O assistente envia relatórios em imagem e em PDF, com a logo e a cor da empresa. Valem os mesmos acessos do Sankhya de cada pessoa. Dados pessoais, como CPF e telefone, não entram."
                      >
                        <Switch checked={form.waGraficos} onChange={(v) => set('waGraficos', v)} disabled={!form.waEnabled} />
                      </Field>
                    </div>
                  </Section>

                  <Section
                    title="WhatsApp da empresa"
                    desc="O número que responde aos usuários desta empresa com “Permite WhatsApp”. Quem ainda não entrou recebe um link para confirmar o usuário do Sankhya na página da empresa."
                    divider
                  >
                    <Field label="Número" hint="Com DDD. O ideal é um chip por empresa (com o logo na foto do perfil); o mesmo chip pode atender mais de uma.">
                      <Input
                        inputMode="tel"
                        value={company.whatsappNumber}
                        onChange={(e) => setCompany((c) => ({ ...c, whatsappNumber: e.target.value }))}
                        placeholder="(62) 3212-3456"
                        maxLength={30}
                      />
                    </Field>
                    {editing?.whatsappNumber && <WaNumberPairing clientId={editing.id} />}
                  </Section>
                </>
              )}
              {tab === 'pagina' && (
                <>
                  <Section
                    title="Página da empresa"
                    desc="Logo, nome e cor que os usuários desta empresa veem ao entrar pelo link do WhatsApp."
                  >
                    {editing && (
                      <CompanyBrandingFields
                        clientId={editing.id}
                        value={company}
                        onChange={(v) => setCompany((c) => ({ ...c, ...v }))}
                      />
                    )}
                    {editing?.slug && (
                      <span {...stylex.props(ui.muted)}>Endereço da página: …/?empresa={editing.slug}</span>
                    )}
                  </Section>
                </>
              )}
              {tab === 'seguranca' && (
                <>
                  <Section
                    title="Segurança de acesso"
                    desc="Quanto tempo um agente conectado por login fica autorizado, se esta empresa ainda aceita tokens fixos e se as consultas seguem as permissões do Sankhya."
                  >
                    <div {...stylex.props(s.formGrid)}>
                      <Field
                        label="Duração do login do agente (horas)"
                        hint="Depois desse prazo o agente pede login de novo, mesmo em uso. Vazio usa o padrão (8 h). De 1 a 24."
                      >
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={24}
                          value={form.secSessionHours}
                          onChange={(e) => set('secSessionHours', e.target.value)}
                          placeholder="8"
                        />
                      </Field>
                      <Field
                        label="Aceitar token fixo"
                        hint="Desligado, só entram agentes conectados por login (com 2FA). Tokens fixos desta empresa param na hora; o assistente do WhatsApp continua."
                      >
                        <select
                          value={form.secOauthOnly ? 'nao' : 'sim'}
                          onChange={(e) => set('secOauthOnly', e.target.value === 'nao')}
                          {...stylex.props(ui.input)}
                        >
                          <option value="sim">Aceitar (token fixo e login)</option>
                          <option value="nao">Só login</option>
                        </select>
                      </Field>
                      <Field
                        label="Permissões do Sankhya nas consultas"
                        hint="Ligada, cada leitura pelo MCP segue as telas que o usuário do Sankhya da pessoa pode consultar, e tabelas sem tela (como ALL_TRIGGERS) ficam só para o SUP. Desligada, agentes e pessoas leem tudo desta empresa pelo MCP. O assistente do WhatsApp segue a trava sempre."
                      >
                        <select
                          value={form.secErpPermissions ? 'sim' : 'nao'}
                          onChange={(e) => set('secErpPermissions', e.target.value === 'sim')}
                          {...stylex.props(ui.input)}
                        >
                          <option value="sim">Aplicar (padrão)</option>
                          <option value="nao">Não aplicar no MCP</option>
                        </select>
                      </Field>
                      <Field
                        label="Central de Certificações do Sankhya"
                        hint="Regras que limitam as linhas que cada usuário vê, como empresa e centro de resultado. Observar anota na auditoria o que mudaria, sem alterar as respostas. Aplicar mostra a cada pessoa só as linhas do usuário dela e libera tabelas filhas das telas que ela acessa. Vale a partir da próxima conexão."
                      >
                        <select
                          value={form.secCentral}
                          onChange={(e) => set('secCentral', e.target.value as FeatureForm['secCentral'])}
                          {...stylex.props(ui.input)}
                        >
                          <option value="desligada">Desligada (padrão)</option>
                          <option value="observar">Observar, sem filtrar</option>
                          <option value="aplicar">Aplicar</option>
                        </select>
                      </Field>
                    </div>
                  </Section>
                </>
              )}
            </div>
          </Card>
          <div {...stylex.props(s.saveBar)}>
            {err && (
              <span {...stylex.props(s.footErr)} role="alert">
                {err}
              </span>
            )}
            <span {...stylex.props(s.saveHint)}>{dirty ? 'Alterações não salvas' : 'Tudo salvo'}</span>
            <Button variant="ghost" onClick={requestClose} disabled={busy}>
              Cancelar
            </Button>
            <Button variant="primary" onClick={save} disabled={busy || !dirty}>
              {busy ? 'Salvando…' : 'Salvar'}
            </Button>
          </div>
        </>
      )}

      {listView && (
        <>

        {loadErr && <LoadError message={loadErr} onRetry={load} />}
        {!loaded && !loadErr && (
          <Card xstyle={s.listCard}>
            <div aria-busy="true" aria-label="Carregando empresas" role="region">
              <div {...stylex.props(s.cols, s.headRow)} aria-hidden="true">
                <span>Empresa</span>
                <span>Base de conhecimento</span>
                <span>Memória</span>
                <span>WhatsApp</span>
                <span />
              </div>
              {[0, 1, 2].map((i) => (
                <div key={i} {...stylex.props(s.cols, s.row, s.skelRow)} aria-hidden="true">
                  <span>
                    <Skeleton width="60%" height={14} />
                  </span>
                  <span {...stylex.props(s.facts)}>
                    <Skeleton width={60} />
                    <Skeleton width="70%" />
                    <Skeleton width={60} />
                  </span>
                  <span {...stylex.props(s.actCell)}>
                    <Skeleton width={56} />
                  </span>
                </div>
              ))}
            </div>
          </Card>
        )}

        {visible.length > 0 && (
          <Card xstyle={s.listCard}>
            <div {...stylex.props(s.cols, s.headRow)} aria-hidden="true">
              <span>Empresa</span>
              <span>Base de conhecimento</span>
              <span>Memória</span>
              <span>WhatsApp</span>
              <span />
            </div>
            <ul {...stylex.props(s.list)} aria-label="Empresas e recursos">
              {visible.map((c) => {
                const kbOn = c.features?.knowledgeBase?.enabled ?? false;
                const memOn = c.features?.memory?.enabled ?? false;
                const sub = memorySummary(c.features);
                const waOn = c.features?.whatsapp?.enabled ?? false;
                const waMax = c.features?.whatsapp?.maxPerDay;
                return (
                  <li key={c.id} {...stylex.props(s.item, savedId === c.id && s.itemSaved)}>
                    <div {...stylex.props(s.cols, s.row)}>
                      <span {...stylex.props(s.nameCell)}>
                        <span {...stylex.props(s.rowName)}>{c.name}</span>
                        <EnvBadge environment={c.environment} />
                      </span>
                      <div {...stylex.props(s.facts)}>
                        <span {...stylex.props(s.cell)}>
                          {kbOn ? (
                            <Status tone="ok">Ligada</Status>
                          ) : (
                            <Badge tone="off">Desligada</Badge>
                          )}
                        </span>
                        <span {...stylex.props(s.cell)}>
                          {memOn ? (
                            <>
                              <Status tone="ok">Ligada</Status>
                              {sub && <span {...stylex.props(s.subFlags)}> · {sub}</span>}
                            </>
                          ) : (
                            <Badge tone="off">Desligada</Badge>
                          )}
                        </span>
                        <span {...stylex.props(s.cell)}>
                          {waOn ? (
                            <>
                              <Status tone="ok">Ligado</Status>
                              {waMax != null && <span {...stylex.props(s.subFlags)}> · {waMax}/dia</span>}
                            </>
                          ) : (
                            <Badge tone="off">Desligado</Badge>
                          )}
                        </span>
                      </div>
                      <span {...stylex.props(s.actCell)}>
                        <button
                          type="button"
                          onClick={() => startEdit(c)}
                          {...stylex.props(ui.textAction, s.actionInk)}
                        >
                          {editing?.id === c.id ? 'Editando…' : 'Configurar'}
                        </button>
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}

        {loaded && clients.length > 0 && visible.length === 0 && (
          <Card>
            <div {...stylex.props(ui.stack)}>
              <span>Nenhuma empresa para “{query.trim()}”.</span>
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

        {loaded && clients.length === 0 && (
          <Card>
            <div {...stylex.props(ui.stack)}>
              <strong>Nenhuma empresa cadastrada ainda.</strong>
              <span {...stylex.props(ui.muted)}>
                Cadastre empresas em Clientes. Depois volte aqui para ligar os recursos de cada uma.
              </span>
            </div>
          </Card>
        )}

        </>
      )}
      <ConfirmClose
        open={confirmDiscard}
        onConfirm={cancelEdit}
        onCancel={() => setConfirmDiscard(false)}
      />
    </div>
  );
}

function ConfirmClose({
  open,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      tone="danger"
      title="Descartar as alterações?"
      confirmLabel="Descartar"
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <span>As mudanças de recursos desta empresa serão perdidas.</span>
    </ConfirmDialog>
  );
}
