// Decide se um evento do Evolution é uma pergunta ao assistente.
// Regra de ouro (sempre reativo): só mensagem de texto ENVIADA PELO DONO (fromMe) no chat
// dele consigo mesmo. Qualquer outro chat, grupo, mídia ou a própria resposta é ignorado.

export const REPLY_MARK = '🤖';

/** Só os dígitos do número de um JID ("5511999990000:12@s.whatsapp.net" -> "5511999990000"). */
export const digitsOf = (jid) => String(jid ?? '').split('@')[0].split(':')[0].replace(/\D/g, '');

/** Forma canônica para comparar números do Brasil com ou sem o 9 adicional. */
export const canonNumber = (d) => String(d ?? '').replace(/^55(\d{2})9(\d{8})$/, '55$1$2');

/** Texto de uma mensagem do Baileys (conversa simples ou texto estendido). */
export function textOf(message) {
    const t = message?.conversation ?? message?.extendedTextMessage?.text ?? null;
    return typeof t === 'string' ? t.trim() : null;
}

/**
 * @param body evento do Evolution ({ event, data: { key, message } })
 * @param link { ownerNumber, ownerLid? }
 * @param sentIds ids das mensagens que o próprio assistente enviou
 * @returns null (não é mensagem) | { skip: motivo } | { text }
 */
export function classify(body, link, sentIds = new Set()) {
    if (body?.event !== 'messages.upsert') return null;
    const key = body.data?.key ?? {};
    if (key.fromMe !== true) return { skip: 'nao-e-do-dono' };
    const jids = [key.remoteJid, key.remoteJidAlt, key.senderPn].filter(Boolean);
    if (jids.some((j) => String(j).endsWith('@g.us'))) return { skip: 'grupo' };
    // o dono pode vir pelo número informado no portal, pelo JID registrado no WhatsApp (com ou
    // sem o 9) ou pelo LID
    const mine = new Set([link.ownerNumber, link.ownerJid].filter(Boolean).map((x) => canonNumber(digitsOf(x))));
    const lid = link.ownerLid ? digitsOf(link.ownerLid) : '';
    const self = mine.size > 0 && jids.some((j) => mine.has(canonNumber(digitsOf(j))) || (lid && digitsOf(j) === lid));
    if (!self) return { skip: 'outro-chat' };
    if (key.id && sentIds.has(key.id)) return { skip: 'resposta-propria' };
    const text = textOf(body.data?.message);
    if (!text) return { skip: 'sem-texto' };
    if (text.startsWith(REPLY_MARK)) return { skip: 'marca-propria' };
    return { text };
}
