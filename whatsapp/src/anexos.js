// Arquivos da resposta (DANFE, XML, boleto): o gateway devolve um link /arquivos/<id> e o
// assistente copia o link na resposta. Aqui o link sai do texto e o arquivo vai como documento
// (ou como imagem, no caso do gráfico).
//
// Só o id (32 letras) é aproveitado do texto: o download é sempre feito no gateway interno
// (gatewayBase), nunca no endereço escrito na resposta — o texto vem do modelo e pode ter sido
// induzido por um dado do ERP a apontar para outro lugar.

const LINK = /(?:https?:\/\/[^\s<>()"']*?)?\/arquivos\/([a-z]{32})\b[^\s<>()"']*/g;
export const MAX_ANEXOS = 5;

/** Tira os links de arquivo do texto; devolve o texto limpo e os ids (sem repetir, até MAX_ANEXOS). */
export function separarAnexos(texto) {
    const ids = [];
    const limpo = String(texto ?? '').replace(LINK, (_, id) => { if (!ids.includes(id)) ids.push(id); return ''; })
        // sobras de markdown e pontuação ao redor do link removido
        .replace(/\[([^\]]*)\]\(\s*\)/g, '$1')
        .replace(/[ \t]+$/gm, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    return { texto: limpo, ids: ids.slice(0, MAX_ANEXOS) };
}

/** Nome do arquivo no Content-Disposition (o gateway já manda um nome seguro). */
export function nomeDoArquivo(cd, id) {
    const m = /filename="([^"]+)"/.exec(String(cd ?? ''));
    return m ? m[1] : `arquivo-${String(id).slice(0, 6)}`;
}

/**
 * @param gatewayBase origem interna do gateway (ex.: http://mcp:3107)
 * @param evolution cliente do Evolution (sendText, sendDocument)
 */
export function criarAnexos({ gatewayBase, evolution, fetchImpl = fetch, log = () => {} }) {
    const base = String(gatewayBase ?? '').replace(/\/+$/, '');

    async function baixar(id) {
        const r = await fetchImpl(`${base}/arquivos/${id}`, { redirect: 'error', signal: AbortSignal.timeout(30000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const dados = Buffer.from(await r.arrayBuffer());
        return { nome: nomeDoArquivo(r.headers.get('content-disposition'), id), tipo: r.headers.get('content-type') || 'application/octet-stream', dados };
    }

    /**
     * Envia a resposta: primeiro o texto (sem os links), depois cada arquivo como documento.
     * @param enviarTexto (texto) => Promise — o envio normal de texto do assistente (marca e registro do id)
     */
    async function responder(instance, to, texto, enviarTexto) {
        const { texto: limpo, ids } = separarAnexos(texto);
        const falhas = [];
        const arquivos = [];
        for (const id of ids) {
            try { arquivos.push(await baixar(id)); } catch (e) { falhas.push(e.message); log('anexo indisponivel', { instance, erro: e.message }); }
        }
        let corpo = limpo || (arquivos.length ? 'Segue o arquivo.' : '');
        if (falhas.length) corpo += `${corpo ? '\n\n' : ''}Não consegui anexar ${falhas.length === 1 ? 'um arquivo' : `${falhas.length} arquivos`}: o link venceu ou o arquivo não está mais disponível. Peça de novo.`;
        if (corpo) await enviarTexto(corpo);
        for (const a of arquivos) {
            try {
                const midia = { fileName: a.nome, mimetype: a.tipo, base64: a.dados.toString('base64') };
                if (/^image\/(png|jpeg)$/.test(a.tipo)) await evolution.sendImage(instance, to, midia);
                else await evolution.sendDocument(instance, to, midia);
                log('anexo enviado', { instance, tipo: a.tipo, bytes: a.dados.length });
            } catch (e) {
                log('anexo falhou', { instance, erro: e.message });
                await enviarTexto(`Não consegui enviar o arquivo ${a.nome}. Tente de novo em instantes.`);
            }
        }
        return { anexos: arquivos.length, falhas: falhas.length };
    }

    return { responder, baixar };
}

/** Origem do gateway a partir do endereço do MCP (http://mcp:3107/mcp → http://mcp:3107). */
export function origemDoGateway(mcpUrl) {
    try { return new URL(mcpUrl).origin; } catch { return 'http://mcp:3107'; }
}
