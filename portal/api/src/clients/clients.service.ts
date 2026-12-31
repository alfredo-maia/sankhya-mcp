import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { StoreService } from '../store/store.service';
import { VaultService } from '../vault/vault.service';
import { VpnService } from '../vpn/vpn.service';
import { AuditService } from '../audit/audit.service';
import { GlossarioItem, normalizeGlossario } from './glossario';
import { BrandingDto, CreateClientDto, UpdateClientDto } from './dto';
import { normalizePhone } from '../users/phone';
import { suggestBranding } from './branding/branding';
import { SafeFetchError } from './branding/safe-fetch';
import {
  ActivatorConfig,
  ApiType,
  ClientPublic,
  ClientRecord,
  ClientSecretRecord,
  FeatureLimits,
  FeaturesConfig,
  MemoryFeature,
  SECRET_FIELDS,
  GATEWAY_BASE_URL,
  segredosProtegidos,
  toClientPublic,
  ClientBranding,
  slugify, opcoesDeDados,
} from './client.types';
import { ActivatorDto, FeaturesDto } from './dto';
import {
  testClientConnection,
  locateActionButton,
  LOCATABLE_CLASSES,
  LocateButtonResult,
  TestResult,
  ToolReport,
} from './connection-test';
import { conferirDestino } from './destino';

/** Limites ao cadastrar e editar um cliente; só `exigeVersao` vale também para o administrador. */
export interface LimitesDaEdicao {
  /**
   * Mudar para onde a senha guardada é enviada (endereço, VPN ou nós do ativador) só com as
   * credenciais informadas de novo. Sem isso, o gerente a receberia num servidor dele.
   */
  exigeCredencial?: boolean;
  /** Recusa endereço do próprio servidor ou de rede que a VPN do cliente não alcança. */
  confereDestino?: boolean;
  /** Mexer na senha ou no servidor só com `versao`. Vale para toda edição que vem de fora do portal. */
  exigeVersao?: boolean;
  /** Não deixa ligar nem desligar a proteção de senhas e chaves. */
  mantemSegredos?: boolean;
}

const SEM_VERSAO = 'Nada foi salvo. Atualize a página, abra o cliente de novo e refaça a mudança.';
const MUDOU = 'Outra pessoa alterou este cliente enquanto você editava. Nada foi salvo: abra de novo e refaça a mudança.';

const CLIENTS = 'clients';
const SECRETS = 'client_secrets';
const TESTS = 'client_tests';
const SNAPSHOTS = 'client_tool_snapshots';
const HISTORY_LIMIT = 20;

/** Registro de uma execução do teste de conexão (histórico por cliente). */
export interface ClientTestRecord {
  id: string;
  clientId: string;
  at: string;
  ok: boolean;
  apiType: string;
  durationMs: number;
  result: TestResult;
}

/** Último retrato das ferramentas disponíveis do cliente. */
export interface ClientToolSnapshot {
  clientId: string;
  updatedAt: string;
  apiType: string;
  ok: boolean;
  summary: TestResult['summary'];
  tools: ToolReport[];
}

