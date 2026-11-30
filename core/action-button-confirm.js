// Pop-up de confirmação de Botão de Ação (Rotina Java / Script).
//
// Protocolo do Sankhya 4.14 (MGE-Modelcore):
// - A rotina chama ctx.confirmar(titulo, texto, indice) ou ctx.confirmarSimNao(...). Sem resposta
//   registrada, ServerSideAction lança "__TITULO__..__SEQUENCIA__..__OPCAON__(S|N)__" e
//   ActionButtonsSPBean.executeAction devolve o clientEvent "br.com.sankhya.actionbutton.clientconfirm"
//   (sequence, showNoOption, title, message) e CANCELA o serviço (status 0). Com txManual=false a
//   transação inteira é desfeita.
// - A tela do ERP reenvia o MESMO botão com o parâmetro "__ESCOLHA_SIMNAO__" (confirmarSimNao,
//   showNoOption=S, valor S ou N) ou "__CONFIRMACAO__" (confirmar, showNoOption=N, só Sim), no atributo
//   sequence = indice. ServerSideAction.execute guarda isso em paramsConfirm[buildConfirmKey(seq)].
export const CLIENT_CONFIRM_EVENT = 'br.com.sankhya.actionbutton.clientconfirm';

const text = (v) => (v && typeof v === 'object' ? (v.$ ?? '') : (v ?? '')).toString();
const plain = (html) => text(html).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();

/** Valida as respostas que o agente manda e as converte nos parâmetros nativos. */
export function confirmationParams(respostas) {
    if (respostas == null) return [];
    if (!Array.isArray(respostas)) throw new Error('respostasConfirmacao deve ser uma lista.');
    const seen = new Set();
    return respostas.map((r, i) => {
        const seq = Number(r?.sequencia);
        if (!Number.isInteger(seq) || seq < 0) throw new Error(`respostasConfirmacao[${i}].sequencia deve ser inteiro >= 0 (use o valor que veio em confirmacaoPendente).`);
        if (seen.has(seq)) throw new Error(`respostasConfirmacao tem a sequência ${seq} repetida.`);
        seen.add(seq);
        const resposta = String(r?.resposta ?? '').toUpperCase();
        if (resposta !== 'S' && resposta !== 'N') throw new Error(`respostasConfirmacao[${i}].resposta deve ser "S" ou "N".`);
        if (typeof r?.simNao !== 'boolean') throw new Error(`respostasConfirmacao[${i}].simNao é obrigatório (true/false, conforme confirmacaoPendente.permiteNao).`);
        if (!r.simNao && resposta === 'N') throw new Error(`A pergunta da sequência ${seq} só tem "Sim". Para não confirmar, não reexecute o botão.`);
        return { type: 'S', paramName: r.simNao ? '__ESCOLHA_SIMNAO__' : '__CONFIRMACAO__', sequence: String(seq), $: resposta };
    });
}

/** Extrai o pop-up pendente da resposta do ERP, se houver. */
export function pendingConfirmation(data) {
    const events = data?.clientEvents ?? data?.responseBody?.clientEvents;
    const list = Array.isArray(events) ? events : events?.clientEvent ? [].concat(events.clientEvent) : events ? [events] : [];
    const ev = list.find((e) => e?.id === CLIENT_CONFIRM_EVENT || e?.name === CLIENT_CONFIRM_EVENT);
    if (!ev) return null;
    const body = ev.event ?? ev;
    const sequencia = Number(text(body.sequence));
    const permiteNao = text(body.showNoOption).toUpperCase() === 'S';
    return { sequencia: Number.isInteger(sequencia) ? sequencia : 0, permiteNao, titulo: plain(body.title), mensagem: plain(body.message) };
}

/**
 * Se o ERP pediu confirmação, troca o "erro interno" por instruções claras de como responder.
 * respostasAnteriores: as respostas já enviadas nesta chamada (para acumular em perguntas em série).
 */
export function withConfirmationPrompt(data, respostasAnteriores = []) {
    const p = pendingConfirmation(data);
    if (!p) return data;
    const proxima = [...(respostasAnteriores || []).filter((r) => Number(r?.sequencia) !== p.sequencia),
        { sequencia: p.sequencia, resposta: 'S', simNao: p.permiteNao }];
    return {
        confirmacaoPendente: {
            titulo: p.titulo,
            mensagem: p.mensagem,
            sequencia: p.sequencia,
            permiteNao: p.permiteNao,
            oQueAconteceu: 'A rotina abriu um pop-up de confirmação e o ERP cancelou esta execução até ter a resposta. '
                + 'Em botão com transação automática (txManual=false) nada do que a rotina fez foi gravado; com txManual=true, '
                + 'o que ela gravou antes da pergunta pode ter ficado.',
            comoResponder: 'Leia a mensagem e, se for para seguir, chame mge_executar_botao_acao de novo com os MESMOS argumentos, '
                + 'confirm=true e respostasConfirmacao abaixo (resposta "S" = Sim'
                + (p.permiteNao ? '; troque por "N" para responder Não' : '; esta pergunta não tem Não: para desistir, não reexecute')
                + '). Se vier outra pergunta, repita somando a nova resposta.',
            respostasConfirmacao: proxima,
        },
        status: data.status,
        transactionId: data.transactionId,
    };
}
