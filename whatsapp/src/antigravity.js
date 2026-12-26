// Chamada ao Antigravity CLI em modo não interativo (agy --no-server -p), isolado:
// sem comandos de terminal, sem leitura/escrita de arquivos e sem acesso web; só as ferramentas
// de consulta do MCP do snkia (enabledTools + eager) com o token só leitura da pessoa.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_TZ, READ_TOOLS, errorKindOf, systemPrompt } from './claude.js';

export const DEFAULT_AGY_MODEL = 'gemini-4-carbon-medium';
export const DEFAULT_CLAUDE_COOLDOWN_MS = 5 * 60 * 1000;

/** Caminho do token OAuth salvo pelo `agy login` no HOME atual. */
export function agyTokenPath(env = process.env) {
    const home = env.HOME || os.homedir();
    return path.join(home, '.gemini', 'antigravity-cli', 'antigravity-oauth-token');
}

/** True quando há credencial do Antigravity disponível (OAuth do `agy login` ou GEMINI_API_KEY). */
export function antigravityAvailable(env = process.env) {
    return Boolean(env.GEMINI_API_KEY || existsSync(agyTokenPath(env)));
}

/**
 * Converte a URL e os headers do MCP do snkia para o formato `.agents/mcp_config.json` do agy:
 * somente as ferramentas em READ_TOOLS, carregadas como eager (sem precisar ler schema em disco).
 */
export function agyMcpConfigFor({ url, headers }) {
    const tools = Object.fromEntries(READ_TOOLS.map((t) => [t, { eager: true }]));
    return {
        mcpServers: {
            sankhya: {
                serverUrl: url,
                headers: headers ? { ...headers } : {},
                enabledTools: [...READ_TOOLS],
                tools,
                timeoutSeconds: 180,
            },
        },
    };
}

/** Lê o `mcp.json` já gravado para o Claude e converte para o formato do Antigravity. */
export function agyMcpConfigFromClaudeFile(mcpConfigPath) {
    const raw = JSON.parse(readFileSync(mcpConfigPath, 'utf8'));
    const s = raw?.mcpServers?.sankhya;
    if (!s?.url) throw new Error('mcp.json sem servidor sankhya');
    return agyMcpConfigFor({ url: s.url, headers: s.headers });
}

/**
 * Regras de isolamento do Antigravity (`--settings`):
 * - sem imagens: bloqueia tudo que não for ferramenta de consulta do MCP do snkia;
 * - com imagens: libera `read_file` APENAS na pasta temporária das imagens desta chamada e nega
 *   o workspace e os diretórios do sistema/dados (no modo default, qualquer outro caminho fora
 *   do workspace cai em Ask -> soft-denied no modo headless).
 */
