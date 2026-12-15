// Máquina de estados do vpn-agent: uma VPN por vez, comandada pelo portal.
// Dependências de I/O são injetadas (testes usam falsos; main.js usa as reais).
import { classifyLine, backoffMs, MAX_AUTH_FAILS } from './parse.js';

const HEARTBEAT_MS = 10_000;
const FOREIGN_RETRY_MS = 10_000;

export class VpnAgent {
    /**
     * deps: {
     *   fetchDesired(): Promise<desired|null>,   // GET /internal/vpn/active
     *   report(payload): Promise<void>,          // POST /internal/vpn/status
     *   startTunnel(desired, onLine, onExit): { kill(signal) },
     *   listPpp(): Promise<string[]>,            // interfaces ppp existentes
     *   routesOf(iface): Promise<string[]>,
     *   now(): number, log(msg)
     * }
     */
    constructor(deps) {
        this.d = deps;
        this.key = undefined; // `${networkId}@${requestedAt}` do pedido atual
        this.desired = null;
        this.proc = null; // { handle, iface, exited: Promise }
        this.state = 'idle';
        this.lastError = null;
        this.connectedAt = null;
        this.routes = [];
        this.attempts = 0;
        this.authFails = 0;
        this.halted = false;
        this.nextStartAt = 0;
        this.lastReportAt = 0;
        this.lastReported = '';
    }

    async tick() {
        let desired;
        try {
            desired = await this.d.fetchDesired();
        } catch (e) {
            this.d.log(`portal indisponível: ${e.message}`);
            return;
        }
        const key = desired ? `${desired.networkId}@${desired.requestedAt}` : null;
        if (key !== this.key) await this.switchTo(desired, key);
        if (desired && !this.proc && !this.halted && this.d.now() >= this.nextStartAt) {
            const foreign = await this.d.listPpp();
            if (foreign.length) {
                this.set('error', `Já existe outra VPN conectada fora do portal (${foreign.join(', ')}). ` +
                    'Pare a conexão manual (ex.: container fortivpn-client) e clique em Testar de novo.');
                this.nextStartAt = this.d.now() + FOREIGN_RETRY_MS;
            } else {
                this.start(desired);
            }
        }
        await this.flush();
    }

    /** Novo pedido (Testar outra rede, Testar de novo ou Desconectar). */
    async switchTo(desired, key) {
        await this.stop();
        this.key = key;
        this.desired = desired;
        this.attempts = 0;
        this.authFails = 0;
        this.halted = false;
        this.nextStartAt = 0;
        this.connectedAt = null;
        this.routes = [];
        this.set(desired ? 'connecting' : 'idle', null);
        this.d.log(desired ? `conectar "${desired.label}" (${desired.host}:${desired.port})` : 'desconectar');
    }

    start(desired) {
        this.set('connecting', this.lastError);
        let resolveExit;
        const exited = new Promise((r) => { resolveExit = r; });
        const proc = { handle: null, iface: null, exited, key: this.key };
        this.proc = proc;
        proc.handle = this.d.startTunnel(
            desired,
            (line) => this.onLine(proc, line),
            (code) => { this.onExit(proc, code); resolveExit(); },
        );
    }

    onLine(proc, line) {
        if (proc !== this.proc) return;
        const c = classifyLine(line);
        if (!c) return;
        if (c.iface) { proc.iface = c.iface; return; }
        if (c.state === 'up') {
            this.attempts = 0;
            this.authFails = 0;
            this.connectedAt = new Date(this.d.now()).toISOString();
            this.set('up', null);
            this.d.routesOf(proc.iface || 'ppp0').then((r) => {
                if (proc === this.proc) { this.routes = r; this.flush(true); }
            }, () => {});
            return;
        }
        // Senha recusada e certificado são o diagnóstico: as linhas ERROR que
        // vêm depois (detalhes do certificado, digest) não podem sobrescrevê-lo.
        if (proc.verdict && c.state === 'error') return;
        if (c.state === 'auth_failed' || c.state === 'cert_mismatch') proc.verdict = c.state;
        this.set(c.state, c.error);
    }

    onExit(proc, code) {
        if (proc !== this.proc) return;
        this.proc = null;
        this.routes = [];
        this.connectedAt = null;
        if (proc.key !== this.key || proc.stopping) return;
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
    }

    set(state, error) {
        this.state = state;
        this.lastError = error ?? null;
    }

    payload() {
        return {
            networkId: this.desired?.networkId ?? null,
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
            this.d.log(`falha ao relatar estado: ${e.message}`);
        }
    }
}
