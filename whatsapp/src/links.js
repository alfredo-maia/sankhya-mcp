// Mantém um assistente + WebSocket por vínculo, sincronizado com o portal.
import { createAssistant } from './assistant.js';
import { validLinks } from './config.js';

const fingerprint = (l) => JSON.stringify([l.ownerNumber, l.token, l.clientId, l.empresa, l.ownerName, l.maxPerDay]);

/**
 * deps: { fetchLinks, connect(instance, handlers) -> { close() }, makeAssistant(link), log }
 */
export function createLinkManager({ fetchLinks, connect, makeAssistant, log }) {
    const active = new Map(); // instance -> { fp, assistant, conn }

    function stop(instance) {
        const cur = active.get(instance);
        if (!cur) return;
        try { cur.conn.close(); } catch { /* já fechado */ }
        active.delete(instance);
        log('vinculo parado', { instance });
    }

    function start(link) {
        const assistant = makeAssistant(link);
        const conn = connect(link.instance, (event, body) => assistant.onEvent(body?.event && body?.data ? body : { event, data: body }));
        active.set(link.instance, { fp: fingerprint(link), assistant, conn });
        log('vinculo ativo', { instance: link.instance });
    }

    async function sync() {
        let links;
        try { links = validLinks(await fetchLinks(), log); } catch (e) { log('sync falhou', { erro: e.message }); return false; }
        const wanted = new Map(links.map((l) => [l.instance, l]));
        for (const instance of [...active.keys()]) if (!wanted.has(instance)) stop(instance);
        for (const [instance, link] of wanted) {
            const cur = active.get(instance);
            if (cur && cur.fp === fingerprint(link)) continue;
            if (cur) stop(instance);
            start(link);
        }
        return true;
    }

    return { sync, stop, get size() { return active.size; }, has: (i) => active.has(i) };
}

export { createAssistant };
