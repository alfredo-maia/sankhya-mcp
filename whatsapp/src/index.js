// Assistente Sankhya no WhatsApp. Só escreve primeiro no que a própria pessoa
// agendou e confirmou (agenda.js). Dois modos:
//  - número pessoal: só responde ao dono, no chat dele consigo mesmo (vínculo da aba Conectar);
//  - número da empresa: responde a quem o portal liberar (telefone cadastrado + "Permite WhatsApp");
//    quem ainda não entrou com o usuário do Sankhya recebe o link de login.
//  - vínculos e números: vêm do portal, sincronizados a cada WA_SYNC_MS e sob demanda;
//  - eventos: WebSocket da instância no Evolution (sem porta publicada);
//  - API interna (rede do compose, X-Internal-Key): o portal pede código de pareamento e desvinculação.
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { io } from 'socket.io-client';
import { loadConfig } from './config.js';
import { evolutionClient } from './evolution.js';
import { criarAnexos, origemDoGateway } from './anexos.js';
import { runClaude } from './claude.js';
import { antigravityAvailable, criarFallbackState, runAntigravity } from './antigravity.js';
import { createAssistant } from './assistant.js';
import { createLinkManager } from './links.js';
import { createCompanyAssistant } from './company.js';
import { criarMemoria } from './memoria.js';
import { criarCaderno } from './caderno.js';
import { existsSync } from 'node:fs';
import { criarProcessadorDeMidia } from './midia.js';
import { criarVoz } from './voz.js';
import { criarLog, configDoLog } from './logarquivo.js';

// log: stdout + arquivo JSONL diário em volume (sobrevive ao deploy); nunca texto de mensagem
const log = criarLog(configDoLog());
const cfg = loadConfig();
const evolution = evolutionClient({ baseUrl: cfg.evolutionUrl, apiKey: cfg.evolutionKey });
// arquivos das respostas (DANFE, boleto): baixados do gateway interno e enviados como documento
const anexos = criarAnexos({ gatewayBase: origemDoGateway(cfg.mcpUrl), evolution, log });
// áudio, vídeo e imagem recebidos (número da empresa): transcrição e imagem preparadas no servidor
const midia = cfg.whisperBin && cfg.whisperModel && existsSync(cfg.whisperBin) && existsSync(cfg.whisperModel)
    ? criarProcessadorDeMidia({ evolution, whisperBin: cfg.whisperBin, whisperModel: cfg.whisperModel, threads: cfg.midiaThreads })
    : null;
log(midia ? 'midia: audio, video e imagem ligados' : 'midia: desligada (sem whisper); responde que só lê texto');
const voz = cfg.vozModelo && existsSync(cfg.vozModelo) ? criarVoz({ evolution, python: cfg.vozPython, modelo: cfg.vozModelo, log }) : null;
log(voz ? 'voz: resposta em audio disponivel' : 'voz: indisponivel (sem modelo)');
const fallbackState = criarFallbackState({ claudeCooldownMs: cfg.claudeCooldownMs });
const runFallback = cfg.antigravityFallback ? runAntigravity : null;
const canRunFallback = () => cfg.antigravityFallback && (process.env.WA_ANTIGRAVITY_FALLBACK === 'true' || antigravityAvailable());
log('provedores', {
    claude: cfg.hasClaude ? cfg.model : false,
    antigravity: !cfg.antigravityFallback ? false : canRunFallback() ? cfg.antigravityModel : 'aguardando-login',
    pausaClaudeMs: cfg.claudeCooldownMs,
});

async function portal(path, body) {
    const r = await fetch(`${cfg.portalUrl}${path}`, { method: 'POST', signal: AbortSignal.timeout(15000),
        headers: { 'content-type': 'application/json', 'x-internal-key': cfg.internalKey }, body: JSON.stringify(body ?? {}) });
    if (!r.ok) throw new Error(`portal ${path}: HTTP ${r.status}`);
    return r.json();
}
const reportStatus = (instance, patch) => portal('/internal/whatsapp/status', { instance, ...patch })
    .catch((e) => log('status nao enviado', { instance, erro: e.message }));

function connect(instance, onEvent) {
    const sock = io(`${cfg.evolutionUrl}/${instance}`, { transports: ['websocket'], extraHeaders: { apikey: cfg.evolutionKey }, reconnectionDelay: 2000 });
    let lastErr = ''; let closed = false;
    sock.on('connect', () => { lastErr = ''; log('websocket conectado', { instance }); });
    sock.on('disconnect', (why) => { if (!closed) log('websocket caiu', { instance, why }); });
    // O Evolution só cria o namespace da instância no primeiro evento dela ("Invalid namespace"
    // até lá) e o socket.io não reconecta sozinho nesse caso: tentamos de novo a cada 5 s.
    sock.on('connect_error', (e) => {
        if (e.message !== lastErr) { log('websocket erro', { instance, erro: e.message }); lastErr = e.message; }
        if (!closed && !sock.active) setTimeout(() => { if (!closed) sock.connect(); }, 5000);
    });
    sock.on('messages.upsert', (b) => onEvent('messages.upsert', b));
    sock.on('connection.update', (b) => {
        const state = (b?.data ?? b)?.state;
        if (state === 'open') reportStatus(instance, { status: 'connected' });
        else if (state === 'close') reportStatus(instance, { status: 'disconnected' });
        onEvent('connection.update', b);
    });
    return { close: () => { closed = true; sock.close(); } };
}

