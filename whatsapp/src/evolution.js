// Cliente mínimo da Evolution API v2 (só o que o assistente usa).
export const INSTANCE_SETTINGS = {
    integration: 'WHATSAPP-BAILEYS', qrcode: false,
    groupsIgnore: true, rejectCall: false, alwaysOnline: false,
    readMessages: false, readStatus: false, syncFullHistory: false,
};
export const WEBSOCKET_EVENTS = ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'];

/**
 * Número como a conta do WhatsApp costuma estar registrada. No Brasil, fora dos DDDs 11 a 28,
 * a conta em geral NÃO tem o 9 adicional (55 62 9XXXX-XXXX vira 55 62 XXXX-XXXX). Pedir o código
 * de pareamento no formato errado faz o celular rejeitar (no Baileys: "Invalid buffer").
 */
export function waPairNumber(number) {
    const m = /^55(\d{2})9(\d{8})$/.exec(String(number));
    return m && Number(m[1]) >= 31 ? `55${m[1]}${m[2]}` : String(number);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Campos binários da mensagem (mediaKey, fileSha256...) chegam pelo WebSocket como Buffer. Em JSON o
 * Buffer vira {"type":"Buffer","data":[...]}, que a Evolution não entende (monta a chave errada e a
 * decifragem falha com "bad decrypt"). Ela espera o formato do Uint8Array: {"0":b0,"1":b1,...}.
 */
export function bytesComoObjeto(v) {
    if (Buffer.isBuffer(v) || v instanceof Uint8Array) return Object.fromEntries(Array.from(v, (b, i) => [i, b]));
    if (v && typeof v === 'object' && v.type === 'Buffer' && Array.isArray(v.data)) return Object.fromEntries(v.data.map((b, i) => [i, b]));
    if (Array.isArray(v)) return v.map(bytesComoObjeto);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, bytesComoObjeto(x)]));
    return v;
}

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
        /** Mídia de uma mensagem recebida (áudio, vídeo, imagem) em base64, a partir da própria mensagem. */
        mediaBase64: (instance, message) => call('POST', `/chat/getBase64FromMediaMessage/${instance}`, { message: bytesComoObjeto(message), convertToMp4: false }),
        /** Documento (PDF, XML) em base64, com o nome do arquivo. */
        sendDocument: (instance, number, { fileName, mimetype, base64, caption }) =>
            call('POST', `/message/sendMedia/${instance}`, { number, mediatype: 'document', mimetype, media: base64, fileName, ...(caption ? { caption } : {}) }),
        /** Imagem (gráfico) em base64: aparece na conversa, sem precisar abrir. */
        sendImage: (instance, number, { fileName, mimetype, base64, caption }) =>
            call('POST', `/message/sendMedia/${instance}`, { number, mediatype: 'image', mimetype, media: base64, fileName, ...(caption ? { caption } : {}) }),
        /** Enquete ({ name, selectableCount, values }). A resposta traz a chave para abrir o voto. */
        sendPoll: (instance, number, enquete) => call('POST', `/message/sendPoll/${instance}`, { number, ...enquete }),
        /** Mensagem de voz: ogg/opus já pronto, em base64 (encoding false: a Evolution não converte de novo). */
        sendAudio: (instance, number, base64) => call('POST', `/message/sendWhatsAppAudio/${instance}`, { number, audio: base64, encoding: false }),
        presence: (instance, number, delay = 3000) => call('POST', `/chat/sendPresence/${instance}`, { number, presence: 'composing', delay }),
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
        /**
         * Código de pareamento (8 letras) NOVO para o número, mais o QR. Enquanto a instância está
         * "conectando", o Evolution devolve sempre o mesmo código; por isso desconecta antes.
         */
        async pairingCode(instance, number) {
            await call('DELETE', `/instance/logout/${instance}`).catch(() => {});
            await sleep(1000);
            const r = await call('GET', `/instance/connect/${instance}?number=${encodeURIComponent(waPairNumber(number))}`);
            return { pairingCode: r?.pairingCode ?? null, qr: r?.base64 ?? null };
        },
        /** QR atual (renova sozinho a cada ~20 s no Evolution), sem reiniciar a conexão. */
        async qr(instance) {
            const r = await call('GET', `/instance/connect/${instance}`);
            const open = r?.instance?.state === 'open';
            return { qr: open ? null : r?.base64 ?? null, connected: open };
        },
        /** JID com que o WhatsApp registrou o dono (disponível depois de conectar). */
        async ownerJid(instance) {
            const list = await call('GET', `/instance/fetchInstances?instanceName=${encodeURIComponent(instance)}`);
            const it = Array.isArray(list) ? list.find((i) => i.name === instance) : null;
            return it?.ownerJid ?? null;
        },
        async remove(instance) {
            await call('DELETE', `/instance/logout/${instance}`).catch(() => {});
            await call('DELETE', `/instance/delete/${instance}`).catch((e) => { if (e.status !== 404) throw e; });
        },
    };
    return api;
}