@Injectable()
export class ClientsService {
  constructor(
    private readonly store: StoreService,
    private readonly vault: VaultService,
    private readonly vpn: VpnService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  /**
   * Auditoria da alteração do glossário: quem, empresa e quantos termos (antes e depois).
   * Nunca o conteúdo. Só quando muda de fato.
   */
  private async auditGlossario(
    actorId: string | null,
    clientId: string,
    antes: GlossarioItem[] | null | undefined,
    depois: GlossarioItem[] | null,
  ): Promise<void> {
    if (JSON.stringify(antes ?? null) === JSON.stringify(depois ?? null)) return;
    await this.audit?.log({
      actorUserId: actorId,
      tokenId: null,
      clientId,
      action: 'cliente.glossario',
      result: 'ok',
      detail: `termos=${depois?.length ?? 0} antes=${antes?.length ?? 0}`,
    });
  }

  /**
   * A marca de especial e a proteção das senhas só mudam com registro: ele é gravado antes, e a falha da
   * mudança também fica. `antes` nulo = cliente novo, comum e protegido.
   */
  private async comRegistro<T>(actorUserId: string | null, antes: ClientRecord | null, depois: ClientRecord, gravar: () => Promise<T>): Promise<T> {
    const eventos = [
      { action: 'cliente.especial', de: !!antes?.especial, para: !!depois.especial, sim: 'marcado', nao: 'desmarcado' },
      { action: 'cliente.senhas-protegidas', de: segredosProtegidos(antes?.features), para: segredosProtegidos(depois.features), sim: 'ligada', nao: 'desligada' },
    ].filter((e) => e.de !== e.para)
      .map((e) => ({ actorUserId, tokenId: null, clientId: depois.id, action: e.action, detail: e.para ? e.sim : e.nao }));
    for (const e of eventos) await this.audit?.exigir({ ...e, result: 'ok' });
    try {
      return await gravar();
    } catch (erro) {
      for (const e of eventos) await this.audit?.log({ ...e, result: 'error', detail: `${e.detail}: não gravado` });
      throw erro;
    }
  }

  /** Só o Master liga ou desliga a proteção das senhas. A recusa não diz quem pode. */
  private conferirSegredos(antes: FeaturesConfig | null | undefined, depois: FeaturesConfig | null | undefined): void {
    if (segredosProtegidos(antes) !== segredosProtegidos(depois))
      throw new ForbiddenException('Nada foi salvo. Você não pode mudar a proteção de senhas e chaves. Atualize a página e refaça as outras mudanças.');
  }

  /** Normaliza o DTO do ativador para o metadado persistido (com defaults). */
  private normalizeActivator(
    dto: ActivatorDto | null | undefined,
    prev?: ActivatorConfig | null,
  ): ActivatorConfig | null {
    if (dto === null) return null; // null explícito desliga
    if (dto === undefined) return prev ?? null; // ausente mantém
    return {
      actionId: dto.actionId.trim(),
      moduleId: dto.moduleId.trim(),
      masterEntity: dto.masterEntity?.trim() || 'DMEXE',
      resourceId: dto.resourceId?.trim() || null,
      cluster: dto.cluster,
      enabled: dto.enabled,
      attempts: dto.attempts === 1 ? 1 : 2,
      // mantém nós já descobertos (write-back) se o DTO não trouxe lista
      expectedNodes: dto.expectedNodes
        ? [...new Set(dto.expectedNodes.map((n) => n.trim()).filter(Boolean))]
        : prev?.expectedNodes ?? [],
      // preserva a estratégia de invalidação entre saves (DTO > valor anterior)
      ...((dto.clusterInvalidation ?? prev?.clusterInvalidation)
        ? { clusterInvalidation: dto.clusterInvalidation ?? prev?.clusterInvalidation }
        : {}),
    };
  }

  /** Endereço curto único da página da empresa. */
  private uniqueSlug(rows: ClientRecord[], base: string, id: string): string {
    const root = slugify(base);
    const taken = new Set(rows.filter((r) => r.id !== id).map((r) => r.slug).filter(Boolean));
    let slug = root;
    for (let i = 2; taken.has(slug); i++) slug = `${root}-${i}`;
    return slug;
  }

  /**
   * Número do WhatsApp da empresa: só precisa ser válido. Várias empresas podem usar o mesmo
   * número (um chip que atende mais de uma empresa); o ideal continua sendo um chip por empresa.
   */
  private checkWhatsapp(_rows: ClientRecord[], _id: string, raw: string | null | undefined): string | null {
    if (raw === undefined || raw === null || String(raw).trim() === '') return null;
    const phone = normalizePhone(raw);
    if (!phone) throw new BadRequestException('Número de WhatsApp inválido. Informe DDD e número.');
    return phone;
  }

  private normalizeBranding(dto: BrandingDto | null | undefined, prev: ClientBranding | null): ClientBranding | null {
    if (dto === null) return null;
    if (dto === undefined) return prev;
    const pick = <K extends keyof ClientBranding>(k: K): ClientBranding[K] =>
      (dto as any)[k] === undefined ? (prev?.[k] ?? null) as ClientBranding[K] : ((dto as any)[k] ?? null);
    return {
      displayName: pick('displayName'),
      primaryColor: pick('primaryColor'),
      logoDataUrl: pick('logoDataUrl'),
      iconDataUrl: pick('iconDataUrl'),
      source: pick('source'),
      updatedAt: new Date().toISOString(),
    };
  }

  /** Sugestão de identidade visual a partir do site (nada é salvo aqui). */
  async suggestBranding(id: string, website?: string) {
    const rec = await this.findRecord(id);
    if (!rec) throw new NotFoundException('cliente não encontrado');
    const url = website || rec.website;
    if (!url) throw new BadRequestException('Informe o site da empresa (https://...).');
    try {
      return await suggestBranding(url);
    } catch (e) {
      if (e instanceof SafeFetchError) throw new BadRequestException(e.message);
      throw new BadRequestException('Não foi possível ler o site agora. Confira o endereço ou tente de novo.');
    }
  }

  /** Empresa pelo endereço curto (página pública da empresa, sem segredos). */
  async findBySlug(slug: string): Promise<ClientRecord | undefined> {
    const rows = await this.store.readAll<ClientRecord>(CLIENTS);
    return rows.find((r) => r.active && (r.slug || slugify(`${r.name} ${r.environment}`)) === slug);
  }

  /**
   * Normaliza o DTO de features para o metadado persistido. Semântica:
   * null explícito = tudo desligado (limpa); ausente = mantém o anterior.
   * Quando um sub-objeto é informado sem `enabled`, assume `false` (opt-in).
   */
  private normalizeFeatures(
    dto: FeaturesDto | null | undefined,
    prev?: FeaturesConfig | null,
  ): FeaturesConfig | null {
    if (dto === null) return null; // null explícito limpa (tudo desligado)
    if (dto === undefined) return prev ?? null; // ausente mantém
    const out: FeaturesConfig = {};
    // base de conhecimento (ajuda + developer + comunidade)
    if (dto.knowledgeBase === null) out.knowledgeBase = null;
    else if (dto.knowledgeBase !== undefined) {
      out.knowledgeBase = { enabled: !!dto.knowledgeBase.enabled };
    }
    // memória: liga/desliga + sub-flags + limites
    if (dto.memory === null) out.memory = null;
    else if (dto.memory !== undefined) {
      const m = dto.memory;
      const memory: MemoryFeature = { enabled: !!m.enabled };
      if (m.capture !== undefined) memory.capture = !!m.capture;
      if (m.team !== undefined) memory.team = !!m.team;
      if (m.briefing !== undefined) memory.briefing = !!m.briefing;
      if (m.limits === null) memory.limits = null;
      else if (m.limits !== undefined) {
        const limits: FeatureLimits = {};
        if (m.limits.retentionDays !== undefined)
          limits.retentionDays = m.limits.retentionDays;
        if (m.limits.briefingMaxChars !== undefined)
          limits.briefingMaxChars = m.limits.briefingMaxChars;
        if (m.limits.recallLimit !== undefined)
          limits.recallLimit = m.limits.recallLimit;
        memory.limits = limits;
      }
      out.memory = memory;
    }
    // assistente no WhatsApp: liga/desliga + limite diário opcional
    if (dto.whatsapp === null) out.whatsapp = null;
    else if (dto.whatsapp !== undefined) {
      out.whatsapp = { enabled: !!dto.whatsapp.enabled };
      if (dto.whatsapp.maxPerDay !== undefined)
        out.whatsapp.maxPerDay = dto.whatsapp.maxPerDay;
      if (dto.whatsapp.blockedTables !== undefined)
        out.whatsapp.blockedTables =
          dto.whatsapp.blockedTables === null
            ? null
            : [...new Set(dto.whatsapp.blockedTables.map((t) => t.trim().toUpperCase()).filter(Boolean))];
      if (dto.whatsapp.loginValidityDays !== undefined)
        out.whatsapp.loginValidityDays = dto.whatsapp.loginValidityDays;
      if (dto.whatsapp.memoria !== undefined) out.whatsapp.memoria = !!dto.whatsapp.memoria;
      if (dto.whatsapp.memoriaDias !== undefined)
        out.whatsapp.memoriaDias = dto.whatsapp.memoriaDias;
      if (dto.whatsapp.graficos !== undefined) out.whatsapp.graficos = !!dto.whatsapp.graficos;
    }
    // segurança de acesso: prazo da sessão por login e "só login"
    if (dto.security == null) out.security = dto.security === null ? null : prev?.security; // ausente mantém
    else {
      // proteção de dados: ausente mantém o que estava; a tela envia sempre
      out.security = { oauthOnly: !!dto.security.oauthOnly, ...opcoesDeDados(dto.security, prev?.security) };
      if (dto.security.sessionHours !== undefined)
        out.security.sessionHours = dto.security.sessionHours;
      // trava de permissões do Sankhya: só guarda o desligamento; ausente = ligada
      if (dto.security.erpPermissions === false) out.security.erpPermissions = false;
      // Central de Certificações: ausente = desligada
      if (dto.security.centralCertificacao === 'observar' || dto.security.centralCertificacao === 'aplicar')
        out.security.centralCertificacao = dto.security.centralCertificacao;
    }
    return out;
  }

  /** URL gravada: no gateway é sempre a do API Gateway; nos legados é obrigatória. */
  private baseUrlFor(apiType: ApiType, baseUrl: string | undefined): string {
    if (apiType === 'gateway') return GATEWAY_BASE_URL;
    const url = (baseUrl || '').trim().replace(/\/+$/, '');
    if (!url) throw new BadRequestException(`URL do ERP obrigatória para apiType=${apiType}`);
    // o endereço do API Gateway não é um ERP: o login legado falharia nele
    if (/^https?:\/\/api\.sankhya\.com\.br(\/|$)/i.test(url)) {
      throw new BadRequestException(`informe a URL do próprio ERP para apiType=${apiType}, não a do API Gateway`);
    }
    return url;
  }

  private pickSecrets(
    apiType: ApiType,
    src: Record<string, string | undefined>,
    requireAll: boolean,
  ): Record<string, string> {
    const allowed = SECRET_FIELDS[apiType];
    const out: Record<string, string> = {};
    for (const key of allowed) {
      const val = src[key];
      if (val !== undefined && val !== '') {
        out[key] = this.vault.encrypt(val);
      } else if (requireAll) {
        throw new BadRequestException(
          `segredo obrigatório ausente para apiType=${apiType}: ${key}`,
        );
      }
    }
    return out;
  }

  private async readSecretRec(
    clientId: string,
  ): Promise<ClientSecretRecord | undefined> {
    const rows = await this.store.readAll<ClientSecretRecord>(SECRETS);
    return rows.find((r) => r.clientId === clientId);
  }

  private async secretFieldsOf(clientId: string): Promise<string[]> {
    const rec = await this.readSecretRec(clientId);
    return rec ? Object.keys(rec.fields) : [];
  }

  async create(dto: CreateClientDto, actorId: string | null = null, limites: LimitesDaEdicao = {}): Promise<ClientPublic> {
    const now = new Date().toISOString();
    const record: ClientRecord = {
      id: randomUUID(),
      name: dto.name.trim(),
      environment: dto.environment.trim(),
      baseUrl: this.baseUrlFor(dto.apiType, dto.baseUrl),
      apiType: dto.apiType,
      databaseType: dto.databaseType ?? null,
      active: true,
      ...(dto.especial ? { especial: true } : {}),
      vpnNetworkId: dto.apiType === 'gateway' ? null : dto.vpnNetworkId?.trim() || null,
      relayActionId: dto.relayActionId?.trim() || null,
      writeStrategy: dto.writeStrategy ?? null,
      activator: this.normalizeActivator(dto.activator),
      features: this.normalizeFeatures(dto.features),
      website: dto.website?.trim() || null,
      branding: this.normalizeBranding(dto.branding, null),
      slug: null,
      whatsappNumber: null,
      glossario: normalizeGlossario(dto.glossario),
      createdBy: actorId,
      ...(limites.confereDestino ? { destinoDoGerente: true } : {}),
      createdAt: now,
      updatedAt: now,
    };
    const fields = this.pickSecrets(dto.apiType, dto as any, true);
    if (limites.mantemSegredos) this.conferirSegredos(null, record.features);
    if (limites.confereDestino) await this.conferirDestinoDe(record, true);

    await this.comRegistro(actorId, null, record, () => this.store.mutate<ClientRecord, true>(CLIENTS, (rows) => {
      record.slug = this.uniqueSlug(rows, `${record.name} ${record.environment}`, record.id);
      record.whatsappNumber = this.checkWhatsapp(rows, record.id, dto.whatsappNumber);
      return { rows: [...rows, record], result: true };
    }));
    const secretRec: ClientSecretRecord = {
      clientId: record.id,
      fields,
      updatedAt: now,
    };
    await this.store.mutate<ClientSecretRecord, true>(SECRETS, (rows) => ({
      rows: [...rows, secretRec],
      result: true,
    }));
    await this.auditGlossario(actorId, record.id, null, record.glossario ?? null);
    return toClientPublic(record, Object.keys(fields));
  }

  async list(): Promise<ClientPublic[]> {
    const rows = await this.store.readAll<ClientRecord>(CLIENTS);
    const secrets = await this.store.readAll<ClientSecretRecord>(SECRETS);
    const byId = new Map(secrets.map((s) => [s.clientId, Object.keys(s.fields)]));
    return rows.map((r) => toClientPublic(r, byId.get(r.id) ?? []));
  }

  async findPublic(id: string): Promise<ClientPublic> {
    const rows = await this.store.readAll<ClientRecord>(CLIENTS);
    const rec = rows.find((r) => r.id === id);
    if (!rec) throw new NotFoundException('cliente não encontrado');
    return toClientPublic(rec, await this.secretFieldsOf(id));
  }

  async findRecord(id: string): Promise<ClientRecord | undefined> {
    const rows = await this.store.readAll<ClientRecord>(CLIENTS);
    return rows.find((r) => r.id === id);
  }

  /**
   * Write-back dos nós descobertos pelo REGISTER do ativador (chamado pela API
   * interna do MCP). Exige ativador já cadastrado; grava expectedNodes.
   */
  async setActivatorNodes(
    id: string,
    nodes: string[],
    cluster?: boolean,
  ): Promise<string[]> {
    const clean = [
      ...new Set((nodes ?? []).map((n) => String(n).trim()).filter(Boolean)),
    ];
    await this.naVez(id, () => this.store.mutate<ClientRecord, void>(CLIENTS, (rows) => {
      const idx = rows.findIndex((r) => r.id === id);
      if (idx < 0) throw new NotFoundException('cliente não encontrado');
      const rec = rows[idx];
      if (!rec.activator) {
        throw new BadRequestException(
          'cliente sem ativador cadastrado; informe actionId/moduleId antes de descobrir os nós',
        );
      }
      const next = [...rows];
      next[idx] = {
        ...rec,
        activator: {
          ...rec.activator,
          expectedNodes: clean,
          // "É cluster?" preenchido sozinho pelo REGISTER.
          ...(typeof cluster === 'boolean' ? { cluster } : {}),
        },
        updatedAt: new Date().toISOString(),
      };
      return { rows: next, result: undefined };
    }));
    return clean;
  }

  /**
   * `limites`: ver LimitesDaEdicao.
   */
  async update(id: string, dto: UpdateClientDto, actorId: string | null = null, limites: LimitesDaEdicao = {}): Promise<ClientPublic> {
    return this.naVez(id, () => this.aplicar(id, dto, actorId, limites));
  }

  /**
   * Uma mudança por vez em cada cliente. O cadastro e a credencial ficam em coleções separadas: sem a
   * fila, duas edições juntas desfaziam uma à outra ou misturavam a senha de uma com o endereço da outra.
   */
  private readonly filas = new Map<string, Promise<unknown>>();
  private naVez<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const minha = (this.filas.get(id) ?? Promise.resolve()).then(fn, fn);
    const fim: Promise<void> = minha.then(() => undefined, () => undefined).then(() => {
      if (this.filas.get(id) === fim) this.filas.delete(id);
    });
    this.filas.set(id, fim);
    return minha;
  }

