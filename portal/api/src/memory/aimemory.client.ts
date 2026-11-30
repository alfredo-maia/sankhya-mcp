import { Injectable, Logger } from '@nestjs/common';

/**
 * Cliente HTTP para o servidor `ai-memory` (binário Rust em produção,
 * `https://ai-memory.aponta.cloud`). Dois planos de uso:
 *
 *  - PROVISIONAMENTO (admin/root): usa o ROOT bearer de `AI_MEMORY_ADMIN_TOKEN`
 *    contra a superfície `/admin/*` para criar projetos restricted, usuários,
 *    grants e emitir chaves `aim_` por usuário.
 *  - RUNTIME (como usuário): recebe a chave `aim_` do usuário e fala JSON-RPC 2.0
 *    com as tools de memória em `POST /mcp` (`Authorization: Bearer <aim_>`).
 *
 * TUDO DESLIGADO por default: sem `AI_MEMORY_ADMIN_TOKEN`, `configured()` é
 * `false` e a fachada responde "memória não configurada" (no-op seguro).
 *
 * O SHAPE EXATO da API do ai-memory (rotas `/admin/*`, corpos e nomes de campos,
 * envelope JSON-RPC das tools) está ISOLADO no bloco `SHAPES` abaixo — é o único
 * ponto a ajustar caso o contrato real difira do inferido pela doc/CLI do binário
 * (`ai-memory user|api-key|project --help` + strings do binário). Ver NOTAS.
 */

/** Erro de transporte/HTTP do ai-memory. `status` é o HTTP dele (0 = rede/timeout). */
export class AiMemoryError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'AiMemoryError';
    this.status = status;
  }
}

export type MemoryLevel = 'read' | 'write';

export interface WritePageArgs {
  workspace: string;
  project: string;
  path: string;
  body: string;
  tier?: string;
  pinned?: boolean;
}
export interface QueryArgs {
  workspace: string;
  project: string;
  query: string;
  limit?: number;
}
export interface BriefingArgs {
  workspace: string;
  project: string;
}
export interface DeletePageArgs {
  workspace: string;
  project: string;
  path: string;
}
export interface ListArgs {
  workspace: string;
  project: string;
  limit?: number;
}

/** Linha de resultado do wiki (shape frouxo: `path` sempre presente). */
export type MemoryRecord = { path: string } & Record<string, unknown>;

interface AdminConfig {
  url: string;
  adminToken: string;
}

const DEFAULT_URL = 'https://ai-memory.aponta.cloud';

@Injectable()
export class AiMemoryClient {
  private readonly log = new Logger('AiMemoryClient');

  private timeoutMs(): number {
    return Number(process.env.AI_MEMORY_TIMEOUT_MS || 15000);
  }

  /** URL base (sempre tem default); sem barra final. */
  private baseUrl(): string {
    return String(process.env.AI_MEMORY_URL || DEFAULT_URL).replace(/\/+$/, '');
  }

  /** Config admin ou null quando o root token não está presente (= desligado). */
  private admin(): AdminConfig | null {
    const adminToken = process.env.AI_MEMORY_ADMIN_TOKEN;
    if (!adminToken || !adminToken.trim()) return null;
    return { url: this.baseUrl(), adminToken: adminToken.trim() };
  }

  /** Fachada ligada só quando há URL (default) + ROOT token configurados. */
  configured(): boolean {
    return this.admin() !== null;
  }

