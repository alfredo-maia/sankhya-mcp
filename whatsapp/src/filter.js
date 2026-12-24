// Decide se um evento do Evolution é uma pergunta ao assistente. Sempre reativo.
// - Número pessoal (classify): só mensagem de texto ENVIADA PELO DONO (fromMe) no chat dele
//   consigo mesmo. Qualquer outro chat, grupo, mídia ou a própria resposta é ignorado.
// - Número da empresa (classifyIncoming): só mensagem de texto RECEBIDA (de outra pessoa), fora
//   de grupo; quem é a pessoa e se pode usar é o portal que decide (/internal/whatsapp/sender).

import { desembrulhar, midiaDe } from './midia.js';
import { citacaoDe } from './ritmo.js';

export const REPLY_MARK = '🤖';

/** Só os dígitos do número de um JID ("5511999990000:12@s.whatsapp.net" -> "5511999990000"). */
export const digitsOf = (jid) => String(jid ?? '').split('@')[0].split(':')[0].replace(/\D/g, '');

/** Forma canônica para comparar números do Brasil com ou sem o 9 adicional. */
export const canonNumber = (d) => String(d ?? '').replace(/^55(\d{2})9(\d{8})$/, '55$1$2');

/** Texto de uma mensagem do Baileys (conversa simples ou texto estendido, inclusive temporária). */
export function textOf(message) {
    const m = desembrulhar(message);
    const t = m?.conversation ?? m?.extendedTextMessage?.text ?? null;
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

/** Telefone no formato do WhatsApp de quem mandou (JID de número; LID sozinho não identifica). */
export function senderPnOf(key) {
    const jids = [key?.remoteJidAlt, key?.senderPn, key?.remoteJid, key?.participant].filter(Boolean).map(String);
    const pn = jids.find((j) => j.endsWith('@s.whatsapp.net'));
    return pn ? digitsOf(pn) : null;
}

/**
 * Número da empresa: mensagem recebida de alguém.
 * @returns null (não é mensagem) | { skip: motivo } | { text, phone, midia?, data? }
 */
export function classifyIncoming(body, sentIds = new Set()) {
    if (body?.event !== 'messages.upsert') return null;
    const key = body.data?.key ?? {};
    if (key.fromMe === true) return { skip: 'do-proprio-numero' };
    const jids = [key.remoteJid, key.remoteJidAlt, key.senderPn, key.participant].filter(Boolean).map(String);
    if (jids.some((j) => j.endsWith('@g.us') || j.endsWith('@broadcast') || j.endsWith('@newsletter'))) return { skip: 'grupo' };
    if (key.id && sentIds.has(key.id)) return { skip: 'resposta-propria' };
    const phone = senderPnOf(key);
    if (!phone || !/^\d{10,15}$/.test(phone)) return { skip: 'sem-numero' };
    // voto numa enquete: chega cifrado. `enquete` é o que a nossa imagem da Evolution acrescenta ao
    // evento (whatsapp/evolution): os endereços dos dois lados, que fazem parte da chave.
    const voto = body.data?.message?.pollUpdateMessage;
    if (voto) {
        const { criadores = [], votantes = [] } = body.data.enquete ?? {};
        return { text: '', phone, voto: { pollId: String(voto.pollCreationMessageKey?.id ?? ''), encPayload: voto.vote?.encPayload, encIv: voto.vote?.encIv,
            criadores, votantes: [...votantes, ...jids] } };
    }
    const citada = citacaoDe(body.data);
    const extra = citada ? { citacao: citada } : {};
    const text = textOf(body.data?.message);
    if (!text) {
        // áudio, vídeo, imagem (e o que ainda não lemos, para responder em vez de ficar em silêncio)
        const midia = midiaDe(body.data?.message);
        if (midia) return { text: midia.legenda ?? '', phone, midia, data: { key, message: body.data.message }, ...extra };
        return { skip: 'sem-texto' };
    }
    // aqui a mensagem é SEMPRE de outra pessoa (as respostas saem fromMe): começar com 🤖 (texto
    // colado de uma resposta anterior) não é motivo para ignorar
    return { text, phone, ...extra };
}

/** "5562991230001" -> "55 62 ····-0001" (log sem o número inteiro). */
export const maskPhone = (d) => { const s = String(d ?? ''); return s.length < 8 ? '····' : `${s.slice(0, 2)} ${s.slice(2, 4)} ····-${s.slice(-4)}`; };

/** Texto da resposta que leva o link de login (o portal decide quando mandar). */
export function loginText(gate) {
    const empresas = (gate.empresas ?? []).join(' ou ');
    return `Para consultar o Sankhya${empresas ? ` da ${empresas}` : ''} por aqui, entre com o seu usuário do Sankhya neste link (vale ${gate.minutes ?? 60} min e só uma vez):\n${gate.url}`;
}