  private async aplicar(id: string, dto: UpdateClientDto, actorId: string | null, limites: LimitesDaEdicao): Promise<ClientPublic> {
    const existing = await this.findRecord(id);
    if (!existing) throw new NotFoundException('cliente não encontrado');
    if (dto.versao !== undefined && dto.versao !== existing.updatedAt) throw new ConflictException(MUDOU);
    const apiType = dto.apiType ?? existing.apiType;
    // Valida tudo antes de gravar: se a troca de modo falhar nos segredos, o
    // cliente não pode ficar salvo pela metade (modo novo sem as chaves dele).
    const changedApiType = !!dto.apiType && dto.apiType !== existing.apiType;
    const novasCredenciais = changedApiType || (limites.exigeCredencial && this.mudaDestino(existing, dto));
    const completeSecrets = novasCredenciais ? this.pickSecrets(apiType, dto as any, true) : null;
    const rotated = novasCredenciais ? {} : this.pickSecrets(apiType, dto as any, false);

    // a senha é digitada para o servidor que a pessoa viu: sem dizer qual versão abriu, ela poderia ir para outro
    const outroDestino = changedApiType || this.mudaDestino(existing, dto);
    const mexeNoAcesso = Object.keys(rotated).length > 0 || outroDestino;
    if (limites.exigeVersao && mexeNoAcesso && dto.versao === undefined) throw new ConflictException(SEM_VERSAO);

    const updated: ClientRecord = {
      ...existing,
      name: dto.name?.trim() ?? existing.name,
      environment: dto.environment?.trim() ?? existing.environment,
      baseUrl: apiType === 'gateway' || dto.baseUrl
        ? this.baseUrlFor(apiType, dto.baseUrl)
        : existing.apiType === 'gateway'
          ? this.baseUrlFor(apiType, undefined)
          : existing.baseUrl,
      apiType,
      databaseType:
        dto.databaseType === undefined
          ? existing.databaseType ?? null
          : dto.databaseType,
      active: dto.active ?? existing.active,
      especial: dto.especial ?? existing.especial,
      // no modo gateway não há rede do ERP: a VPN não se aplica
      vpnNetworkId: apiType === 'gateway' ? null :
        dto.vpnNetworkId === undefined
          ? existing.vpnNetworkId ?? null
          : dto.vpnNetworkId.trim() || null,
      relayActionId:
        dto.relayActionId === undefined
          ? existing.relayActionId ?? null
          : dto.relayActionId.trim() || null,
      writeStrategy:
        dto.writeStrategy === undefined
          ? existing.writeStrategy ?? null
          : dto.writeStrategy,
      activator: this.normalizeActivator(dto.activator, existing.activator),
      features: this.normalizeFeatures(dto.features, existing.features),
      website: dto.website === undefined ? existing.website ?? null : dto.website?.trim() || null,
      branding: dto.branding === undefined ? existing.branding ?? null : this.normalizeBranding(dto.branding, existing.branding ?? null),
      // glossário: ausente mantém; null ou [] limpa; recusa (400) com dado sensível
      glossario: dto.glossario === undefined ? existing.glossario ?? null : normalizeGlossario(dto.glossario),
      destinoDoGerente: existing.destinoDoGerente,
      // sempre crescente: duas edições no mesmo milissegundo não podem ter a mesma versão
      updatedAt: new Date(Math.max(Date.now(), Date.parse(existing.updatedAt) + 1 || 0)).toISOString(),
    };

    if (limites.confereDestino) updated.destinoDoGerente = outroDestino || existing.destinoDoGerente;
    else if (existing.destinoDoGerente && updated.baseUrl !== existing.baseUrl) {
      // O administrador só assume o endereço que ele mesmo escreveu: tirar a VPN, por exemplo, não aprova o do gerente.
      updated.destinoDoGerente = false;
      // os nós eram do servidor anterior; o registro do ativador descobre os novos
      if (updated.activator && dto.activator?.expectedNodes === undefined) updated.activator = { ...updated.activator, expectedNodes: [] };
    }
    if (limites.mantemSegredos) this.conferirSegredos(existing.features, updated.features);
    if (limites.confereDestino && outroDestino) await this.conferirDestinoDe(updated, dto.activator?.expectedNodes !== undefined);
    // número inválido recusa antes de gravar qualquer coisa
    if (dto.whatsappNumber !== undefined) this.checkWhatsapp([], id, dto.whatsappNumber);
    // Destino novo: a credencial antiga sai antes, e a nova só entra depois do endereço. Numa queda no
    // meio, o cliente fica sem credencial, nunca com a de um servidor e o endereço do outro.
    let anteriores: Record<string, string> = {};
    await this.comRegistro(actorId, existing, updated, async () => {
      if (novasCredenciais || (Object.keys(rotated).length > 0 && this.mudaDestino(existing, dto))) {
        await this.store.mutate<ClientSecretRecord, true>(SECRETS, (rows) => {
          anteriores = rows.find((r) => r.clientId === id)?.fields ?? {};
          return { rows: rows.filter((r) => r.clientId !== id), result: true };
        });
      }

      await this.store.mutate<ClientRecord, true>(CLIENTS, (rows) => {
        const idx = rows.findIndex((r) => r.id === id);
        if (idx < 0) throw new NotFoundException('cliente não encontrado');
        updated.slug = existing.slug || this.uniqueSlug(rows, `${updated.name} ${updated.environment}`, id);
        updated.whatsappNumber = dto.whatsappNumber === undefined
          ? existing.whatsappNumber ?? null
          : this.checkWhatsapp(rows, id, dto.whatsappNumber);
        const next = [...rows];
        next[idx] = updated;
        return { rows: next, result: true };
      });
    });

    // rotação parcial de segredos; ao trocar apiType, o conjunto novo completo (já validado acima)
    if (novasCredenciais || Object.keys(rotated).length > 0) {
      await this.store.mutate<ClientSecretRecord, true>(SECRETS, (rows) => {
        const idx = rows.findIndex((r) => r.clientId === id);
        const prevFields = idx >= 0 ? rows[idx].fields : anteriores;
        let fields: Record<string, string>;
        if (completeSecrets) {
          // começa do zero: só campos válidos para o novo apiType
          fields = completeSecrets;
        } else {
          fields = { ...prevFields, ...rotated };
        }
        const rec: ClientSecretRecord = {
          clientId: id,
          fields,
          updatedAt: new Date().toISOString(),
        };
        const next = [...rows];
        if (idx >= 0) next[idx] = rec;
        else next.push(rec);
        return { rows: next, result: true };
      });
    }

    if (dto.glossario !== undefined) await this.auditGlossario(actorId, id, existing.glossario, updated.glossario ?? null);
    return this.findPublic(id);
  }