  // ======================================================================
  // ===== SHAPES: único ponto a ajustar contra o servidor real ===========
  // PROVADOS contra `https://ai-memory.aponta.cloud` (binário Rust 3.4.5), num
  // workspace descartável, em 2026-11. NOTAS do que foi observado:
  //  - NÃO existe criação administrativa de projeto: `POST /admin/projects` → 405
  //    (allow: GET,HEAD). O WORKSPACE+PROJETO nascem no 1º `memory_write_page` do
  //    usuário (que vira o CRIADOR e mantém acesso mesmo sob `restricted`).
  //  - `POST /admin/projects/access {workspace,project,mode}` e
  //    `POST /admin/users/{u}/grant {workspace,project,level}` só funcionam DEPOIS
  //    que o projeto existe (senão 404 "workspace/project not found"). Por isso a
  //    ordem é: write (cria) → restricted → grant. Ver PROVISIONAMENTO abaixo.
  //  - `POST /admin/api-credentials` (SEM barra final; com barra = 404) devolve
  //    `{ credential:{id,user_id,label,preview,created_at}, token:"aim_…" }` — o
  //    segredo `aim_` vem UMA vez no campo de topo **`token`**.
  // ======================================================================
  private static readonly SHAPES = {
    // --- Admin (ROOT bearer) ---
    setProjectAccess: (workspace: string, project: string, mode: 'open' | 'restricted') => ({
      path: '/admin/projects/access',
      body: { workspace, project, mode } as Record<string, unknown>,
    }),
    createHumanUser: (username: string) => ({
      path: '/admin/human-users',
      body: { username } as Record<string, unknown>,
    }),
    grant: (username: string, workspace: string, project: string, level: MemoryLevel) => ({
      // `/admin/users/{username}/grant` — corpo com workspace/project/level
      path: `/admin/users/${encodeURIComponent(username)}/grant`,
      body: { workspace, project, level } as Record<string, unknown>,
    }),
    createApiKey: (username: string, label: string) => ({
      // SEM barra final (com barra = 404).
      path: '/admin/api-credentials',
      body: { username, label } as Record<string, unknown>,
    }),
    /**
     * Extrai o segredo `aim_` da resposta de criação de credencial. PROVADO: o
     * segredo vem no campo de topo `token`. Mantemos fallbacks defensivos.
     */
    extractAimKey: (payload: unknown): string | null => {
      const p = (payload ?? {}) as Record<string, unknown>;
      const nested = (p.credential as Record<string, unknown> | undefined) ?? {};
      const candidates = [
        p.token, // ← PROVADO
        p.secret,
        p.api_key,
        p.apiKey,
        p.plaintext,
        p.value,
        nested.token,
        nested.secret,
      ];
      for (const c of candidates) {
        if (typeof c === 'string' && c.startsWith('aim_')) return c;
      }
      // fallback: qualquer string aim_ no payload (topo ou em credential)
      for (const v of [...Object.values(p), ...Object.values(nested)]) {
        if (typeof v === 'string' && v.startsWith('aim_')) return v;
      }
      return null;
    },
    // --- Runtime (JSON-RPC 2.0 em /mcp, Bearer = aim_) ---
    mcpEndpoint: '/mcp',
    // --- Manutenção (tools chamadas com o ROOT token via /mcp) ---
    // O root pode invocar tools em QUALQUER projeto via /mcp (provado). Estas
    // compilam/propõem conhecimento a partir das observações já capturadas.
    consolidateTool: 'memory_consolidate',
    autoImproveTool: 'memory_auto_improve',
    // --- Ingestão de OBSERVAÇÃO de sessão (ROOT token, via /hook) ---
    // PROVADO ao vivo + fonte (ai-memory-hooks/src/payload.rs `struct HookQuery`):
    // o `/hook` honra `workspace`/`project`/`session_id`/`agent`/`event` como
    // parâmetros de QUERY STRING (não no corpo). O corpo é o payload do evento
    // (`cwd` + `tool_name`/`extra`). Resposta 202 "queued" (assíncrono).
    hookPath: (event: string, workspace: string, project: string, sessionId: string): string =>
      `/hook?event=${encodeURIComponent(event)}` +
      // agent=claude-code: o ai-memory só extrai/retém corpo de evento para
      // agentes RECONHECIDOS (ClaudeCode-shaped). Com um nome não reconhecido
      // ("sankhya") ele ignora o payload e grava a observação VAZIA.
      `&agent=claude-code` +
      `&workspace=${encodeURIComponent(workspace)}` +
      `&project=${encodeURIComponent(project)}` +
      `&session_id=${encodeURIComponent(sessionId)}`,
  } as const;

  /** Mensagem/código de erro do ai-memory que significa "não existe (ainda)". */
  private static isNotFound(e: unknown): boolean {
    return (
      e instanceof AiMemoryError &&
      (e.status === 404 || e.status === -32602 || /not found/i.test(e.message))
    );
  }

  // ======================================================================
  // ===== Transporte =====================================================
  // ======================================================================

