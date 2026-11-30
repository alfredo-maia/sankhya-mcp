// Ponte Oracle já existente no ERP. Escritas especializadas não repetem a chamada:
// timeout/resposta perdida não provam rollback. O chamador aplica runGuardedWrite.
import { databaseType } from './database.js';
import { assertButtonConfigEntity } from './button-config.js';
import { sqlServerButtonUpdate, sqlServerJarWrite } from './dmexe-sqlserver.js';
import { callJson } from './http.js';

export function buildDmexeRequest(plsql, tipo = 'U') {
    return { dataSet: {
        rootEntity: 'DMEXE', includePresentationFields: 'N',
        dataRow: { localFields: { TIPO: { $: tipo }, EXECUTAR: { $: 'S' }, PLSQL: { $: plsql } } },
        entity: { fieldset: { list: 'TIPO,EXECUTAR,PLSQL' } }
    } };
}

export function safeDmexeError(value) {
    return String(value || 'Resposta sem confirmação de sucesso da DMEXE.')
        .replace(/[a-fA-F0-9]{256,}/g, '[conteúdo binário omitido]').slice(0, 2000);
}

function readableServiceError(value) {
    const raw = String(value?.$ ?? value ?? '');
    const compact = raw.replace(/\s/g, '');
    if (compact.length && compact.length % 4 === 0 && /^[A-Za-z0-9+/=]+$/.test(compact)) {
        const bytes = Buffer.from(compact, 'base64');
        const utf8 = bytes.toString('utf8');
        const decoded = utf8.includes('\uFFFD') ? bytes.toString('latin1') : utf8;
        if (bytes.toString('base64') === compact && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(decoded)
            && /ORA-|erro|error|autoriz|sess|falh|invalid|inexist|bloquead|constraint|duplicate|timeout/i.test(decoded)) return decoded;
    }
    return raw;
}

export async function executeDmexe(plsql) {
    const result = await callJson('CRUDServiceProvider.saveRecord', buildDmexeRequest(plsql), { retrySession: false });
    if (!result.ok || String(result.data?.status) !== '1') {
        throw new Error(`DMEXE recusou a gravação: ${safeDmexeError(readableServiceError(result.error))}`);
    }
    // saveRecord pode devolver PLSQL completo. Nunca devolva bytes do JAR ao agente.
    return { via: 'DMEXE', status: '1' };
}

function positiveId(value, name) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name} deve ser inteiro positivo.`);
    return value;
}

// Literal ASCII independente do charset do transporte/XML. No máximo 4000 hex
// por literal, abaixo dos limites de SQL/RAW também nas versões antigas.
function textExpression(value) {
    if (typeof value !== 'string' || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) throw new Error('Texto inválido ou com caracteres de controle.');
    const hex = Buffer.from(value, 'utf8').toString('hex');
    if (hex.length > 4000) throw new Error('Campo de texto excedeu 2000 bytes UTF-8.');
    return `UTL_I18N.RAW_TO_CHAR(HEXTORAW('${hex}'), 'AL32UTF8')`;
}

function clobChunks(value) {
    if (typeof value !== 'string' || !value.length) throw new Error('CONFIG deve ser XML não vazio.');
    const chunks = [];
    let part = '', bytes = 0;
    for (const char of value) {
        const size = Buffer.byteLength(char);
        if (bytes + size > 1500) { chunks.push(part); part = ''; bytes = 0; }
        part += char; bytes += size;
    }
    if (part) chunks.push(part);
    return chunks;
}
function clobAppend(value) {
    return clobChunks(value).map(chunk => `  v_text := ${textExpression(chunk)};\n  DBMS_LOB.APPEND(v_config, TO_CLOB(v_text));`).join('\n');
}

export { positiveId, textExpression, clobAppend, clobChunks };

export function buildButtonUpdate(idBtnAcao, campos, dialect = databaseType()) {
    positiveId(idBtnAcao, 'idBtnAcao');
    if (!campos || typeof campos !== 'object' || Array.isArray(campos) || !Object.keys(campos).length) throw new Error('Informe ao menos um campo do botão.');
    const strings = new Set(['DESCRICAO', 'TIPO', 'CONTROLAACESSO', 'RESOURCEID', 'TECLAATALHO', 'NOMEINSTANCIA']);
    const assignments = [];
    for (const [name, value] of Object.entries(campos)) {
        if (name === 'CONFIG') {
            if (typeof value !== 'string' || !/^\s*<actionConfig\b/.test(value)) throw new Error('CONFIG deve ser XML cru iniciado por <actionConfig>.');
            assertButtonConfigEntity(value, campos.TIPO, campos.NOMEINSTANCIA);
            assignments.push('CONFIG = v_config');
        } else if (name === 'CODMODULO' || name === 'ORDEM') {
            if (value !== null && (!Number.isSafeInteger(value) || value < (name === 'ORDEM' ? 0 : 1))) throw new Error(`${name} inválido.`);
            assignments.push(`${name} = ${value === null ? 'NULL' : value}`);
        } else if (strings.has(name)) {
            if (name === 'TIPO' && !['LC', 'RJ', 'SC', 'SP'].includes(value)) throw new Error('TIPO inválido.');
            if (name === 'CONTROLAACESSO' && !['S', 'N'].includes(value)) throw new Error('CONTROLAACESSO deve ser S ou N.');
            assignments.push(`${name} = ${value === null ? 'NULL' : textExpression(value)}`);
        } else throw new Error(`Campo de botão não permitido: ${name}.`);
    }
    if (databaseType(dialect) === 'sqlserver') return sqlServerButtonUpdate(idBtnAcao, campos);
    const config = Object.hasOwn(campos, 'CONFIG');
    return `DECLARE
  v_config CLOB;
  v_text VARCHAR2(32767);