  /** A mudança leva as credenciais guardadas para outro servidor? */
  private mudaDestino(atual: ClientRecord, dto: UpdateClientDto): boolean {
    const nos = (v?: string[]) => [...new Set((v ?? []).map((n) => n.trim()).filter(Boolean))].sort().join();
    return (
      (dto.baseUrl !== undefined && atual.apiType !== 'gateway' && this.baseUrlFor(atual.apiType, dto.baseUrl) !== atual.baseUrl) ||
      (dto.vpnNetworkId !== undefined && (dto.vpnNetworkId.trim() || null) !== (atual.vpnNetworkId ?? null)) ||
      (dto.activator?.expectedNodes !== undefined && nos(dto.activator.expectedNodes) !== nos(atual.activator?.expectedNodes))
    );
  }

  remove(id: string): Promise<void> {
    return this.naVez(id, () => this.apagar(id));
  }

  private async apagar(id: string): Promise<void> {
    const removed = await this.store.mutate<ClientRecord, boolean>(
      CLIENTS,
      (rows) => {
        const next = rows.filter((r) => r.id !== id);
        return { rows: next, result: next.length !== rows.length };
      },
    );
    if (!removed) throw new NotFoundException('cliente não encontrado');
    await this.store.mutate<ClientSecretRecord, true>(SECRETS, (rows) => ({
      rows: rows.filter((r) => r.clientId !== id),
      result: true,
    }));
    await this.store.mutate<ClientTestRecord, true>(TESTS, (rows) => ({
      rows: rows.filter((r) => r.clientId !== id),
      result: true,
    }));
    await this.store.mutate<ClientToolSnapshot, true>(SNAPSHOTS, (rows) => ({
      rows: rows.filter((r) => r.clientId !== id),
      result: true,
    }));
  }

