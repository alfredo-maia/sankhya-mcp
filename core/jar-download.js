// Download de um JAR gravado no ERP (TSIJAR.ARQUIVO), só de leitura (#150).
//
// Usa o download nativo de campo BLOB do Sankhya, o mesmo endereço que o produto monta em
// FileRepoUtils.buildDownloadURLFromFileInTable:
//   /mge/download.mge?fileName=sab://ARQUIVO&tableName=TSIJAR&pkValues={"CODMODULO":n,"CODJAR":n}
// O DownloadServlet faz SELECT do campo pela chave e devolve os bytes crus. Conferido no fonte
// 4.14 (br.com.sankhya.mge.servlet) e na 4.36b145 (br.com.sankhya.dwf.controller.servlet, que
// além disso exige usuário autenticado: HTTP 401). O ERP registra o download no log de LGPD.
//
// O servlet responde 200 também para página de login, então nada é entregue sem conferir:
// tamanho igual ao do banco e ZIP íntegro (CRC de cada entrada).
//
// No modo API Gateway não há sessão para o servlet: o BLOB é lido em partes por SELECT (#159),
// com as mesmas conferências. Esse caminho não passa pelo DownloadServlet.
import axios from 'axios';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { BASE_URL } from './config.js';
import { databaseType } from './database.js';
import { isGatewayTransport } from './gateway.js';
import { callJson, comSessaoFixa } from './http.js';
import { MAX_JAR_BYTES, JAR_LIMIT_LABEL } from './upload-limits.js';

// Abaixo dos 300 s do gateway (core/tool-timeouts.js).
export const DOWNLOAD_TIMEOUT_MS = 120000;

function bancoSqlServer() {
    try { return databaseType() === 'sqlserver'; } catch { return false; } // sem banco definido: Oracle, como mge_modulo_listar
}

/** Registro do JAR: { nome, bytes } ou null quando a chave não existe. */
export async function registroDoJar(codModulo, codJar) {
    const tamanho = bancoSqlServer() ? 'DATALENGTH(ARQUIVO)' : 'DBMS_LOB.GETLENGTH(ARQUIVO)';
    const r = await callJson('DbExplorerSP.executeQuery', { sql: `SELECT DESCRICAO, ${tamanho} AS BYTES FROM TSIJAR WHERE CODMODULO = ${codModulo} AND CODJAR = ${codJar}` });
    if (!r?.ok) throw new Error(`não foi possível ler o registro em TSIJAR: ${r?.error || 'sem mensagem do ERP'}`);
    const rows = r.data?.responseBody?.rows;
    if (!Array.isArray(rows)) throw new Error('resposta inesperada do ERP ao ler o registro em TSIJAR');
    if (!rows.length) return null;
    return { nome: String(rows[0][0] ?? ''), bytes: Number(rows[0][1] ?? 0) };
}

async function baixarBytes(codModulo, codJar) {
    const pk = JSON.stringify({ CODMODULO: codModulo, CODJAR: codJar });
    const url = `${BASE_URL}/mge/download.mge?fileName=${encodeURIComponent('sab://ARQUIVO')}&tableName=TSIJAR&pkValues=${encodeURIComponent(pk)}`;
    const r = await comSessaoFixa(async (session) => {
        const resp = await axios.get(url, {
            headers: { Cookie: `JSESSIONID=${session}` }, responseType: 'arraybuffer',
            timeout: DOWNLOAD_TIMEOUT_MS, maxRedirects: 0, maxContentLength: MAX_JAR_BYTES, validateStatus: () => true
        });
        const dados = Buffer.from(resp.data ?? []);
        const inicio = dados.subarray(0, 2000).toString('latin1');
        // Login pedido de novo (redirecionamento, 401 ou página HTML): comSessaoFixa refaz uma vez.
        if ([301, 302, 303, 307, 401, 403].includes(resp.status) || (resp.status === 200 && /^\s*<(!doctype|html)/i.test(inicio))) {
            throw new Error(`o ERP não aceitou a sessão no download (HTTP ${resp.status})`);
        }
        if (resp.status !== 200) {
            const texto = inicio.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
            throw new Error(`o ERP recusou o download (HTTP ${resp.status})${texto ? `: ${texto}` : ''}`);
        }
        return { data: null, dados };
    });
    return r.dados;
}

// Modo API Gateway: DBMS_LOB.SUBSTR em SQL devolve no máximo 2.000 bytes (RAW), 4.000 em hexadecimal.
// 500 partes = 1 MB por chamada: abaixo das 5.001 linhas do DbExplorer e dos 2 minutos do Gateway;
// 25 MiB são 27 chamadas, uma de cada vez.
const PARTE_BYTES = 2000;
const PARTES_POR_CHAMADA = 500;