export function agySettings({ agyDir, parentDir = null, imgDir = null, useGeminiApiKey = false }) {
    const allow = READ_TOOLS.map((t) => `mcp(sankhya/${t})`);
    if (imgDir) allow.push(`read_file(${imgDir})`);
    const deny = imgDir
        ? ['command(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'download_url(*)',
            `read_file(${agyDir})`,
            ...(parentDir && parentDir !== agyDir ? [`read_file(${parentDir})`] : []),
            'read_file(/data)', 'read_file(/app)', 'read_file(/etc)', 'read_file(/proc)',
            'read_file(/sys)', 'read_file(/home)', 'read_file(/var)', 'read_file(/usr)', 'read_file(/root)']
        : ['command(*)', 'read_file(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'download_url(*)'];
    const settings = {
        agentMode: '',
        toolPermission: 'request-review',
        trustedWorkspaces: [agyDir],
        disableSlashCommands: true,
        permissions: { allow, deny },
    };
    if (useGeminiApiKey) settings.modelProvider = 'gemini';
    return settings;
}

/** Prompt de sistema em AGENTS.md (mesmas regras do Claude + sem links file:// no WhatsApp). */
export function agySystemPrompt(link, now = new Date(), tz = DEFAULT_TZ, memoria = null, glossario = null, historico = false, graficos = false, agenda = null, voz = false, caderno = null) {
    return `${systemPrompt(link, now, tz, memoria, glossario, historico, graficos, agenda, voz, caderno)}
- Nunca inclua links file://, caminhos de arquivo ou marcação de código na resposta.`;
}

/** Argumentos do `agy --no-server -p`. */
export function agyArgs({ prompt, model = DEFAULT_AGY_MODEL, settings, resumeId = null }) {
    const args = ['--no-server', '-p', prompt, '--output-format', 'json', '--disable-slash-commands',
        '--model', model, '--settings', JSON.stringify(settings)];
    if (resumeId) args.push('--conversation', resumeId);
    return args;
}

/** Resultado final do agy normalizado no mesmo formato que `runClaude` devolve. */
export function resultadoDoAntigravity(out) {
    let parsed = null;
    try { parsed = JSON.parse(out); } catch {
        const linhas = String(out).split('\n').map((l) => l.trim()).filter((l) => l.startsWith('{'));
        for (let i = linhas.length - 1; i >= 0; i--) {
            try {
                const cand = JSON.parse(linhas[i]);
                if (cand && typeof cand === 'object' && 'status' in cand) { parsed = cand; break; }
            } catch { /* linha inválida */ }
        }
    }
    if (!parsed || typeof parsed !== 'object' || !('status' in parsed)) throw new Error('sem resultado');
    const ok = parsed.status === 'SUCCESS';
    return {
        result: ok ? String(parsed.response ?? '') : String(parsed.error || parsed.response || parsed.status || 'erro no antigravity'),
        session_id: parsed.conversation_id || null,
        num_turns: Number.isFinite(parsed.num_turns) ? parsed.num_turns : 1,
        is_error: !ok,
        provider: 'antigravity',
    };
}

/** Motivo resumido do erro do Antigravity, para o log (sem o texto inteiro). */
export function errorKindOfAntigravity(res) {
    const t = String(res?.result ?? '').toLowerCase();
    if (/auth|login|unauthenticated|credential|api key|401|403|oauth|token/.test(t)) return 'credencial-do-antigravity';
    if (/quota|limit|429|rate|exhausted|overloaded|503|529|resource_exhausted/.test(t)) return 'limite-do-antigravity';
    return 'erro-do-antigravity';
}

/**
 * Executa uma pergunta no Antigravity CLI de forma isolada.
 * params: { prompt, link, mcpConfigPath, model, resumeId, now, tz, memoria, glossario, imagens, historico, graficos }
 * opts: { bin, cwd, env, timeoutMs, tmpDir }
 */
export function runAntigravity(params, { bin = 'agy', cwd, env = process.env, timeoutMs = 180000, tmpDir = os.tmpdir(), signal = null } = {}) {
    const { prompt, link, mcpConfigPath, model = DEFAULT_AGY_MODEL, resumeId = null, now = new Date(),
        tz = DEFAULT_TZ, memoria = null, glossario = null, imagens = [], historico = false, graficos = false, agenda = null, voz = false, caderno = null } = params;
    const agyDir = path.join(cwd, 'agy');
    const agentsDir = path.join(agyDir, '.agents');
    mkdirSync(agentsDir, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(agyDir, 'AGENTS.md'), agySystemPrompt(link, now, tz, memoria, glossario, historico, graficos, agenda, voz, caderno), { mode: 0o600 });
    writeFileSync(path.join(agentsDir, 'mcp_config.json'), JSON.stringify(agyMcpConfigFromClaudeFile(mcpConfigPath)), { mode: 0o600 });

    let imgDir = null;
    let finalPrompt = prompt;
    if (imagens.length) {
        imgDir = mkdtempSync(path.join(tmpDir, 'snkia-agy-img-'));
        const caminhos = imagens.map((img, i) => {
            const ext = img.media_type === 'image/png' ? 'png' : 'jpg';
            const arq = path.join(imgDir, `imagem-${i + 1}.${ext}`);
            writeFileSync(arq, Buffer.from(img.data, 'base64'), { mode: 0o600 });
            return arq;
        });
        finalPrompt = `${prompt}\n\n[Anexo(s) de imagem: abra ${caminhos.join(', ')} com read_file para ver o conteúdo. Não mencione o caminho do arquivo na resposta.]`;
    }

    const useGeminiApiKey = env.WA_ANTIGRAVITY_PROVIDER === 'gemini'
        || (!existsSync(agyTokenPath(env)) && Boolean(env.GEMINI_API_KEY));
    const settings = agySettings({ agyDir, parentDir: cwd, imgDir, useGeminiApiKey });
    const args = agyArgs({ prompt: finalPrompt, model, settings, resumeId });

    const cleanup = () => { if (imgDir) rmSync(imgDir, { recursive: true, force: true }); };

    return new Promise((resolve, reject) => {
        const child = spawn(bin, args, { cwd: agyDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = ''; let err = '';
        const timer = setTimeout(() => {
            child.kill('SIGTERM');
            cleanup();
            reject(new Error(`antigravity tempo esgotado (${timeoutMs / 1000} s)`));
        }, timeoutMs);
        const parar = () => { child.kill('SIGTERM'); clearTimeout(timer); cleanup(); reject(new Error('interrompida')); };
        if (signal?.aborted) parar(); else signal?.addEventListener('abort', parar, { once: true });
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { err += d; });
        child.once('error', (e) => { clearTimeout(timer); cleanup(); reject(e); });
        child.once('close', (code) => {
            clearTimeout(timer); signal?.removeEventListener('abort', parar);
            cleanup();
            try { resolve(resultadoDoAntigravity(out)); }
            catch { reject(new Error(`agy saiu com ${code}: ${(err || out).slice(0, 300)}`)); }
        });
    });
}

/**
 * Estado compartilhado de pausa do Claude: quando a conta do Claude bate no limite ou falha de
 * credencial, o serviço evita desperdiçar tempo tentando o Claude em cada mensagem durante a pausa
 * e volta a testá-lo automaticamente ao fim do prazo.
 */
export function criarFallbackState({ claudeCooldownMs = DEFAULT_CLAUDE_COOLDOWN_MS, now = () => Date.now() } = {}) {
    let claudeDownUntil = 0;
    return {
        claudeEmPausa: () => claudeCooldownMs > 0 && now() < claudeDownUntil,
        marcarClaudeIndisponivel: () => { if (claudeCooldownMs > 0) claudeDownUntil = now() + claudeCooldownMs; },
        limparPausaClaude: () => { claudeDownUntil = 0; },
    };
}

/**
 * Executa a pergunta no Claude e, em caso de erro/limite/indisponibilidade (ou durante a pausa
 * do Claude), recorre automaticamente ao fallback (Antigravity) quando configurado.
 * Retorna `{ res, provider, retomou }`.
 */
export async function executarComFallback({
    runPrimary,
    runFallback,
    canRunFallback = () => Boolean(runFallback),
    primaryResumeId = null,
    fallbackResumeId = null,
    fallbackState = null,
    log = () => {},
    tag = {},
    signal = null,
}) {
    const fallbackPronto = Boolean(runFallback) && canRunFallback();
    const pularClaude = !runPrimary || (fallbackPronto && fallbackState?.claudeEmPausa());

    if (!pularClaude) {
        try {
            const res = await runPrimary(primaryResumeId);
            if (!res?.is_error) {
                fallbackState?.limparPausaClaude();
                return { res, provider: 'claude', retomou: Boolean(primaryResumeId) };
            }
            const motivo = errorKindOf(res);
            log('erro do claude', { ...tag, motivo });
            if (!fallbackPronto) return { res, provider: 'claude', retomou: Boolean(primaryResumeId), jaLogouErro: true };
            if (motivo === 'limite-do-claude' || motivo === 'credencial-do-claude') fallbackState?.marcarClaudeIndisponivel();
            log('fallback para antigravity', { ...tag, motivo });
        } catch (e) {
            if (!fallbackPronto || signal?.aborted) throw e; // interrompida pela pessoa: não tenta o reserva
            log('erro do claude', { ...tag, motivo: 'falha-execucao', erro: e.message });
            log('fallback para antigravity', { ...tag, motivo: 'falha-execucao' });
        }
    }

    const res = await runFallback(fallbackResumeId);
    if (res?.is_error) log('erro do antigravity', { ...tag, motivo: errorKindOfAntigravity(res) });
    return { res, provider: 'antigravity', retomou: Boolean(fallbackResumeId), jaLogouErro: Boolean(res?.is_error) };
}
