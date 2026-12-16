// Máquina de estados do vpn-agent: mantém um túnel por VPN que o portal marcou
// como ativa (issue #121). Cada túnel tem reconexão própria; um túnel cujas
// rotas se sobrepõem às de outro já conectado é derrubado (route_conflict).
// Dependências de I/O são injetadas (testes usam falsos; main.js usa as reais).
import { classifyLine, backoffMs, MAX_AUTH_FAILS, findRouteConflict } from './parse.js';

const HEARTBEAT_MS = 10_000;
const FOREIGN_RETRY_MS = 10_000;

/** Um túnel (uma rede). O VpnAgent cria, alimenta e encerra. */
class Tunnel {
    constructor(agent, desired) {
        this.agent = agent;
        this.d = agent.d;
        this.desired = desired;
        this.key = `${desired.networkId}@${desired.requestedAt}`;
        this.proc = null; // { handle, iface, exited, verdict, routeWarning }
        this.state = 'connecting';
        this.lastError = null;
        this.connectedAt = null;
        this.routes = [];
        this.attempts = 0;
        this.authFails = 0;
        this.halted = false;
        this.nextStartAt = 0;
        this.lastReportAt = 0;
        this.lastReported = '';
        this.routesCheckedAt = 0;
    }

    get networkId() { return this.desired.networkId; }
    get label() { return this.desired.label; }

    /** Pode subir agora? (não está rodando, não parou de vez, passou o backoff) */
    wantsStart() {
        return !this.proc && !this.halted && this.d.now() >= this.nextStartAt;
    }

    start() {
        this.set('connecting', this.lastError);
        let resolveExit;
        const exited = new Promise((r) => { resolveExit = r; });
        const proc = { handle: null, iface: null, exited };
        this.proc = proc;
        proc.handle = this.d.startTunnel(
            this.desired,
            (line) => this.onLine(proc, line),
            (code) => { this.onExit(proc, code); resolveExit(); },
        );
    }

    onLine(proc, line) {
        if (proc !== this.proc) return;
        const c = classifyLine(line);
        if (!c) return;
        if (c.iface) { proc.iface = c.iface; return; }
        if (c.routeWarning) { proc.routeWarning = c.routeWarning; return; }
        if (c.state === 'up') {
            this.onUp(proc);
            return;
        }
        // Senha recusada e certificado são o diagnóstico: as linhas ERROR que
        // vêm depois (detalhes do certificado, digest) não podem sobrescrevê-lo.
        if (proc.verdict && c.state === 'error') return;
        if (c.state === 'auth_failed' || c.state === 'cert_mismatch') proc.verdict = c.state;
        this.set(c.state, c.error);
    }

    async onUp(proc) {
        this.attempts = 0;
        this.authFails = 0;
        let routes = [];
        try { routes = await this.d.routesOf(proc.iface || 'ppp0'); } catch { /* sem rotas */ }
        if (proc !== this.proc) return;
        const conflict = findRouteConflict(routes, this.agent.upTunnels(this));
        if (conflict || proc.routeWarning) {
            const why = conflict
                ? `a rota ${conflict.route} se sobrepõe a ${conflict.otherRoute} da VPN "${conflict.other}"`
                : `o FortiGate mandou rotas que já existem no servidor (${proc.routeWarning})`;
            this.halted = true;
            proc.verdict = 'route_conflict';
            this.set('route_conflict', `Não dá para manter esta VPN junto com as outras: ${why}. ` +
                'Desconecte a outra VPN e clique em Testar de novo.');
            this.d.log(`"${this.label}": conflito de rotas, derrubando (${why})`);
            await this.stop();
            await this.flush(true);
            return;
        }
        this.routes = routes;
        this.routesCheckedAt = this.d.now();
        this.connectedAt = new Date(this.d.now()).toISOString();
        this.set('up', null);
        await this.flush(true);
    }

    onExit(proc, code) {
        if (proc !== this.proc) return;
        this.proc = null;
        this.routes = [];
        this.connectedAt = null;
        if (proc.stopping) return;
        if (this.state === 'auth_failed') {
            this.authFails++;
            if (this.authFails >= MAX_AUTH_FAILS) {
                this.halted = true;
                this.set('auth_failed', `${this.lastError || 'Senha recusada.'} Parei de tentar depois de ${MAX_AUTH_FAILS} recusas (para não bloquear o usuário no FortiGate): corrija a senha e clique em Testar de novo.`);
            } else {
                this.nextStartAt = this.d.now() + backoffMs(this.authFails);
            }
        } else if (this.state === 'cert_mismatch') {
            this.halted = true; // não se resolve sozinho
        } else {
            this.attempts++;
            this.nextStartAt = this.d.now() + backoffMs(this.attempts);
            if (this.state === 'up' || this.state === 'connecting') {
                this.set('connecting', `O túnel caiu (código ${code}); reconectando.`);
            }
        }
        this.flush(true);
    }

