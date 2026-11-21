import { databaseType } from './database.js';
import { sqlServerEventCreate, sqlServerEventUpdate } from './dmexe-sqlserver.js';
import { positiveId, textExpression, clobAppend, clobChunks, executeDmexe, safeDmexeError } from './dmexe.js';
import { callJson, errorResult, jsonResult, runGuardedWrite } from './http.js';
import { restartEntities } from './entity-restart.js';
import { activationConfig, invokeActivator } from './module-activation.js';

function fields(input, creating = false) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.keys(input).length) throw new Error('Informe campos do evento.');
    const out = { ...input };
    const allowed = new Set(['NOMEINSTANCIA', 'DESCRICAO', 'TIPO', 'CONFIG', 'ATIVO', 'RESOURCEID', 'ORDEM']);
    for (const [key, value] of Object.entries(out)) {
        if (!allowed.has(key)) throw new Error(`Campo de evento não permitido: ${key}.`);
        if (key === 'ORDEM') { if (!Number.isSafeInteger(value) || value < 0) throw new Error('ORDEM deve ser inteiro não negativo.'); }
        else if (key === 'CONFIG') {
            if (typeof value !== 'string' || !/^\s*<eventConfig\b/.test(value) || /<!\s*(DOCTYPE|ENTITY)\b/i.test(value)) throw new Error('CONFIG deve ser XML cru <eventConfig>, sem DTD/entidades externas.');
            clobChunks(value).forEach(textExpression);
        } else if (value === null && key === 'RESOURCEID') { /* nullable filter */ }
        else { textExpression(value); if (key !== 'RESOURCEID' && !value.trim()) throw new Error(`${key} não pode ser vazio.`); }
        if (key === 'TIPO' && !['RJ', 'SP'].includes(value)) throw new Error('TIPO deve ser RJ ou SP.');
        if (key === 'ATIVO' && !['S', 'N'].includes(value)) throw new Error('ATIVO deve ser S ou N.');
    }
    if (creating && ['NOMEINSTANCIA', 'DESCRICAO', 'TIPO', 'CONFIG', 'ATIVO'].some(k => !Object.hasOwn(out, k))) throw new Error('Faltam campos obrigatórios do evento.');
    return out;
}
const expression = value => value === null ? 'NULL' : textExpression(value);
const sqlClob = value => clobChunks(value).map(part => `TO_CLOB(${textExpression(part)})`).join(' || ');
const cleanup = `  IF DBMS_LOB.ISTEMPORARY(v_config) = 1 THEN DBMS_LOB.FREETEMPORARY(v_config); END IF;`;
const xmlCheck = `  v_xml := SYS.XMLTYPE(v_config);
  IF v_tipo = 'RJ' THEN
    IF v_xml.EXISTSNODE('/eventConfig/javaCall[@codModulo and normalize-space(@className)!=""]') <> 1 OR v_xml.EXISTSNODE('/eventConfig/dbCall') = 1 OR v_xml.EXISTSNODE('/eventConfig/javaCall[2]') = 1 THEN
      RAISE_APPLICATION_ERROR(-20010, 'CONFIG RJ deve conter um javaCall com codModulo/className.');
    END IF;
    SELECT COUNT(*) INTO v_count FROM TSIMOD M JOIN
      XMLTABLE('/eventConfig/javaCall' PASSING v_xml COLUMNS codModulo NUMBER PATH '@codModulo') X
      ON M.CODMODULO = X.codModulo;
    IF v_count <> 1 THEN RAISE_APPLICATION_ERROR(-20016, 'Modulo Java inexistente.'); END IF;
  ELSE
    IF v_xml.EXISTSNODE('/eventConfig/dbCall[normalize-space(@name)!=""]') <> 1 OR v_xml.EXISTSNODE('/eventConfig/javaCall') = 1 OR v_xml.EXISTSNODE('/eventConfig/dbCall[2]') = 1 THEN
      RAISE_APPLICATION_ERROR(-20010, 'CONFIG SP deve conter um dbCall com name.');
    END IF;
  END IF;`;