  /**
   * Cadastro e segredos em claro, para conectar no ERP. Uso INTERNO apenas. Lidos na vez do cliente:
   * são do mesmo momento, nunca o endereço de antes e a senha de depois de uma edição.
   */
  acesso(id: string): Promise<{ rec: ClientRecord; secrets: Record<string, string> }> {
    return this.naVez(id, async () => {
      const rec = await this.findRecord(id);
      if (!rec) throw new NotFoundException('cliente não encontrado');
      return { rec: rec.destinoDoGerente ? await this.comDestinoConferido(rec) : rec, secrets: await this.resolveSecrets(id) };
    });
  }

  /** `nos`: confere também os nós do ativador, que recebem a sessão do ERP. */
  private async conferirDestinoDe(rec: ClientRecord, nos: boolean): Promise<void> {
    if (rec.apiType === 'gateway') return; // endereço fixo da Sankhya
    const vpn = rec.vpnNetworkId ? await this.vpn.rotasDe(rec.vpnNetworkId) : null;
    await conferirDestino(rec.baseUrl, vpn);
    if (nos) for (const no of rec.activator?.expectedNodes ?? []) await conferirDestino(`http://${no}`, vpn);
  }

  /** O nome pode ter mudado de endereço depois do cadastro, e os nós são gravados pela resposta do próprio ERP. */
  private async comDestinoConferido(rec: ClientRecord): Promise<ClientRecord> {
    await this.conferirDestinoDe(rec, false);
    if (!rec.activator?.expectedNodes?.length) return rec;
    try {
      await this.conferirDestinoDe(rec, true);
      return rec;
    } catch {
      // sem lista o MCP não chama nó nenhum; com parte dela, daria por concluída uma ativação incompleta
      return { ...rec, activator: { ...rec.activator, expectedNodes: [] } };
    }
  }

