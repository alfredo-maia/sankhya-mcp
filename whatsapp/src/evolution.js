// Cliente mínimo da Evolution API v2 (só o que o assistente usa).
export function evolutionClient({ baseUrl, apiKey, fetchImpl = fetch }) {
    async function call(method, path, body) {
        const res = await fetchImpl(`${baseUrl}${path}`, {
            method, headers: { apikey: apiKey, 'content-type': 'application/json' },
            body: body ? JSON.stringify(body) : undefined,
        });
        const text = await res.text();
        let data; try { data = JSON.parse(text); } catch { data = text; }
        if (!res.ok) throw new Error(`Evolution ${method} ${path}: HTTP ${res.status} ${String(text).slice(0, 200)}`);
        return data;
    }
    return {
        call,
        sendText: (instance, number, text) => call('POST', `/message/sendText/${instance}`, { number, text }),
        presence: (instance, number) => call('POST', `/chat/sendPresence/${instance}`, { number, presence: 'composing', delay: 3000 }),
        state: (instance) => call('GET', `/instance/connectionState/${instance}`),
    };
}