export function planEventCreate(input, dialect = databaseType()) {
    const f = fields(input, true);
    if (databaseType(dialect) === 'sqlserver') return { fields: f, dialect, ...sqlServerEventCreate(f) };
    const name = textExpression(f.NOMEINSTANCIA), description = textExpression(f.DESCRICAO);
    const order = f.ORDEM ?? `(SELECT NVL(MAX(ORDEM), 0) + 1 FROM TSIEVP WHERE NOMEINSTANCIA = ${name})`;
    const plsql = `DECLARE
  v_config CLOB; v_text VARCHAR2(32767); v_xml SYS.XMLTYPE;
  v_tipo VARCHAR2(2) := '${f.TIPO}'; v_evento NUMBER; v_count NUMBER;
BEGIN
  DBMS_LOB.CREATETEMPORARY(v_config, TRUE);
${clobAppend(f.CONFIG)}
${xmlCheck}
  SELECT COUNT(*) INTO v_count FROM TDDINS WHERE NOMEINSTANCIA = ${name};
  IF v_count <> 1 THEN RAISE_APPLICATION_ERROR(-20011, 'Instancia inexistente ou ambigua.'); END IF;
  LOCK TABLE TSIEVP IN EXCLUSIVE MODE NOWAIT;
  SELECT COUNT(*) INTO v_count FROM TSIEVP WHERE NOMEINSTANCIA = ${name} AND DESCRICAO = ${description};
  IF v_count <> 0 THEN RAISE_APPLICATION_ERROR(-20012, 'Ja existe evento com essa descricao na instancia; confira antes de repetir.'); END IF;
  STP_KEYGEN_TGFNUM('TSIEVP', 1, 'TSIEVP', 'NUEVENTO', 0, v_evento);
  IF v_evento IS NULL OR v_evento <= 0 THEN RAISE_APPLICATION_ERROR(-20013, 'Gerador nativo nao retornou NUEVENTO valido.'); END IF;
  INSERT INTO TSIEVP (NUEVENTO, NOMEINSTANCIA, DESCRICAO, TIPO, CONFIG, ATIVO, RESOURCEID, ORDEM)
  VALUES (v_evento, ${name}, ${description}, '${f.TIPO}', v_config, '${f.ATIVO}', ${expression(f.RESOURCEID ?? null)}, ${order});
${cleanup}
EXCEPTION WHEN OTHERS THEN
${cleanup}
  RAISE;
END;`;
    const lookupSql = `SELECT NUEVENTO FROM TSIEVP WHERE NOMEINSTANCIA = ${name} AND DESCRICAO = ${description} AND TIPO = '${f.TIPO}' AND DBMS_LOB.COMPARE(CONFIG, ${sqlClob(f.CONFIG)}) = 0`;
    return { fields: f, dialect, plsql, lookupSql };
}

export function planEventUpdate(nuEvento, input, expectedEntity, dialect = databaseType()) {
    positiveId(nuEvento, 'nuEvento');
    const f = fields(input);
    if (databaseType(dialect) === 'sqlserver') return { fields: f, dialect, plsql: sqlServerEventUpdate(nuEvento, f, expectedEntity) };
    const configChanged = Object.hasOwn(f, 'CONFIG');
    const validateXml = configChanged || Object.hasOwn(f, 'TIPO') || f.ATIVO === 'S';
    const assignments = Object.entries(f).map(([k, v]) => `${k} = ${k === 'CONFIG' ? 'v_config' : k === 'ORDEM' ? v : expression(v)}`);
    const plsql = `DECLARE
  v_config CLOB; v_text VARCHAR2(32767); v_xml SYS.XMLTYPE; v_tipo VARCHAR2(2); v_inst VARCHAR2(200); v_count NUMBER;
BEGIN
  SELECT CONFIG, TIPO, NOMEINSTANCIA INTO v_config, v_tipo, v_inst FROM TSIEVP WHERE NUEVENTO = ${nuEvento} FOR UPDATE NOWAIT;
${expectedEntity ? `  IF v_inst <> ${textExpression(expectedEntity)} THEN RAISE_APPLICATION_ERROR(-20014, 'Instancia do evento mudou; releia antes de alterar.'); END IF;` : ''}
${f.NOMEINSTANCIA !== undefined ? `  SELECT COUNT(*) INTO v_count FROM TDDINS WHERE NOMEINSTANCIA = ${textExpression(f.NOMEINSTANCIA)};
  IF v_count <> 1 THEN RAISE_APPLICATION_ERROR(-20011, 'Instancia inexistente ou ambigua.'); END IF;` : ''}
${f.TIPO ? `  v_tipo := '${f.TIPO}';` : ''}
${configChanged ? `  DBMS_LOB.CREATETEMPORARY(v_config, TRUE);\n${clobAppend(f.CONFIG)}` : ''}
${validateXml ? xmlCheck : ''}
  UPDATE TSIEVP SET ${assignments.join(', ')} WHERE NUEVENTO = ${nuEvento};
  IF SQL%ROWCOUNT <> 1 THEN RAISE_APPLICATION_ERROR(-20015, 'Evento inexistente; nada alterado.'); END IF;
${cleanup}
EXCEPTION WHEN OTHERS THEN
${cleanup}
  RAISE;
END;`;
    return { fields: f, dialect, plsql };
}

async function rows(sql) {
    const r = await callJson('DbExplorerSP.executeQuery', { sql }, { retrySession: false });
    if (!r.ok || String(r.data?.status) !== '1' || !Array.isArray(r.data?.responseBody?.rows)) throw new Error('Consulta de conferência dos eventos falhou.');
    return r.data.responseBody.rows;
}
const scalar = value => value?.$ ?? value;

