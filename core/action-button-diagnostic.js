// Diagnóstico do "FORBIDDEN" ao executar botão de ação.
//
// O Sankhya devolve só "FORBIDDEN" (status 0) quando a camada Autorização de
// Customizações (ServiceListenerInjector.verifyFields, antes do botão rodar)
// barra a chamada. Comprovado na Social homologação (30/11/2026): o verifyFields
// carrega a(s) linha(s) selecionada(s) e bloqueia quando o conteúdo tem DML de
// customização não liberada — mesmo botão, mesma chamada, só mudando o Script da
// linha DMEXE: sem DML executa, com UPDATE dá FORBIDDEN. Vale até para o SUP.
// Sem linha selecionada não há conteúdo a varrer (relay/ativador chamam assim).
//
// A resposta original é preservada; só se anexa a explicação para o agente não
// tratar como falta de permissão de usuário nem repetir a chamada.

function decodeIfBase64(text) {
    const compact = String(text).replace(/\s/g, '');
    if (!compact || compact.length % 4 !== 0 || !/^[A-Za-z0-9+/=]+$/.test(compact)) return String(text);
    const decoded = Buffer.from(compact, 'base64').toString('utf8');
    return Buffer.from(decoded, 'utf8').toString('base64').replace(/=+$/, '') === compact.replace(/=+$/, '') ? decoded : String(text);
}

// statusMessage do JSON ({ statusMessage: "..." } ou { statusMessage: { $: "..." } })
// ou do XML cru (<statusMessage><![CDATA[...]]></statusMessage>, às vezes em base64).
export function statusMessageOf(data) {
    if (data && typeof data === 'object') {
        const sm = data.statusMessage;
        const raw = sm && typeof sm === 'object' ? (sm.$ ?? sm._ ?? '') : (sm ?? '');
        return decodeIfBase64(raw).trim();
    }
    if (typeof data === 'string') {
        const m = data.match(/<statusMessage>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/statusMessage>/i);
        return m ? decodeIfBase64(m[1]).trim() : '';
    }
    return '';
}

export function isForbidden(data) {
    return /^FORBIDDEN$/i.test(statusMessageOf(data));
}

export function forbiddenDiagnostic({ comLinhas }) {
    return {
        causa: 'Bloqueio da camada "Autorização de Customizações" do Sankhya (verifyFields), antes de o botão executar. Não é permissão de usuário/grupo nem falha do MCP, e vale até para o SUP.',
        detalhe: comLinhas
            ? 'O Sankhya carrega a(s) linha(s) selecionada(s) e barra quando o conteúdo tem DML (INSERT/UPDATE/DELETE) de customização não liberada — por exemplo, uma linha da DMEXE cujo PLSQL/Script é um UPDATE.'
            : 'Nenhuma linha foi enviada; o bloqueio vem da própria customização não liberada neste ambiente.',
        oQueFazer: [
            'Não repita a mesma chamada: o resultado será o mesmo.',
            ...(comLinhas ? ['Se a linha escolhida tem DML no conteúdo, use outra linha sem DML (ou rode sem linha, se o botão permitir).'] : []),
            'Liberar o item na tela Autorização de Customizações (Configurações > Avançado), por ambiente; qualquer alteração na customização revoga a liberação.',
            'Em base de teste, alternativa: ticket com a Sankhya.',
        ],
    };
}

// Devolve a resposta com o diagnóstico anexado quando for FORBIDDEN; senão, igual.
export function withForbiddenDiagnostic(data, { comLinhas = false } = {}) {
    if (!isForbidden(data)) return data;
    const diagnostico = forbiddenDiagnostic({ comLinhas });
    return data && typeof data === 'object' && !Array.isArray(data)
        ? { ...data, diagnostico }
        : { respostaOriginal: data, diagnostico };
}
