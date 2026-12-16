import assert from 'node:assert/strict';
const { classifyLine, buildConfig, backoffMs, parseRoutes } = await import('../vpn-agent/src/parse.js');
const { VpnAgent } = await import('../vpn-agent/src/agent.js');

// ---- parser: linhas reais vistas na VPS (fortivpn-client e fortivpn-client-bmc)
assert.deepEqual(classifyLine('INFO:   Tunnel is up and running.'), { state: 'up' });
assert.deepEqual(classifyLine('Using interface ppp0'), { iface: 'ppp0' });
assert.equal(classifyLine('ERROR:  Could not authenticate to gateway. Please check the password, client certificate, etc.').state, 'auth_failed');
assert.equal(classifyLine('ERROR:  connect: Operation timed out').state, 'unreachable');
assert.equal(classifyLine('ERROR:  SSL_connect: error:14094410:SSL routines:ssl3_read_bytes:sslv3 alert handshake failure').state, 'error');
const cert = classifyLine('ERROR:      --trusted-cert FE4B7135E81B70C8FE6FF93209ABB15DB02CEC927603A7A4B0FCF0160511D5C9');
assert.equal(cert.state, 'cert_mismatch');
assert.equal(cert.certHint, 'fe4b7135e81b70c8fe6ff93209abb15db02cec927603a7a4b0fcf0160511d5c9');
assert.equal(classifyLine('INFO:   Could not log out.'), null);
assert.equal(classifyLine('INFO:   Closed connection to gateway.'), null);
assert.equal(classifyLine('WARN:   Could not load config file "/etc/openfortivpn/config"'), null);