BEGIN
${config ? `  DBMS_LOB.CREATETEMPORARY(v_config, TRUE);\n${clobAppend(campos.CONFIG)}` : ''}
  UPDATE TSIBTA SET ${assignments.join(', ')} WHERE IDBTNACAO = ${idBtnAcao};
  IF SQL%ROWCOUNT <> 1 THEN RAISE_APPLICATION_ERROR(-20001, 'Botao inexistente; nada alterado.'); END IF;
${config ? '  DBMS_LOB.FREETEMPORARY(v_config);' : ''}
EXCEPTION WHEN OTHERS THEN
  IF DBMS_LOB.ISTEMPORARY(v_config) = 1 THEN DBMS_LOB.FREETEMPORARY(v_config); END IF;
  RAISE;
END;`;
}

export function buildJarWrite(fileBuffer, { fileName, codJar, codModulo }, dialect = databaseType()) {
    positiveId(codJar, 'codJar'); positiveId(codModulo, 'codModulo');
    if (!Buffer.isBuffer(fileBuffer) || !fileBuffer.length) throw new Error('JAR vazio ou inválido.');
    const description = textExpression(fileName);
    if (databaseType(dialect) === 'sqlserver') return sqlServerJarWrite(fileBuffer, { fileName, codJar, codModulo });
    const chunks = [];
    for (let offset = 0; offset < fileBuffer.length; offset += 2000) {
        const part = fileBuffer.subarray(offset, offset + 2000);
        chunks.push(`  DBMS_LOB.WRITEAPPEND(v_arquivo, ${part.length}, HEXTORAW('${part.toString('hex')}'));`);
    }
    // Uma chamada e uma transação. Lock do módulo serializa inserções/atualizações
    // feitas por este caminho. Sem staging persistente, COMMIT ou retry automático.
    return `DECLARE
  v_arquivo BLOB;
  v_modulo NUMBER;
  v_tamanho NUMBER;
BEGIN
  SELECT CODMODULO INTO v_modulo FROM TSIMOD WHERE CODMODULO = ${codModulo} FOR UPDATE;
  DBMS_LOB.CREATETEMPORARY(v_arquivo, TRUE);
${chunks.join('\n')}
  IF DBMS_LOB.GETLENGTH(v_arquivo) <> ${fileBuffer.length} THEN RAISE_APPLICATION_ERROR(-20002, 'Tamanho do JAR divergente.'); END IF;
  UPDATE TSIJAR SET DESCRICAO = ${description}, ARQUIVO = v_arquivo WHERE CODMODULO = ${codModulo} AND CODJAR = ${codJar};
  IF SQL%ROWCOUNT = 0 THEN
    INSERT INTO TSIJAR (CODMODULO, CODJAR, DESCRICAO, ARQUIVO) VALUES (${codModulo}, ${codJar}, ${description}, v_arquivo);
  END IF;
  SELECT DBMS_LOB.GETLENGTH(ARQUIVO) INTO v_tamanho FROM TSIJAR WHERE CODMODULO = ${codModulo} AND CODJAR = ${codJar};
  IF v_tamanho IS NULL OR v_tamanho <> ${fileBuffer.length} THEN RAISE_APPLICATION_ERROR(-20003, 'BLOB gravado com tamanho divergente.'); END IF;
  DBMS_LOB.FREETEMPORARY(v_arquivo);
EXCEPTION WHEN OTHERS THEN
  IF DBMS_LOB.ISTEMPORARY(v_arquivo) = 1 THEN DBMS_LOB.FREETEMPORARY(v_arquivo); END IF;
  RAISE;
END;`;
}
