// Mantém um assistente + WebSocket por vínculo pessoal e por número de empresa, sincronizado com o portal.
import { createAssistant } from './assistant.js';
import { validLinks, validNumbers } from './config.js';

const fingerprint = (l) => l.kind === 'company'
    ? JSON.stringify(['company', l.phone, l.empresas])
    : JSON.stringify([l.ownerNumber, l.token, l.clientId, l.empresa, l.ownerName, l.maxPerDay]);

/**
 * deps: { fetchLinks, fetchNumbers?, connect(instance, handlers) -> { close() }, makeAssistant(link),
 *         makeCompany?(number), log }
 */
export function createLinkManager({ fetchLinks, fetchNumbers, connect, makeAssistant, makeCompany, log }) {
    const active = new Map(); // instance -> { fp, assistant, conn }

    function stop(instance) {
        const cur = active.get(instance);
        if (!cur) return;
        try { cur.conn.close(); } catch { /* já fechado */ }
        cur.assistant.close?.();
        active.delete(instance);
        log('vinculo parado', { instance });
    }

    function start(link) {
        const assistant = link.kind === 'company' ? makeCompany(link) : makeAssistant(link);
        const conn = connect(link.instance, (event, body) => assistant.onEvent(body?.event && body?.data ? body : { event, data: body }));
        active.set(link.instance, { fp: fingerprint(link), assistant, conn });
        log('vinculo ativo', { instance: link.instance });
    }

    async function sync() {
        let links;
        try {
            links = validLinks(await fetchLinks(), log);
            if (fetchNumbers && makeCompany) {
                const mine = new Set(links.map((l) => l.instance));
                links = links.concat(validNumbers(await fetchNumbers(), log).filter((n) => !mine.has(n.instance)));
            }
        } catch (e) { log('sync falhou', { erro: e.message }); return false; }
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
