// Arquivos que as ferramentas devolvem (DANFE, XML, boleto): o gateway guarda por pouco tempo e
// troca o conteúdo por um link de download. Assim o PDF não passa pelo modelo (base64 gasta
// contexto) e chega a quem pediu: o usuário do MCP baixa pelo link e o serviço do WhatsApp manda
// o arquivo como documento.
//
// A ferramenta devolve o arquivo como recurso MCP com `uri` começando por ARQUIVO_URI:
//   { type: 'resource', resource: { uri: 'snkia-arquivo:DANFE-123.pdf', mimeType, blob } }
// O link é uma capacidade (quem tem, baixa): id aleatório de 32 letras (~150 bits), vale
// TTL_MS e some da memória depois disso. Só letras: a máscara de dados pessoais do WhatsApp não
// mexe nele.

import { randomInt } from 'node:crypto';
import { MAX_JAR_BYTES } from './upload-limits.js';

export const ARQUIVO_URI = 'snkia-arquivo:';
export const TTL_MS = 30 * 60 * 1000;
export const MAX_BYTES = 15 * 1024 * 1024; // limite de documento do WhatsApp com folga
// JAR (mge_modulo_baixar_jar) não vai para o WhatsApp: segue o limite do upload de JAR
const LIMITE_POR_TIPO = { 'application/java-archive': MAX_JAR_BYTES };
const MAX_TOTAL_BYTES = 200 * 1024 * 1024;
const LETRAS = 'abcdefghijklmnopqrstuvwxyz';
export const ID_RE = /^[a-z]{32}$/;

const novoId = () => Array.from({ length: 32 }, () => LETRAS[randomInt(26)]).join('');

/** Nome seguro para Content-Disposition e para o WhatsApp. */
export function nomeSeguro(nome) {
    const n = String(nome ?? '').normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\w.-]+/g, '_').replace(/^[._]+/, '').slice(0, 80);
    return n || 'arquivo';
}

export function criarArquivos({ agora = () => Date.now(), ttlMs = TTL_MS, maxBytes = MAX_BYTES, maxTotal = MAX_TOTAL_BYTES } = {}) {
    const itens = new Map(); // id -> { nome, tipo, dados, expira }
    let total = 0;

    function limpar() {
        const t = agora();
        for (const [id, a] of itens) if (a.expira <= t) { total -= a.dados.length; itens.delete(id); }
    }

    function guardar({ nome, tipo, dados }) {
        limpar();
        if (!Buffer.isBuffer(dados) || dados.length === 0) throw new Error('arquivo vazio');
        const limite = Math.max(maxBytes, LIMITE_POR_TIPO[tipo] ?? 0);
        if (dados.length > limite) throw new Error(`arquivo de ${dados.length} bytes passa do limite de ${limite}`);
        // sem espaço: descarta os mais antigos (o Map mantém a ordem de inserção)
        for (const [id, a] of itens) {
            if (total + dados.length <= maxTotal) break;
            total -= a.dados.length; itens.delete(id);
        }
        const id = novoId();
        itens.set(id, { nome: nomeSeguro(nome), tipo: String(tipo || 'application/octet-stream'), dados, expira: agora() + ttlMs });
        total += dados.length;
        return id;
    }

    function obter(id) {
        if (!ID_RE.test(String(id))) return null;
        const a = itens.get(id);
        if (!a) return null;
        if (a.expira <= agora()) { total -= a.dados.length; itens.delete(id); return null; }
        return a;
    }

    /**
     * Troca cada recurso `snkia-arquivo:` do resultado por um texto com o link. Recurso inválido
     * (grande demais, base64 vazio) vira aviso em texto; o resto do resultado fica igual.
     */
    function substituir(result, baseUrl) {
        if (!result || !Array.isArray(result.content)) return result;
        if (!result.content.some((c) => c?.type === 'resource' && String(c.resource?.uri ?? '').startsWith(ARQUIVO_URI))) return result;
        const base = String(baseUrl ?? '').replace(/\/+$/, '');
        const content = result.content.map((c) => {
            const r = c?.type === 'resource' ? c.resource : null;
            if (!r || !String(r.uri ?? '').startsWith(ARQUIVO_URI)) return c;
            const nome = nomeSeguro(String(r.uri).slice(ARQUIVO_URI.length));
            try {
                const dados = Buffer.from(String(r.blob ?? ''), 'base64');
                const id = guardar({ nome, tipo: r.mimeType, dados });
                const kb = Math.max(1, Math.round(dados.length / 1024));
                return { type: 'text', text: `ARQUIVO ${nome} (${kb} KB): ${base}/arquivos/${id} — link para baixar, vale ${Math.round(ttlMs / 60000)} minutos. Passe este link exatamente como está.` };
            } catch (e) {
                return { type: 'text', text: `O arquivo ${nome} não pôde ser entregue: ${e.message}.` };
            }
        });
        const { structuredContent, ...rest } = result; // a cópia estruturada traria o base64 de volta
        return { ...rest, content };
    }

    return { guardar, obter, substituir, tamanho: () => itens.size };
}

/** Endereço público do gateway (MCP_PUBLIC_URL termina em /mcp). */
export function baseDoGateway(env = process.env) {
    const u = String(env.MCP_PUBLIC_URL || '').trim();
    return u ? u.replace(/\/mcp\/?$/, '') : `http://127.0.0.1:${env.PORT || 3107}`;
}
