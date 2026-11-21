// A apresentação do Construtor determina a capacidade física; TAMANHO é metadado.
export function planFieldSize({ tipo, apresentacao = 'P', tamanho, calculado = false }) {
    if (tamanho !== undefined && (!Number.isSafeInteger(tamanho) || tamanho <= 0)) throw new Error('tamanho deve ser inteiro positivo.');
    const capacity = !calculado && tipo === 'S' ? { P: 100, O: 10, C: 10, T: 4000, H: 4000 }[apresentacao] : undefined;
    if (capacity && tamanho > capacity) {
        throw new Error(`Texto com apresentação ${apresentacao} tem capacidade física de ${capacity}; tamanho=${tamanho} não amplia a coluna. Para texto de até 4000 use apresentação T (caixa de texto); para texto maior revise o tipo C (CLOB). Nenhuma chamada enviada ao ERP.`);
    }
    return { tipo, apresentacao, tamanhoDicionario: tamanho ?? null, capacidadeFisica: capacity ?? null,
        tamanhoDefineColuna: false, calculado };
}

export function fieldWriteResult(data) {
    const status = typeof data === 'string'
        ? data.match(/<serviceResponse\b[^>]*\bstatus\s*=\s*["']([^"']+)["']/i)?.[1] : String(data?.status);
    if (status === '1') return { content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data) }] };
    let message = typeof data === 'string'
        ? data.match(/<statusMessage>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/statusMessage>/i)?.[1]
        : data?.statusMessage?.$ ?? data?.statusMessage;
    if (typeof message === 'string') {
        const compact = message.trim();
        if (compact.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
            const bytes = Buffer.from(compact, 'base64');
            const utf8 = bytes.toString('utf8');
            message = utf8.includes('\uFFFD') ? bytes.toString('latin1') : utf8;
        }
    }
    return { isError: true, content: [{ type: 'text', text: JSON.stringify({ via: 'CRUDServiceProvider.saveRecord/Campo',
        gravadoNoBanco: null, naoRepetirGravacao: true, status: status ?? null,
        erro: String(message || 'Resposta sem confirmação de sucesso.').slice(0, 1000),
        orientacao: 'Confira o campo físico e o dicionário antes de qualquer nova tentativa. Se houver Não autorizado, revise a autorização do serviço com o administrador ou conclua pelo Construtor com metadados revisados. Nenhum fallback foi executado; não remova/recrie campos automaticamente.' }) }] };
}