// ---- config: sem DNS do túnel, com certificado, recusa quebra de linha
const conf = buildConfig({ host: 'vpn.x', port: 4433, username: 'u', password: 'p#1 =x', trustedCert: 'ab'.repeat(32) });
assert.match(conf, /^host = vpn\.x$/m);
assert.match(conf, /^port = 4433$/m);
assert.match(conf, /^password = p#1 =x$/m);
assert.match(conf, /^set-dns = 0$/m);
assert.match(conf, /^trusted-cert = (ab){32}$/m);
assert.throws(() => buildConfig({ host: 'h', port: 1, username: 'u', password: 'a\nhost = evil' }), /quebra de linha/);
assert.equal(backoffMs(1), 5000);
assert.equal(backoffMs(2), 10000);
assert.equal(backoffMs(30), 15 * 60 * 1000);

// ---- máquina de estados com dependências falsas
function harness() {
    const h = { desired: [], reports: [], started: [], ppp: [], t: 0, tunnels: [], routes: {} };
    h.agent = new VpnAgent({
        fetchDesired: async () => h.desired,
        report: async (p) => { h.reports.push(p); },
        startTunnel: (d, onLine, onExit) => {
            const tun = { d, onLine, onExit, killed: null, kill(sig) { this.killed = sig; setImmediate(() => onExit(0)); } };
            h.started.push(d.networkId);
            h.tunnels.push(tun);
            return tun;
        },
        listPpp: async () => h.ppp,
        routesOf: async (i) => h.routes[i] ?? ['192.168.100.0/24'],
        now: () => h.t,
        log: () => {},
    });
    h.last = () => h.reports[h.reports.length - 1];
    h.tun = () => h.tunnels[h.tunnels.length - 1];
    return h;
}
const A = { networkId: 'a', label: 'social', host: 'h', port: 1, username: 'u', password: 'p', requestedAt: 't1' };
const B = { ...A, networkId: 'b', label: 'vpn-nova', requestedAt: 't2' };
const tick = (h) => h.agent.tick();
const settle = () => new Promise((r) => setImmediate(r));

{   // conecta, relata up com rotas
    const h = harness();
    await tick(h);
    assert.equal(h.reports.length, 0, 'sem rede ativa não relata nada');
    h.desired = [A];
    await tick(h);
    assert.deepEqual(h.started, ['a']);
    assert.equal(h.last().state, 'connecting');
    h.tun().onLine('Using interface ppp0');
    h.tun().onLine('INFO:   Tunnel is up and running.');
    await settle(); await settle();
    assert.equal(h.last().state, 'up');
    assert.deepEqual(h.last().routes, ['192.168.100.0/24']);
    assert.equal(h.last().networkId, 'a');

    // Testar outra rede com rotas diferentes: as duas ficam de pé
    h.routes.ppp1 = ['192.168.254.85/32', '192.168.254.89/32'];
    h.ppp = ['ppp0'];
    h.desired = [A, B];
    await tick(h);
    assert.equal(h.tunnels[0].killed, null, 'não derruba a que já estava');
    assert.deepEqual(h.started, ['a', 'b']);
    h.ppp = ['ppp0', 'ppp1'];
    h.tun().onLine('Using interface ppp1');
    h.tun().onLine('INFO:   Tunnel is up and running.');
    await settle(); await settle();
    assert.equal(h.last().networkId, 'b');
    assert.equal(h.last().state, 'up');
    assert.deepEqual(h.last().routes, ['192.168.254.85/32', '192.168.254.89/32']);

    // Desconectar só a A
    h.desired = [B];
    await tick(h);
    assert.equal(h.tunnels[0].killed, 'SIGTERM');
    assert.equal(h.tunnels[1].killed, null);

    // Desconectar todas
    h.desired = [];
    await tick(h);
    assert.equal(h.tunnels[1].killed, 'SIGTERM');
}

{   // rotas sobrepostas: derruba a nova e não insiste; a antiga segue
    const h = harness();
    h.desired = [A];
    await tick(h);
    h.tun().onLine('Using interface ppp0');
    h.tun().onLine('INFO:   Tunnel is up and running.');
    await settle(); await settle();
    h.ppp = ['ppp0'];
    h.routes.ppp1 = ['192.168.100.92/32'];
    h.desired = [A, B];
    await tick(h);
    h.tun().onLine('Using interface ppp1');
    h.tun().onLine('INFO:   Tunnel is up and running.');
    for (let i = 0; i < 4; i++) await settle();
    assert.equal(h.tunnels[1].killed, 'SIGTERM');
    assert.equal(h.tunnels[0].killed, null);
    const rb = h.reports.filter((r) => r.networkId === 'b').pop();
    assert.equal(rb.state, 'route_conflict');
    assert.match(rb.lastError, /192\.168\.100\.92\/32 se sobrepõe a 192\.168\.100\.0\/24 da VPN "social"/);
    h.t += 60 * 60 * 1000;
    await tick(h);
    assert.equal(h.started.length, 2, 'não tenta de novo');
}

{   // FortiGate mandou rota idêntica (openfortivpn avisa e segue sem ela)
    const h = harness();
    h.desired = [B];
    await tick(h);
    h.routes.ppp0 = [];
    h.tun().onLine('Using interface ppp0');
    h.tun().onLine('WARN:   Adding route table is incomplete. Please check route table.');
    h.tun().onLine('INFO:   Tunnel is up and running.');
    for (let i = 0; i < 4; i++) await settle();
    assert.equal(h.last().state, 'route_conflict');
    assert.match(h.last().lastError, /rotas que já existem/);
}

{   // formato antigo do portal (um objeto) continua aceito
    const h = harness();
    h.desired = A;
    await tick(h);
    assert.deepEqual(h.started, ['a']);
}

{   // túnel nosso ainda sem interface conhecida: não confunde com VPN manual
    const h = harness();
    h.desired = [A];
    await tick(h);
    h.ppp = ['ppp0']; // a nossa, antes do "Using interface"
    h.desired = [A, B];
    await tick(h);
    assert.deepEqual(h.started, ['a'], 'espera');
    assert.notEqual(h.reports.filter((r) => r.networkId === 'b').pop()?.state, 'error');
    h.tunnels[0].onLine('Using interface ppp0');
    await tick(h);
    assert.deepEqual(h.started, ['a', 'b']);
}

{   // senha errada: para depois de 3 recusas; Testar de novo recomeça
    const h = harness();
    h.desired = [A];
    for (let i = 0; i < 3; i++) {
        await tick(h);
        h.tun().onLine('ERROR:  Could not authenticate to gateway.');
        h.tun().onExit(1);
        h.t += 60 * 60 * 1000;
    }
    assert.equal(h.started.length, 3);
    assert.equal(h.last().state, 'auth_failed');
    assert.match(h.last().lastError, /Parei de tentar/);
    await tick(h);
    assert.equal(h.started.length, 3, 'não tenta mais');
    h.desired = [{ ...A, requestedAt: 't9' }];
    await tick(h);
    assert.equal(h.started.length, 4, 'novo Testar recomeça');
}

{   // gateway sem resposta: reconecta com backoff
    const h = harness();
    h.desired = [A];
    await tick(h);
    h.tun().onLine('ERROR:  connect: Operation timed out');
    h.tun().onExit(1);
    assert.equal(h.last().state, 'unreachable');
    await tick(h);
    assert.equal(h.started.length, 1, 'espera o backoff');
    h.t += 5000;
    await tick(h);
    assert.equal(h.started.length, 2);
}

{   // certificado diferente: não insiste
    const h = harness();
    h.desired = [A];
    await tick(h);
    h.tun().onLine('ERROR:      --trusted-cert ' + 'cd'.repeat(32));
    h.tun().onExit(1);
    h.t += 60 * 60 * 1000;
    await tick(h);
    assert.equal(h.started.length, 1);
    assert.equal(h.last().state, 'cert_mismatch');
    assert.match(h.last().lastError, /cdcd/);
}

{   // log real do openfortivpn 1.19 (VPN NOVA, 15/12): as linhas ERROR do
    // certificado depois do digest não podem apagar o diagnóstico
    const h = harness();
    h.desired = [A];
    await tick(h);
    const d = '1f75f1d35cad5231eda5616338d8dc0dc9abed1425eca42d79e6dce46544d097';
    for (const l of [
        'ERROR:  Gateway certificate validation failed, and the certificate digest is not in the local whitelist. If you trust it, rerun with:',
        'ERROR:      --trusted-cert ' + d,
        'ERROR:  or add this line to your configuration file:',
        'ERROR:      trusted-cert = ' + d,
        'ERROR:  Gateway certificate:',
        'ERROR:          CN=FGT60FTK21063211',
        'ERROR:      sha256 digest:',
        'ERROR:          ' + d,
        'INFO:   Closed connection to gateway.',
    ]) h.tun().onLine(l);
    h.tun().onExit(1);
    h.t += 60 * 60 * 1000;
    await tick(h);
    assert.equal(h.started.length, 1);
    assert.equal(h.last().state, 'cert_mismatch');
    assert.match(h.last().lastError, /cadastre o certificado 1f75f1d3/);
}

{   // outra VPN manual já conectada: não sobe, avisa
    const h = harness();
    h.ppp = ['ppp0'];
    h.desired = [A];
    await tick(h);
    assert.equal(h.started.length, 0);
    assert.equal(h.last().state, 'error');
    assert.match(h.last().lastError, /fora do portal \(ppp0\)/);
    h.ppp = [];
    h.t += 10_000;
    await tick(h);
    assert.equal(h.started.length, 1);
}

{   // túnel cai depois de up: volta a connecting e reconecta
    const h = harness();
    h.desired = [A];
    await tick(h);
    h.tun().onLine('INFO:   Tunnel is up and running.');
    await settle();
    h.tun().onExit(0);
    assert.equal(h.last().state, 'connecting');
    assert.match(h.last().lastError, /caiu/);
    h.t += 5000;
    await tick(h);
    assert.equal(h.started.length, 2);
}

console.log('vpn-agent: OK');

// rotas reais da VPN NOVA (16/12): só rotas de host, sem máscara
assert.deepEqual(parseRoutes(
    '169.254.2.1 proto kernel scope link src 10.10.230.10 \n192.168.254.85 scope link \n192.168.254.89 scope link \n',
), ['192.168.254.85/32', '192.168.254.89/32']);
assert.deepEqual(parseRoutes('192.168.100.0/24 scope link\n'), ['192.168.100.0/24']);
console.log('vpn-agent rotas: OK');