  /**
   * Só os segredos em claro. Para conectar no ERP use `acesso`, que traz o endereço do mesmo momento. Uso INTERNO apenas
   * (API interna do incremento 4); nunca exposto em rota pública.
   */
  async resolveSecrets(id: string): Promise<Record<string, string>> {
    const rec = await this.readSecretRec(id);
    if (!rec) throw new NotFoundException('segredos do cliente não encontrados');
    const out: Record<string, string> = {};
    for (const [k, blob] of Object.entries(rec.fields)) {
      out[k] = this.vault.decrypt(blob);
    }
    return out;
  }

  /**
   * Localiza um Botão de Ação do projeto no ERP do cliente. Usa as credenciais
   * salvas (quando vem `clientId`, p/ edição) ou as informadas no formulário
   * (criação). `className` é restrito às classes conhecidas.
   */
  async locateButton(input: {
    clientId?: string;
    baseUrl?: string;
    erpUser?: string;
    erpPassword?: string;
    className: string;
  }, limites: LimitesDaEdicao = {}): Promise<LocateButtonResult> {
    if (!LOCATABLE_CLASSES[input.className]) {
      throw new BadRequestException(`classe não suportada: ${input.className}`);
    }
    let baseUrl = input.baseUrl?.trim();
    let user = input.erpUser?.trim();
    let pass = input.erpPassword;
    if (input.clientId) {
      const { rec, secrets } = await this.acesso(input.clientId);
      baseUrl = rec.baseUrl;
      user = secrets.erpUser;
      pass = secrets.erpPassword;
    }
    if (!baseUrl || !user || !pass) {
      throw new BadRequestException(
        'informe URL base, usuário e senha do ERP (ou salve o cliente antes de localizar).',
      );
    }
    // ainda sem cadastro não há VPN escolhida: rede interna só depois de salvar
    if (limites.confereDestino && !input.clientId) await conferirDestino(baseUrl, null);
    return locateActionButton(baseUrl, user, pass, input.className);
  }

