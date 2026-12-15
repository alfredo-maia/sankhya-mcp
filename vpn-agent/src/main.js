// vpn-agent: mantém no servidor a VPN FortiGate que o portal marcou como ativa
// (uma por vez). Roda com network_mode host: as rotas que o FortiGate envia
// valem para o servidor inteiro, e os containers do MCP chegam à LAN do cliente.
import { spawn, execFile } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { promisify } from 'node:util';
import { buildConfig } from './parse.js';
import { VpnAgent } from './agent.js';

const exec = promisify(execFile);
const PORTAL_URL = String(process.env.PORTAL_URL || 'http://127.0.0.1:3400').replace(/\/+$/, '');
const KEY = process.env.PORTAL_INTERNAL_KEY || '';
const TICK_MS = Number(process.env.VPN_AGENT_TICK_MS || 5000);
const CONF_DIR = process.env.VPN_AGENT_CONF_DIR || '/run/vpn-agent';

const log = (msg) => console.log(`${new Date().toISOString()} ${msg}`);

if (KEY.length < 16) {
    log('PORTAL_INTERNAL_KEY ausente: defina em deploy/vpn-agent.env');
    process.exit(1);
}

async function portal(method, path, body) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 10_000);
    try {
        const res = await fetch(`${PORTAL_URL}${path}`, {
            method,
            headers: { 'X-Internal-Key': KEY, 'Content-Type': 'application/json' },
            body: body ? JSON.stringify(body) : undefined,
            signal: ctl.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status} em ${path}`);
        return res.status === 204 ? null : res.json();
    } finally {
        clearTimeout(t);
    }
}

mkdirSync(CONF_DIR, { recursive: true, mode: 0o700 });

function startTunnel(d, onLine, onExit) {
    const conf = `${CONF_DIR}/${d.networkId}.conf`;
    writeFileSync(conf, buildConfig(d), { mode: 0o600 });
    const child = spawn('openfortivpn', ['-c', conf], { stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '';
    const feed = (chunk) => {
        buf += chunk.toString();
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i);
            buf = buf.slice(i + 1);
            if (line.trim()) log(`[openfortivpn] ${line}`);
            onLine(line);
        }
    };
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    child.on('error', (e) => { onLine(`ERROR: ${e.message}`); });
    child.on('exit', (code, sig) => {
        rmSync(conf, { force: true });
        onExit(code ?? sig);
    });
    return { kill: (s) => child.kill(s) };
}

async function listPpp() {
    const { stdout } = await exec('ip', ['-o', 'link', 'show']);
    return [...stdout.matchAll(/^\d+:\s+(ppp\d+)[:@]/gm)].map((m) => m[1]);
}

async function routesOf(iface) {
    const { stdout } = await exec('ip', ['-4', 'route', 'show', 'dev', iface]);
    return stdout.split('\n').map((l) => l.trim().split(/\s+/)[0]).filter((r) => /\//.test(r));
}

const agent = new VpnAgent({
    fetchDesired: async () => (await portal('GET', '/internal/vpn/active')).desired,
    report: (p) => portal('POST', '/internal/vpn/status', p),
    startTunnel,
    listPpp,
    routesOf,
    now: () => Date.now(),
    log,
});

let running = true;
async function loop() {
    while (running) {
        try { await agent.tick(); } catch (e) { log(`erro no ciclo: ${e.message}`); }
        await new Promise((r) => setTimeout(r, TICK_MS));
    }
}

for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, async () => {
        running = false;
        log(`${sig}: derrubando o túnel`);
        await agent.stop();
        process.exit(0);
    });
}

log(`vpn-agent iniciado (portal ${PORTAL_URL})`);
loop();
