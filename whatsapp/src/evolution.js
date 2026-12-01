// Cliente mínimo da Evolution API v2 (só o que o assistente usa).
export const INSTANCE_SETTINGS = {
    integration: 'WHATSAPP-BAILEYS', qrcode: false,
    groupsIgnore: true, rejectCall: false, alwaysOnline: false,
    readMessages: false, readStatus: false, syncFullHistory: false,
};
export const WEBSOCKET_EVENTS = ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'];

export function evolutionClient({ baseUrl, apiKey, fetchImpl = fetch }) {
    async function call(method, path, body) {
        const res = await fetchImpl(`${baseUrl}${path}`, {
            method, headers: { apikey: apiKey, 'content-type': 'application/json' },
            body: body ? JSON.stringify(body) : undefined,
        });
        const text = await res.text();
        let data; try { data = JSON.parse(text); } catch { data = text; }
        if (!res.ok) {
            const err = new Error(`Evolution ${method} ${path}: HTTP ${res.status} ${String(text).slice(0, 200)}`);
            err.status = res.status;
            throw err;
        }
        return data;
    }
    const api = {
        call,
        sendText: (instance, number, text) => call('POST', `/message/sendText/${instance}`, { number, text }),
        presence: (instance, number) => call('POST', `/chat/sendPresence/${instance}`, { number, presence: 'composing', delay: 3000 }),
        state: (instance) => call('GET', `/instance/connectionState/${instance}`),
        async exists(instance) {
            const list = await call('GET', `/instance/fetchInstances?instanceName=${encodeURIComponent(instance)}`).catch((e) => {
                if (e.status === 404) return [];
                throw e;
            });
            return Array.isArray(list) && list.some((i) => (i.name ?? i.instance?.instanceName) === instance);
        },
        /** Garante a instância com as configurações do assistente e o WebSocket só dos eventos usados. */
        async ensure(instance) {
            if (!(await api.exists(instance))) await call('POST', '/instance/create', { instanceName: instance, ...INSTANCE_SETTINGS });
            await call('POST', `/websocket/set/${instance}`, { websocket: { enabled: true, events: WEBSOCKET_EVENTS } });
        },
        /** Código de pareamento (8 letras) para o número; o Evolution também devolve o QR. */
        async pairingCode(instance, number) {
            const r = await call('GET', `/instance/connect/${instance}?number=${encodeURIComponent(number)}`);
            return { pairingCode: r?.pairingCode ?? null, qr: r?.base64 ?? null, state: r?.instance?.state ?? null };
        },
        async remove(instance) {
            await call('DELETE', `/instance/logout/${instance}`).catch(() => {});
            await call('DELETE', `/instance/delete/${instance}`).catch((e) => { if (e.status !== 404) throw e; });
        },
    };
    return api;
}