export async function resetEventRuntime(names) {
    const entities = [...new Set(names.filter(n => typeof n === 'string' && n.trim()))];
    const reinicioEntidades = await restartEntities(entities);
    let cacheEventos = { confirmado: false, entidades: entities };
    try {
        const config = await activationConfig();
        if (!config) throw new Error('Nenhuma configuração local de ativador habilitada para este perfil/ambiente. Consulte mge_modulo_status_ativador; isso não verifica se o botão/JAR já existe no ERP. restartEntity não confirma limpeza de EntityListenerDelegator.');
        const reply = await invokeActivator(config, 'RESET_EVENTS', { entities });
        const ack = reply.acknowledgements || {};
        const confirmed = reply.completed === true && Array.isArray(reply.expectedNodes) && reply.expectedNodes.length === config.expectedNodes.length
            && config.expectedNodes.every(n => reply.expectedNodes.includes(n) && ack[n]?.node === n && ack[n]?.verified === true
                && Array.isArray(ack[n].entities) && entities.every(entity => ack[n].entities.includes(entity)));
        cacheEventos = { confirmado: confirmed, entidades: entities, resultado: reply };
    } catch (e) { cacheEventos.erro = safeDmexeError(e.message); }
    return { reinicioEntidades, cacheEventos };
}

export function eventWriteResult(data, runtime) {
    const partial = !runtime.reinicioEntidades.concluido || !runtime.cacheEventos.confirmado || !!data.erroConferencia;
    return { ...jsonResult({ ...data, ...runtime, sucessoParcial: partial, validacaoFuncionalConfirmada: false,
        naoRepetirGravacao: true, ...(partial ? { orientacao: 'A gravação via DMEXE foi confirmada. Não repita a criação/edição nem desative eventos antigos com base só no ATIVO do banco. Confira TSIEVP e conclua RESET_EVENTS nos nós; restartEntity sozinho não confirma o cache de eventos.' } : {}) }), ...(partial ? { isError: true } : {}) };
}

export async function createEvent(args) {
    try {
        if (args.ativo !== undefined && typeof args.ativo !== 'boolean') throw new Error('ativo deve ser booleano.');
        const plan = planEventCreate({ NOMEINSTANCIA: args.nomeInstancia, DESCRICAO: args.descricao, TIPO: args.tipo ?? 'SP', CONFIG: args.configXml, ATIVO: args.ativo === false ? 'N' : 'S' });
        return await runGuardedWrite({ args, toolName: 'mge_dd_criar_evento', requestBody: { banco: plan.dialect, via: 'DMEXE', tabela: 'TSIEVP', fields: plan.fields, geradorNuevento: 'STP_KEYGEN_TGFNUM', plsql: plan.plsql, resetEventos: true },
            execute: async () => {
                await executeDmexe(plan.plsql);
                let nuEvento = null, erroConferencia;
                try {
                    const found = await rows(plan.lookupSql);
                    if (found.length !== 1) throw new Error('Não foi possível identificar unicamente o NUEVENTO criado.');
                    nuEvento = Number(scalar(found[0][0])); positiveId(nuEvento, 'NUEVENTO retornado');
                } catch (e) { nuEvento = null; erroConferencia = safeDmexeError(e.message); }
                return eventWriteResult({ via: 'DMEXE', gravadoNoBanco: true, nuEvento, fields: plan.fields, erroConferencia }, await resetEventRuntime([plan.fields.NOMEINSTANCIA]));
            } });
    } catch (e) { return errorResult(`Falha no evento: ${safeDmexeError(e.message)}. Se houve envio, confira TSIEVP pela descrição/instância antes de repetir; resposta perdida não comprova rollback. Sem retry automático.`); }
}

export async function updateEvent(args, nuEvento, input, toolName = 'mge_tela_editar_evento') {
    try {
        const plan = planEventUpdate(nuEvento, input);
        return await runGuardedWrite({ args, toolName, requestBody: { banco: plan.dialect, via: 'DMEXE', tabela: 'TSIEVP', nuEvento, fields: plan.fields, plsql: plan.plsql, resetEventos: true },
            execute: async () => {
                const found = await rows(`SELECT NOMEINSTANCIA, ATIVO FROM TSIEVP WHERE NUEVENTO = ${nuEvento}`);
                if (found.length !== 1 || typeof scalar(found[0][0]) !== 'string' || !scalar(found[0][0]).trim()) throw new Error('Evento inexistente ou sem instância; nenhuma gravação enviada.');
                const previous = { nomeInstancia: scalar(found[0][0]), ativo: scalar(found[0][1]) };
                await executeDmexe(planEventUpdate(nuEvento, input, previous.nomeInstancia).plsql);
                return eventWriteResult({ via: 'DMEXE', gravadoNoBanco: true, nuEvento, antes: previous, fields: plan.fields },
                    await resetEventRuntime([previous.nomeInstancia, input.NOMEINSTANCIA]));
            } });
    } catch (e) { return errorResult(`Falha no evento: ${safeDmexeError(e.message)}. Confira o estado do NUEVENTO ${nuEvento} antes de repetir; sem retry automático.`); }
}