// o portal decide, a cada mensagem, se a pessoa é atendida (e com qual token) ou recebe o link de login
const sender = (q) => portal('/internal/whatsapp/sender', q);
// memória de longo prazo (opt-in por empresa): o portal monta o escopo pela sessão da pessoa
const memoria = criarMemoria(portal);
const caderno = criarCaderno(portal);
const manager = createLinkManager({
    fetchLinks: () => portal('/internal/whatsapp/links'),
    fetchNumbers: () => portal('/internal/whatsapp/numbers'),
    connect,
    makeAssistant: (link) => createAssistant(link, { evolution, runClaude: cfg.hasClaude ? runClaude : null, runFallback, canRunFallback,
        antigravityModel: cfg.antigravityModel, fallbackState, log, dataDir: cfg.dataDir, mcpUrl: cfg.mcpUrl,
        model: cfg.model, maxPerDay: cfg.maxPerDay, debug: cfg.debug, tz: cfg.tz, ownerJid: (i) => evolution.ownerJid(i), sender, anexos, memoria, opcoes: cfg.opcoes,
        onAnswered: (l) => reportStatus(l.instance, { messageAt: true }) }),
    makeCompany: (n) => createCompanyAssistant(n, { evolution, runClaude: cfg.hasClaude ? runClaude : null, runFallback, canRunFallback,
        antigravityModel: cfg.antigravityModel, fallbackState, log, dataDir: cfg.dataDir, mcpUrl: cfg.mcpUrl,
        model: cfg.model, maxPerDay: cfg.maxPerDay, debug: cfg.debug, tz: cfg.tz, sender, anexos, memoria, caderno, opcoes: cfg.opcoes, midia,
        agruparMs: cfg.agruparMs, avisoMs: cfg.avisoMs, revisarMs: cfg.revisarMs, agendaMs: cfg.agendaMs, voz,
        onAnswered: (x) => reportStatus(x.instance, { messageAt: true }) }),
    log,
});

// ─── API interna ───
function authorized(req) {
    const got = Buffer.from(String(req.headers['x-internal-key'] ?? ''));
    const exp = Buffer.from(cfg.internalKey);
    return got.length === exp.length && timingSafeEqual(got, exp);
}
const send = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body)); };
const routes = {
    async '/internal/pair'({ instance, phone }) {
        if (!/^snkia-[a-z0-9-]+$/.test(instance ?? '') || !/^\d{10,15}$/.test(phone ?? '')) return [400, { message: 'instância ou número inválido' }];
        await evolution.ensure(instance);
        await manager.sync(); // o vínculo já foi gravado no portal: começa a ouvir antes do pareamento
        const r = await evolution.pairingCode(instance, phone);
        log('codigo de pareamento gerado', { instance, comCodigo: !!r.pairingCode });
        return [200, { pairingCode: r.pairingCode, qr: r.qr }];
    },
    async '/internal/qr'({ instance }) {
        if (!/^snkia-[a-z0-9-]+$/.test(instance ?? '')) return [400, { message: 'instância inválida' }];
        return [200, await evolution.qr(instance)];
    },
    async '/internal/unpair'({ instance }) {
        if (!/^snkia-[a-z0-9-]+$/.test(instance ?? '')) return [400, { message: 'instância inválida' }];
        manager.stop(instance);
        await evolution.remove(instance);
        log('instancia removida', { instance });
        return [200, { ok: true }];
    },
    async '/internal/reload'() { return [200, { ok: await manager.sync() }]; },
};
http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') return send(res, 200, { ok: true, vinculos: manager.size });
    const route = req.method === 'POST' ? routes[req.url] : null;
    if (!route) return send(res, 404, { message: 'não encontrado' });
    if (!authorized(req)) return send(res, 401, { message: 'X-Internal-Key inválida' });
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 1e5) req.destroy(); });
    req.on('end', async () => {
        try { const [code, body] = await route(raw ? JSON.parse(raw) : {}); send(res, code, body); }
        catch (e) { log('api interna falhou', { rota: req.url, erro: e.message }); send(res, 502, { message: 'Falha ao falar com o WhatsApp. Tente de novo.' }); }
    });
}).listen(cfg.port, '0.0.0.0', () => log(`api interna em :${cfg.port}`));

await manager.sync();
setInterval(() => manager.sync(), cfg.syncMs);
// grava o que ainda está na fila do log antes de sair (até 2 s; log nunca segura o desligamento)
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => {
    Promise.race([log.drain(), new Promise((r) => setTimeout(r, 2000))]).finally(() => process.exit(0));
});