    async stop() {
        const proc = this.proc;
        if (!proc) return;
        proc.stopping = true;
        try { proc.handle?.kill('SIGTERM'); } catch { /* já saiu */ }
        const killed = await Promise.race([
            proc.exited.then(() => true),
            new Promise((r) => setTimeout(() => r(false), 10_000)),
        ]);
        if (!killed) { try { proc.handle?.kill('SIGKILL'); } catch { /* noop */ } await proc.exited; }
        if (this.proc === proc) this.proc = null;
        this.routes = [];
        this.connectedAt = null;
    }

    /** Relê as rotas de tempos em tempos (a tela mostra o que vale agora). */
    async refreshRoutes() {
        const proc = this.proc;
        if (this.state !== 'up' || !proc || this.d.now() - this.routesCheckedAt < HEARTBEAT_MS) return;
        this.routesCheckedAt = this.d.now();
        try {
            const r = await this.d.routesOf(proc.iface || 'ppp0');
            if (proc === this.proc) this.routes = r;
        } catch { /* mantém as últimas */ }
    }

    set(state, error) {
        this.state = state;
        this.lastError = error ?? null;
    }

    payload() {
        return {
            networkId: this.networkId,
            state: this.state,
            lastError: this.lastError,
            routes: this.routes,
            connectedAt: this.connectedAt,
        };
    }

    /** Relata ao portal quando muda, ou a cada 10 s (o portal descarta relato velho). */
    async flush(force = false) {
        const p = this.payload();
        const sig = JSON.stringify(p);
        if (!force && sig === this.lastReported && this.d.now() - this.lastReportAt < HEARTBEAT_MS) return;
        try {
            await this.d.report(p);
            this.lastReported = sig;
            this.lastReportAt = this.d.now();
        } catch (e) {
            this.d.log(`falha ao relatar estado de "${this.label}": ${e.message}`);
        }
    }
}

export class VpnAgent {
    /**
     * deps: {
     *   fetchDesired(): Promise<desired[]>,      // GET /internal/vpn/active
     *   report(payload): Promise<void>,          // POST /internal/vpn/status (por rede)
     *   startTunnel(desired, onLine, onExit): { kill(signal) },
     *   listPpp(): Promise<string[]>,            // interfaces ppp existentes
     *   routesOf(iface): Promise<string[]>,
     *   now(): number, log(msg)
     * }
     */
    constructor(deps) {
        this.d = deps;
        this.tunnels = new Map(); // networkId -> Tunnel
    }

    /** Túneis de pé (com rotas conhecidas), menos `except`. */
    upTunnels(except) {
        return [...this.tunnels.values()]
            .filter((t) => t !== except && t.state === 'up' && t.proc)
            .map((t) => ({ label: t.label, routes: t.routes }));
    }

    async tick() {
        let list;
        try {
            const raw = await this.d.fetchDesired();
            // aceita o formato antigo (um objeto ou null) por compatibilidade
            list = Array.isArray(raw) ? raw : raw ? [raw] : [];
        } catch (e) {
            this.d.log(`portal indisponível: ${e.message}`);
            return;
        }
        const wanted = new Map(list.map((d) => [d.networkId, d]));

        // Redes que saíram, ou que receberam novo Testar (requestedAt novo).
        for (const [id, t] of [...this.tunnels]) {
            const d = wanted.get(id);
            if (d && `${d.networkId}@${d.requestedAt}` === t.key) continue;
            this.tunnels.delete(id);
            this.d.log(d ? `reiniciar "${t.label}"` : `desconectar "${t.label}"`);
            await t.stop();
        }
        for (const [id, d] of wanted) {
            if (this.tunnels.has(id)) continue;
            this.tunnels.set(id, new Tunnel(this, d));
            this.d.log(`conectar "${d.label}" (${d.host}:${d.port})`);
        }

        const pending = [...this.tunnels.values()].filter((t) => t.wantsStart());
        if (pending.length) {
            const foreign = await this.foreignPpp();
            // null: um túnel nosso ainda não disse a interface; espera o próximo ciclo
            if (foreign !== null) {
                for (const t of pending) {
                    if (foreign.length) {
                        t.set('error', `Já existe outra VPN conectada fora do portal (${foreign.join(', ')}). ` +
                            'Pare a conexão manual (ex.: container fortivpn-client) e clique em Testar de novo.');
                        t.nextStartAt = this.d.now() + FOREIGN_RETRY_MS;
                    } else {
                        t.start();
                    }
                }
            }
        }

        for (const t of this.tunnels.values()) {
            await t.refreshRoutes();
            await t.flush();
        }
    }

    /**
     * Interfaces ppp que não são de nenhum túnel nosso, ou null quando um
     * túnel nosso rodando ainda não disse qual interface usa.
     */
    async foreignPpp() {
        const ours = [...this.tunnels.values()].filter((t) => t.proc);
        const known = new Set(ours.map((t) => t.proc.iface).filter(Boolean));
        const foreign = (await this.d.listPpp()).filter((i) => !known.has(i));
        if (foreign.length && ours.some((t) => !t.proc.iface)) return null;
        return foreign;
    }

    async stopAll() {
        await Promise.all([...this.tunnels.values()].map((t) => t.stop()));
    }
}