  /**
   * Testa a conexão real com o ERP do cliente usando os segredos do cofre,
   * pelo mesmo serviço que o MCP usa (login legado ou OAuth do Gateway) e,
   * no legado, uma consulta somente-leitura para provar a tool. Admin apenas.
   * Nunca retorna segredos em claro — só o resultado passo a passo.
   */
  async testConnection(id: string): Promise<TestResult> {
    const { rec, secrets } = await this.acesso(id);
    const vpn = await this.vpnHintFor(rec);
    const result = await testClientConnection(rec, secrets, vpn);
    await this.persistTest(id, result);
    return result;
  }

  /**
   * Rede VPN vinculada ao cliente (só o vínculo explícito: faixas iguais podem
   * ser de clientes diferentes) e seu status, para o preflight do teste.
   */
  private async vpnHintFor(
    rec: ClientRecord,
  ): Promise<{ label: string; status: string } | undefined> {
    const net = rec.vpnNetworkId
      ? await this.vpn.findRecord(rec.vpnNetworkId)
      : undefined;
    if (!net) return undefined;
    const status = await this.vpn.statusOf(net);
    return { label: net.label, status };
  }

  /** Grava o teste no histórico (limitado) e atualiza o retrato de ferramentas. */
  private async persistTest(clientId: string, result: TestResult): Promise<void> {
    const record: ClientTestRecord = {
      id: randomUUID(),
      clientId,
      at: result.finishedAt,
      ok: result.ok,
      apiType: result.apiType,
      durationMs: result.durationMs,
      result,
    };
    await this.store.mutate<ClientTestRecord, true>(TESTS, (rows) => {
      const mine = rows
        .filter((r) => r.clientId === clientId)
        .concat(record)
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, HISTORY_LIMIT);
      const others = rows.filter((r) => r.clientId !== clientId);
      return { rows: [...others, ...mine], result: true };
    });

    const snapshot: ClientToolSnapshot = {
      clientId,
      updatedAt: result.finishedAt,
      apiType: result.apiType,
      ok: result.ok,
      summary: result.summary,
      tools: result.tools,
    };
    await this.store.mutate<ClientToolSnapshot, true>(SNAPSHOTS, (rows) => {
      const others = rows.filter((r) => r.clientId !== clientId);
      return { rows: [...others, snapshot], result: true };
    });
  }

  /** Histórico de testes + último retrato de ferramentas do cliente. */
  async getTestHistory(
    id: string,
  ): Promise<{ snapshot: ClientToolSnapshot | null; history: ClientTestRecord[] }> {
    const rec = await this.findRecord(id);
    if (!rec) throw new NotFoundException('cliente não encontrado');
    const tests = await this.store.readAll<ClientTestRecord>(TESTS);
    const snaps = await this.store.readAll<ClientToolSnapshot>(SNAPSHOTS);
    const history = tests
      .filter((r) => r.clientId === id)
      .sort((a, b) => b.at.localeCompare(a.at));
    const snapshot = snaps.find((s) => s.clientId === id) ?? null;
    return { snapshot, history };
  }
}