  /** POST JSON autenticado; devolve o corpo já parseado (ou texto). Lança AiMemoryError. */
  private async post(
    path: string,
    bearer: string,
    body: unknown,
    accept = 'application/json',
  ): Promise<unknown> {
    const url = `${this.baseUrl()}${path}`;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.timeoutMs());
    let res: Awaited<ReturnType<typeof fetch>>;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: accept,
          Authorization: `Bearer ${bearer}`,
        },
        body: JSON.stringify(body),
        signal: ctl.signal,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new AiMemoryError(`ai-memory indisponível (${path}): ${msg}`, 0);
    } finally {
      clearTimeout(timer);
    }

    const text = await res.text();
    if (!res.ok) {
      // Nunca logar o bearer; só status e um recorte curto do corpo.
      throw new AiMemoryError(
        `ai-memory ${res.status} em ${path}: ${text.slice(0, 300)}`,
        res.status,
      );
    }
    return AiMemoryClient.parseBody(text, res.headers.get('content-type'));
  }

  /** Suporta corpo JSON e SSE (text/event-stream) do transporte streamable HTTP. */
  private static parseBody(text: string, contentType: string | null): unknown {
    const ct = contentType || '';
    if (ct.includes('text/event-stream')) {
      // Pega o último frame `data:` e tenta parsear como JSON.
      const frames = text
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .filter(Boolean);
      const last = frames[frames.length - 1];
      if (last) {
        try {
          return JSON.parse(last);
        } catch {
          return last;
        }
      }
      return null;
    }
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  /** Chamada admin (ROOT bearer). Tolera idempotência via `okIfConflict`. */
  private async adminPost(
    path: string,
    body: unknown,
    okIfConflict = false,
  ): Promise<unknown> {
    const cfg = this.admin();
    if (!cfg) throw new AiMemoryError('ai-memory não configurado (sem ADMIN token)', 503);
    try {
      return await this.post(path, cfg.adminToken, body);
    } catch (e) {
      if (
        okIfConflict &&
        e instanceof AiMemoryError &&
        (e.status === 409 || /exist|already|unchanged/i.test(e.message))
      ) {
        return null; // já existia — idempotente
      }
      throw e;
    }
  }

  /** `tools/call` JSON-RPC 2.0 no /mcp, autenticado como o usuário (aim_). */
  private async mcpCall(
    aimKey: string,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const envelope = {
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name: tool, arguments: args },
    };
    const parsed = await this.post(
      AiMemoryClient.SHAPES.mcpEndpoint,
      aimKey,
      envelope,
      'application/json, text/event-stream',
    );
    return AiMemoryClient.unwrapMcp(parsed, tool);
  }

  /** Desembrulha o resultado JSON-RPC: erro → lança; result.content[].text → JSON. */
  private static unwrapMcp(parsed: unknown, tool: string): unknown {
    const r = (parsed ?? {}) as Record<string, unknown>;
    if (r.error) {
      const err = r.error as Record<string, unknown>;
      throw new AiMemoryError(
        `ai-memory tool ${tool}: ${String(err.message ?? JSON.stringify(err))}`,
        typeof err.code === 'number' ? (err.code as number) : 0,
      );
    }
    const result = (r.result ?? r) as Record<string, unknown>;
    // structuredContent quando presente é o payload tipado.
    if (result.structuredContent !== undefined) return result.structuredContent;
    const content = result.content as Array<Record<string, unknown>> | undefined;
    if (Array.isArray(content)) {
      const textNode = content.find((c) => c && c.type === 'text' && typeof c.text === 'string');
      if (textNode) {
        const t = textNode.text as string;
        try {
          return JSON.parse(t);
        } catch {
          return t;
        }
      }
    }
    return result;
  }

  // ======================================================================
  // ===== PROVISIONAMENTO (admin/root) ===================================
  // ======================================================================

  /**
   * Garante o modo `restricted` do projeto. NÃO cria o projeto — ele nasce no 1º
   * `memory_write_page` do usuário (não há criação administrativa de projeto no
   * ai-memory). Chamar SEMPRE depois do primeiro write. Idempotente; tolera
   * "não existe ainda" (ex.: projeto só-leitura nunca escrito) como no-op.
   */
  async ensureProjectRestricted(workspace: string, project: string): Promise<boolean> {
    const access = AiMemoryClient.SHAPES.setProjectAccess(workspace, project, 'restricted');
    try {
      await this.adminPost(access.path, access.body, true);
      return true;
    } catch (e) {
      if (!AiMemoryClient.isNotFound(e)) throw e;
      return false; // projeto ainda não existe (sem páginas) — nada a restringir
    }
  }

  /** Cria o usuário humano (idempotente). */
  async ensureUser(username: string): Promise<void> {
    const op = AiMemoryClient.SHAPES.createHumanUser(username);
    await this.adminPost(op.path, op.body, true);
  }

  /**
   * Concede read|write do usuário a um projeto. O projeto precisa existir (senão
   * 404); tolera-se "não existe ainda" como no-op — o criador já tem acesso e os
   * demais recebem o grant quando o projeto passa a existir. Idempotente.
   */
  async grant(
    username: string,
    workspace: string,
    project: string,
    level: MemoryLevel,
  ): Promise<boolean> {
    const op = AiMemoryClient.SHAPES.grant(username, workspace, project, level);
    try {
      await this.adminPost(op.path, op.body, true);
      return true;
    } catch (e) {
      if (!AiMemoryClient.isNotFound(e)) throw e;
      return false; // projeto ainda não existe — grant será reaplicado quando existir
    }
  }

  /** Emite uma chave `aim_` para o usuário; devolve o segredo (mostrado UMA vez). */
  async createApiKey(username: string, label: string): Promise<string> {
    const op = AiMemoryClient.SHAPES.createApiKey(username, label);
    const payload = await this.adminPost(op.path, op.body, false);
    const key = AiMemoryClient.SHAPES.extractAimKey(payload);
    if (!key) {
      throw new AiMemoryError(
        'ai-memory não retornou a chave aim_ ao criar a credencial (shape inesperado)',
        502,
      );
    }
    return key;
  }

  // ======================================================================
  // ===== RUNTIME (como usuário, Bearer = aim_) ==========================
  // ======================================================================

  /**
   * Escreve (ou substitui) uma página. PROVADO: args `{workspace,project,path,
   * body}`; resposta `{page_id,path,checkpoint}`. O 1º write de um projeto cria o
   * workspace+projeto (e torna o usuário o CRIADOR). `tier`/`pinned` só são
   * enviados se fornecidos (o service não os usa).
   */
  async writePage(aimKey: string, a: WritePageArgs): Promise<{ path: string }> {
    const args: Record<string, unknown> = {
      workspace: a.workspace,
      project: a.project,
      path: a.path,
      body: a.body,
    };
    if (a.tier) args.tier = a.tier;
    if (a.pinned) args.pinned = a.pinned;
    const out = (await this.mcpCall(aimKey, 'memory_write_page', args)) as
      | Record<string, unknown>
      | undefined;
    const path = (out && typeof out.path === 'string' ? out.path : a.path) as string;
    return { path };
  }

  /**
   * Busca semântica. PROVADO: resposta `{hits:[{id,path,title,snippet,rank}]}`
   * (campo é **`hits`**). Ignoramos `global_scope_hits` (páginas de perfil global,
   * fora do projeto). Projeto/workspace inexistente → `[]` (no-op seguro).
   */
  async query(aimKey: string, a: QueryArgs): Promise<MemoryRecord[]> {
    const args: Record<string, unknown> = {
      workspace: a.workspace,
      project: a.project,
      query: a.query,
    };
    if (a.limit) args.limit = a.limit;
    try {
      const out = await this.mcpCall(aimKey, 'memory_query', args);
      return AiMemoryClient.asRecords(out, ['hits']);
    } catch (e) {
      if (AiMemoryClient.isNotFound(e)) return [];
      throw e;
    }
  }

  /** Snapshot estruturado do projeto. Inexistente → `null` (no-op seguro). */
  async briefing(aimKey: string, a: BriefingArgs): Promise<unknown> {
    try {
      return await this.mcpCall(aimKey, 'memory_briefing', {
        workspace: a.workspace,
        project: a.project,
      });
    } catch (e) {
      if (AiMemoryClient.isNotFound(e)) return null;
      throw e;
    }
  }

  async deletePage(aimKey: string, a: DeletePageArgs): Promise<{ path: string; deleted: boolean }> {
    const out = (await this.mcpCall(aimKey, 'memory_delete_page', {
      workspace: a.workspace,
      project: a.project,
      path: a.path,
    })) as Record<string, unknown> | undefined;
    // PROVADO no servidor real: memory_delete_page responde `deleted: true`
    // MESMO para path inexistente. O sinal confiável de remoção REAL é o campo
    // `checkpoint` (novo checkpoint gerado pela remoção): não-null quando havia
    // a página e foi removida; null em no-op (inexistente/já apagada).
    // (`pre_checkpoint` é sempre null aqui — não serve.)
    const removed = !!(out && out.checkpoint != null);
    return { path: a.path, deleted: removed };
  }

  /**
   * Páginas mais recentes. PROVADO: `memory_recent` responde `{hits:[{id,path,
   * title,snippet}]}` (mesmo campo `hits` do query). Inexistente → `[]`.
   */
  async list(aimKey: string, a: ListArgs): Promise<MemoryRecord[]> {
    const args: Record<string, unknown> = {
      workspace: a.workspace,
      project: a.project,
    };
    if (a.limit) args.limit = a.limit;
    try {
      const out = await this.mcpCall(aimKey, 'memory_recent', args);
      return AiMemoryClient.asRecords(out, ['hits']);
    } catch (e) {
      if (AiMemoryClient.isNotFound(e)) return [];
      throw e;
    }
  }

  /**
   * P6c: páginas de atividade recentes de um projeto gerido com ROOT (lazy, como
   * observe/consolidate — ex.: `atividade`, que nasce do `/hook` e não tem chave
   * `aim_` de usuário). Lê via `memory_recent` com o ROOT token e filtra aos
   * RESUMOS DE SESSÃO (`sessions/*.md`) — é o que a consolidação por sessão
   * (P6b) gera. Best-effort: não configurado / inexistente / erro → `[]`
   * (NUNCA lança; o briefing jamais pode quebrar a abertura da sessão).
   */
  async recentActivityRoot(
    workspace: string,
    project: string,
    limit: number,
  ): Promise<MemoryRecord[]> {
    const cfg = this.admin();
    if (!cfg) return [];
    try {
      const out = await this.mcpCall(cfg.adminToken, 'memory_recent', {
        workspace,
        project,
        limit,
      });
      return AiMemoryClient.asRecords(out, ['hits']).filter(
        (r) => typeof r.path === 'string' && r.path.startsWith('sessions/'),
      );
    } catch {
      return [];
    }
  }

  // ======================================================================
  // ===== MANUTENÇÃO (admin/root via /mcp) ===============================
  // Operações server-side (sem identidade de usuário): usam o ROOT bearer de
  // `AI_MEMORY_ADMIN_TOKEN`, não uma chave `aim_`. Reaproveitam o helper de
  // `/mcp` (`mcpCall`), passando o root token no header. Projeto inexistente é
  // tratado como no-op NEUTRO (retorna `{ ok:false, skipped }`, nunca erro).
  // ======================================================================

  /**
   * Compila as observações acumuladas do projeto em páginas duráveis
   * (`memory_consolidate`). Chamada com o ROOT token. Passa `workspace`+`project`
   * para escopar explicitamente (como as demais tools). Projeto inexistente
   * (time nunca escrito) → no-op neutro.
   */
  async consolidate(
    workspace: string,
    project: string,
  ): Promise<{ ok: boolean; skipped?: string }> {
    return this.maintenanceCall(AiMemoryClient.SHAPES.consolidateTool, workspace, project);
  }

  /**
   * Propõe lições duráveis a partir da sessão/observações do projeto
   * (`memory_auto_improve`), com o ROOT token. Projeto inexistente → no-op neutro.
   */
  async autoImprove(
    workspace: string,
    project: string,
  ): Promise<{ ok: boolean; skipped?: string }> {
    return this.maintenanceCall(AiMemoryClient.SHAPES.autoImproveTool, workspace, project);
  }

  /** Dispara uma tool de manutenção com o ROOT bearer; not-found vira no-op. */
  private async maintenanceCall(
    tool: string,
    workspace: string,
    project: string,
  ): Promise<{ ok: boolean; skipped?: string }> {
    const cfg = this.admin();
    if (!cfg) return { ok: false, skipped: 'não configurado' };
    try {
      await this.mcpCall(cfg.adminToken, tool, { workspace, project });
      return { ok: true };
    } catch (e) {
      if (AiMemoryClient.isNotFound(e)) return { ok: false, skipped: 'projeto inexistente' };
      throw e;
    }
  }

  /**
   * Emite uma OBSERVAÇÃO de sessão no projeto da empresa via `/hook`, com o ROOT
   * token (é INGESTÃO DE MANUTENÇÃO, de alta frequência — não a chave `aim_` do
   * usuário). O `/hook` deriva a observação do evento; o servidor cria o projeto
   * sob o workspace se ele ainda não existir. Monta a URL com workspace/project/
   * session_id/event como QUERY STRING e envia o payload do evento no corpo
   * (`{cwd:'', tool_name, extra}`). Resposta 202 "queued" (assíncrono) ⇒ `{ok:true}`.
   *
   * BEST-EFFORT: NUNCA lança. Sem ROOT token (`!configured()`) ou qualquer erro
   * de transporte/HTTP ⇒ `{ok:false}` (no-op silencioso).
   */
  async observe(args: {
    workspace: string;
    project: string;
    event: string;
    sessionId: string;
    tool?: string;
    entities?: Record<string, unknown>;
  }): Promise<{ ok: boolean }> {
    const cfg = this.admin();
    if (!cfg) return { ok: false };
    // LIFECYCLE (P6b): session-start / session-end são emitidos como o EVENTO
    // REAL ao `/hook` (não como user-prompt). O ai-memory seta started_at /
    // ended_at e, no session-end, consolida a sessão numa página de resumo
    // (scheduler assíncrono) no projeto `atividade`. Corpo mínimo {cwd, session_id}.
    if (args.event === 'session-start' || args.event === 'session-end') {
      const lifePath = AiMemoryClient.SHAPES.hookPath(
        args.event,
        args.workspace,
        args.project,
        args.sessionId,
      );
      try {
        await this.post(lifePath, cfg.adminToken, {
          cwd: '',
          session_id: args.sessionId,
        });
        return { ok: true };
      } catch {
        return { ok: false };
      }
    }
    // RESUMO ESTRUTURAL (P6a): o ai-memory, por desenho, só retém corpo livre de
    // eventos de TEXTO (user-prompt) e, para tools, descarta I/O de FAMÍLIA
    // desconhecida — nossas `mge_*` são desconhecidas, então um `post-tool-use`
    // viraria observação VAZIA. Então encodamos um resumo estrutural curto
    // (tool + entidades da whitelist) e emitimos como `user-prompt`, que o
    // ai-memory retém inteiro. NUNCA contém o VALOR gravado (barrado na captura
    // e de novo em sanitizeEntities, no portal) — só estrutura.
    const summary = AiMemoryClient.activitySummary(args.tool, args.entities);
    if (!summary) return { ok: false };
    const path = AiMemoryClient.SHAPES.hookPath(
      'user-prompt',
      args.workspace,
      args.project,
      args.sessionId,
    );
    try {
      // `post` aceita 2xx (202 inclusive) e devolve o corpo ("queued"); !ok lança.
      await this.post(path, cfg.adminToken, { cwd: '', prompt: summary });
      return { ok: true };
    } catch {
      // best-effort: erro de rede/HTTP do ai-memory não propaga.
      return { ok: false };
    }
  }

  /**
   * Monta o resumo estrutural de uma observação de atividade a partir do nome
   * da tool e das entidades (já whitelisted/sanitizadas). Puro e determinístico.
   * Ex.: `atividade ERP: mge_pref_salvar · chave=PRECALLSERV`.
   * Retorna '' quando não há nada estrutural a registrar (o chamador então pula).
   */
  static activitySummary(tool?: string, entities?: Record<string, unknown>): string {
    const t = (tool || '').trim();
    const parts = Object.entries(entities || {})
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => `${k}=${String(v)}`);
    if (!t && parts.length === 0) return '';
    const tail = parts.length > 0 ? ` · ${parts.join(', ')}` : '';
    return `atividade ERP: ${t || '(tool)'}${tail}`;
  }

  /** Normaliza a resposta de uma tool numa lista de registros com `path`. */
  private static asRecords(out: unknown, keys: string[]): MemoryRecord[] {
    let arr: unknown = out;
    if (out && !Array.isArray(out) && typeof out === 'object') {
      const o = out as Record<string, unknown>;
      for (const k of keys) {
        if (Array.isArray(o[k])) {
          arr = o[k];
          break;
        }
      }
    }
    if (!Array.isArray(arr)) return [];
    return (arr as unknown[])
      .filter((x) => x && typeof x === 'object')
      .map((x) => {
        const rec = x as Record<string, unknown>;
        const path =
          typeof rec.path === 'string'
            ? rec.path
            : typeof rec.id === 'string'
              ? rec.id
              : '';
        return { ...rec, path } as MemoryRecord;
      });
  }
}