/** SELECT das partes ini+1 .. ini+n. SQL Server: ARQUIVO pode ser image ou varbinary(max) (BMC, 23/12/2026). */
function sqlDasPartes(codModulo, codJar, ini, n) {
    const chave = `WHERE J.CODMODULO = ${codModulo} AND J.CODJAR = ${codJar} ORDER BY N.PARTE`;
    if (bancoSqlServer()) {
        const dez = '(VALUES (0),(0),(0),(0),(0),(0),(0),(0),(0),(0))';
        return `SELECT N.PARTE, CONVERT(VARCHAR(4000), CONVERT(VARBINARY(${PARTE_BYTES}), SUBSTRING(J.ARQUIVO, (N.PARTE - 1) * ${PARTE_BYTES} + 1, ${PARTE_BYTES})), 2) AS HEX `
            + `FROM TSIJAR J CROSS JOIN (SELECT TOP (${n}) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) + ${ini} AS PARTE FROM ${dez} A(X) CROSS JOIN ${dez} B(X) CROSS JOIN ${dez} C(X)) N ${chave}`;
    }
    return `SELECT N.PARTE, RAWTOHEX(DBMS_LOB.SUBSTR(J.ARQUIVO, ${PARTE_BYTES}, (N.PARTE - 1) * ${PARTE_BYTES} + 1)) AS HEX `
        + `FROM TSIJAR J, (SELECT LEVEL + ${ini} AS PARTE FROM DUAL CONNECT BY LEVEL <= ${n}) N ${chave}`;
}

async function lerBytesPorSql(codModulo, codJar, total) {
    const fim = Date.now() + DOWNLOAD_TIMEOUT_MS;
    const partes = Math.ceil(total / PARTE_BYTES);
    const dados = Buffer.alloc(total);
    for (let ini = 1; ini <= partes; ini += PARTES_POR_CHAMADA) {
        const n = Math.min(PARTES_POR_CHAMADA, partes - ini + 1);
        const resta = fim - Date.now();
        if (resta <= 0) throw new Error(`a leitura passou de ${DOWNLOAD_TIMEOUT_MS / 1000} s; tente de novo ou baixe pela tela Módulo Java`);
        const sql = sqlDasPartes(codModulo, codJar, ini - 1, n);
        const r = await callJson('DbExplorerSP.executeQuery', { sql }, { timeoutMs: resta });
        if (!r?.ok) throw new Error(`o ERP recusou a leitura do arquivo: ${r?.error || 'sem mensagem do ERP'}`);
        const rows = r.data?.responseBody?.rows;
        if (!Array.isArray(rows) || rows.length !== n) throw new Error('a leitura do arquivo veio incompleta; arquivo descartado');
        rows.forEach(([parte, hex], i) => {
            const pos = (ini + i - 1) * PARTE_BYTES;
            const bytes = Math.min(PARTE_BYTES, total - pos);
            if (Number(parte) !== ini + i || typeof hex !== 'string' || hex.length !== bytes * 2 || !/^[0-9A-Fa-f]+$/.test(hex)) {
                throw new Error(`a parte ${ini + i} de ${partes} veio incompleta; arquivo descartado`);
            }
            dados.write(hex, pos, 'hex');
        });
    }
    return dados;
}

/** Percorre o ZIP conferindo tamanho e CRC. Entrega { nome, dados } de cada entrada. */
export function* entradasZip(buf) {
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('sem o diretório do ZIP');
    const entradas = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    for (let n = 0; n < entradas; n++) {
        if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('diretório central inválido');
        const metodo = buf.readUInt16LE(p + 10);
        const crc = buf.readUInt32LE(p + 16);
        const comprimido = buf.readUInt32LE(p + 20);
        const original = buf.readUInt32LE(p + 24);
        const tamNome = buf.readUInt16LE(p + 28);
        const local = buf.readUInt32LE(p + 42);
        const nome = buf.toString('utf8', p + 46, p + 46 + tamNome);
        const inicio = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const bruto = buf.subarray(inicio, inicio + comprimido);
        if (metodo !== 0 && metodo !== 8) throw new Error(`compressão ${metodo} não suportada em ${nome}`);
        // teto = tamanho declarado: uma entrada adulterada não expande sem limite na memória
        const dados = metodo === 0 ? bruto : zlib.inflateRawSync(bruto, { maxOutputLength: Math.max(1, original) });
        if (dados.length !== original || zlib.crc32(dados) !== crc) throw new Error(`CRC ou tamanho divergente em ${nome}`);
        yield { nome, dados };
        p += 46 + tamNome + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    }
}

/** Confere o ZIP inteiro. Devolve a contagem de entradas e de classes. */
export function conferirZip(buf) {
    try {
        let entradas = 0, classes = 0;
        for (const { nome } of entradasZip(buf)) { entradas++; if (nome.endsWith('.class')) classes++; }
        return { entradas, classes };
    } catch (e) {
        throw new Error(`o conteúdo não é um JAR íntegro (${e.message})`);
    }
}

/** Baixa e confere. Lança erro com texto claro; nunca devolve bytes não conferidos. */
export async function baixarJar(codModulo, codJar) {
    const porSql = isGatewayTransport();
    const registro = await registroDoJar(codModulo, codJar);
    if (!registro) throw new Error(`não existe o JAR ${codJar} no módulo ${codModulo}. Confira com mge_modulo_listar`);
    if (!registro.bytes) throw new Error(`o JAR ${codJar} do módulo ${codModulo} está sem conteúdo no ERP`);
    if (registro.bytes > MAX_JAR_BYTES) throw new Error(`o JAR tem ${registro.bytes} bytes e o limite é ${JAR_LIMIT_LABEL}. Baixe pela tela Módulo Java`);
    const dados = porSql ? await lerBytesPorSql(codModulo, codJar, registro.bytes) : await baixarBytes(codModulo, codJar);
    if (dados.length !== registro.bytes) throw new Error(`vieram ${dados.length} bytes, mas TSIJAR registra ${registro.bytes}; arquivo descartado`);
    const zip = conferirZip(dados);
    return { nome: registro.nome, dados, bytes: dados.length, sha256: createHash('sha256').update(dados).digest('hex'), ...zip };
}
