import assert from 'node:assert/strict';
const { assertClientVpnActive, vpnInactiveMessage, _resetVpnGuardCache } = await import('../core/vpn-guard.js');

// Uma VPN por vez (issue #117): o MCP não loga se a VPN do cliente não é a ativa.
const env = { SANKHYA_VPN_NETWORK: 'vpn-nova', SANKHYA_PROFILE: 'cli-1', PORTAL_URL: 'http://portal' };
const reply = (body, ok = true) => async () => ({ ok, status: ok ? 200 : 500, json: async () => body });

// cliente sem VPN: nem consulta o portal
let calls = 0;
await assertClientVpnActive({ env: { SANKHYA_PROFILE: 'x', PORTAL_URL: 'http://p' }, call: async () => { calls++; } });
assert.equal(calls, 0, 'sem VPN não consulta');

// VPN ativa: segue
_resetVpnGuardCache();
await assertClientVpnActive({ env, call: reply({ vpnNetwork: 'vpn-nova', status: 'up' }) });

// VPN inativa: recusa com a mensagem clara
_resetVpnGuardCache();
await assert.rejects(
    assertClientVpnActive({ env, call: reply({ vpnNetwork: 'vpn-nova', status: 'inactive' }) }),
    (e) => e.message === vpnInactiveMessage('vpn-nova'),
);

// envia o clientId certo
_resetVpnGuardCache();
let sent;
await assertClientVpnActive({ env, call: async (p, b) => { sent = { p, b }; return { ok: true, json: async () => ({ status: 'up' }) }; } });
assert.deepEqual(sent, { p: '/internal/vpn/client-status', b: { clientId: 'cli-1' } });

// portal fora: falha fechado (não loga)
_resetVpnGuardCache();
await assert.rejects(assertClientVpnActive({ env, call: async () => { throw new Error('ECONNREFUSED'); } }), /não foi possível confirmar/i);
_resetVpnGuardCache();
await assert.rejects(assertClientVpnActive({ env, call: reply({}, false) }), /HTTP 500/);

// cache de 5 s: a segunda chamada dentro da janela não consulta de novo
_resetVpnGuardCache();
calls = 0;
let t = 1000;
const counting = async () => { calls++; return { ok: true, json: async () => ({ status: 'up' }) }; };
await assertClientVpnActive({ env, call: counting, now: () => t });
t += 4000;
await assertClientVpnActive({ env, call: counting, now: () => t });
assert.equal(calls, 1, 'dentro de 5 s usa o cache');
t += 2000;
await assertClientVpnActive({ env, call: counting, now: () => t });
assert.equal(calls, 2, 'depois de 5 s consulta de novo');

console.log('vpn-guard: OK');
