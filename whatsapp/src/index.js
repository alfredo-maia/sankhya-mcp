// Assistente Sankhya no WhatsApp: liga cada vínculo ao WebSocket da sua instância no Evolution.
// Sempre reativo: não há agendamento nem envio por iniciativa própria; só responde ao dono,
// no chat dele consigo mesmo.
import { io } from 'socket.io-client';
import { loadConfig } from './config.js';
import { evolutionClient } from './evolution.js';
import { runClaude } from './claude.js';
import { createAssistant } from './assistant.js';

const log = (msg, extra) => console.log(`${new Date().toISOString()} ${msg}${extra ? ' ' + JSON.stringify(extra) : ''}`);

const cfg = loadConfig();
const evolution = evolutionClient({ baseUrl: cfg.evolutionUrl, apiKey: cfg.evolutionKey });
if (cfg.links.length === 0) log('nenhum vínculo configurado (WA_LINKS vazio); aguardando');

for (const link of cfg.links) {
    const assistant = createAssistant(link, { evolution, runClaude, log, dataDir: cfg.dataDir, mcpUrl: cfg.mcpUrl,
        model: cfg.model, maxPerDay: cfg.maxPerDay, debug: cfg.debug });
    const sock = io(`${cfg.evolutionUrl}/${link.instance}`, { transports: ['websocket'],
        extraHeaders: { apikey: cfg.evolutionKey }, reconnectionDelay: 2000 });
    let lastErr = '';
    sock.on('connect', () => { lastErr = ''; log('websocket conectado', { instance: link.instance }); });
    sock.on('disconnect', (why) => log('websocket caiu', { instance: link.instance, why }));
    // O Evolution só cria o namespace da instância no primeiro evento dela ("Invalid namespace"
    // até lá) e o socket.io não reconecta sozinho nesse caso: tentamos de novo a cada 5 s.
    sock.on('connect_error', (e) => {
        if (e.message !== lastErr) { log('websocket erro', { instance: link.instance, erro: e.message }); lastErr = e.message; }
        if (!sock.active) setTimeout(() => sock.connect(), 5000);
    });
    const wrap = (event) => (b) => assistant.onEvent(b?.event && b?.data ? b : { event, data: b });
    sock.on('messages.upsert', wrap('messages.upsert'));
    sock.on('connection.update', wrap('connection.update'));
}

setInterval(() => {}, 1 << 30); // mantém o processo vivo mesmo sem vínculos
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
