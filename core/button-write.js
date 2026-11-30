import { databaseType } from './database.js';
import { sqlServerButtonCreate } from './dmexe-sqlserver.js';
import { assertButtonConfigEntity } from './button-config.js';
import { textExpression, clobAppend, clobChunks, positiveId, executeDmexe, safeDmexeError } from './dmexe.js';
import { callJson, errorResult, jsonResult, runGuardedWrite } from './http.js';
import { restartEntities } from './entity-restart.js';

export function planButtonCreate(args, dialect = databaseType()) {
    for (const key of ['nomeInstancia', 'descricao']) {
        if (typeof args[key] !== 'string' || !args[key].trim()) throw new Error(`Informe ${key}.`);
        textExpression(args[key]);
    }
    if (args.controlaAcesso !== undefined && typeof args.controlaAcesso !== 'boolean') throw new Error('controlaAcesso deve ser booleano.');
    const type = args.tipo ?? 'SP';
    if (!['RJ', 'SC', 'SP', 'LC'].includes(type)) throw new Error('TIPO deve ser RJ, SC, SP ou LC.');
    const xml = args.actionConfigXml;
    if (typeof xml !== 'string' || !/^\s*<actionConfig\b/.test(xml) || /<!\s*(DOCTYPE|ENTITY)\b/i.test(xml)) {
        throw new Error('actionConfigXml deve ser XML cru <actionConfig>, sem DTD/entidades externas.');
    }
    clobChunks(xml).forEach(textExpression);
    assertButtonConfigEntity(xml, type, args.nomeInstancia);
    const fields = { NOMEINSTANCIA: args.nomeInstancia, DESCRICAO: args.descricao, TIPO: type,
        CONFIG: xml, CONTROLAACESSO: args.controlaAcesso === false ? 'N' : 'S' };
    if (databaseType(dialect) === 'sqlserver') return { fields, dialect, ...sqlServerButtonCreate(fields) };
    const name = textExpression(args.nomeInstancia), description = textExpression(args.descricao);
    const required = { RJ: 'javaCall[@codModulo and normalize-space(@className)!="" and normalize-space(@entityName)!=""]',
        SP: 'dbCall[normalize-space(@name)!="" and normalize-space(@rootEntity)!=""]', SC: 'runScript[normalize-space(@entityName)!=""]', LC: 'laucher[normalize-space(@resourceID)!=""]' }[type];
    const cleanup = '  IF DBMS_LOB.ISTEMPORARY(v_config) = 1 THEN DBMS_LOB.FREETEMPORARY(v_config); END IF;';
    const plsql = `DECLARE
  v_config CLOB; v_text VARCHAR2(32767); v_xml SYS.XMLTYPE;
  v_botao NUMBER; v_count NUMBER; v_modulo NUMBER; v_entity VARCHAR2(200);
BEGIN
  DBMS_LOB.CREATETEMPORARY(v_config, TRUE);
${clobAppend(xml)}
  v_xml := SYS.XMLTYPE(v_config);
  IF v_xml.EXISTSNODE('/actionConfig/${required}') <> 1 OR v_xml.EXISTSNODE('/actionConfig/*[self::javaCall or self::dbCall or self::runScript or self::laucher][2]') = 1 THEN
    RAISE_APPLICATION_ERROR(-20020, 'CONFIG nao corresponde ao TIPO do botao ou possui chamadas ambiguas.');
  END IF;
${type === 'RJ' ? `  SELECT X.codModulo, X.entityName INTO v_modulo, v_entity
  FROM XMLTABLE('/actionConfig/javaCall' PASSING v_xml
    COLUMNS codModulo NUMBER PATH '@codModulo', entityName VARCHAR2(200) PATH '@entityName') X;
  SELECT COUNT(*) INTO v_count FROM TSIMOD WHERE CODMODULO = v_modulo;
  IF v_count <> 1 THEN RAISE_APPLICATION_ERROR(-20021, 'Modulo Java inexistente.'); END IF;
  IF v_entity IS NULL OR v_entity <> ${name} THEN
    RAISE_APPLICATION_ERROR(-20022, 'entityName do javaCall difere da instancia do botao.');
  END IF;` : ''}
  SELECT COUNT(*) INTO v_count FROM TDDINS WHERE NOMEINSTANCIA = ${name};
  IF v_count <> 1 THEN RAISE_APPLICATION_ERROR(-20023, 'Instancia inexistente ou ambigua.'); END IF;
  LOCK TABLE TSIBTA IN EXCLUSIVE MODE NOWAIT;
  SELECT COUNT(*) INTO v_count FROM TSIBTA WHERE NOMEINSTANCIA = ${name} AND DESCRICAO = ${description};
  IF v_count <> 0 THEN RAISE_APPLICATION_ERROR(-20024, 'Ja existe botao com essa descricao na instancia; confira antes de repetir.'); END IF;
  STP_KEYGEN_TGFNUM('TSIBTA', 1, 'TSIBTA', 'IDBTNACAO', 0, v_botao);
  IF v_botao IS NULL OR v_botao <= 0 THEN RAISE_APPLICATION_ERROR(-20025, 'Gerador nativo nao retornou IDBTNACAO valido.'); END IF;
  INSERT INTO TSIBTA (IDBTNACAO, NOMEINSTANCIA, DESCRICAO, TIPO, CONFIG, CONTROLAACESSO, ORDEM)
  VALUES (v_botao, ${name}, ${description}, '${type}', v_config, '${fields.CONTROLAACESSO}',
    (SELECT NVL(MAX(ORDEM), 0) + 1 FROM TSIBTA WHERE NOMEINSTANCIA = ${name}));
${cleanup}
EXCEPTION WHEN OTHERS THEN
${cleanup}
  RAISE;
END;`;
    const sqlClob = clobChunks(xml).map(chunk => `TO_CLOB(${textExpression(chunk)})`).join(' || ');
    const lookupSql = `SELECT IDBTNACAO FROM TSIBTA WHERE NOMEINSTANCIA = ${name} AND DESCRICAO = ${description} AND TIPO = '${type}' AND CONTROLAACESSO = '${fields.CONTROLAACESSO}' AND DBMS_LOB.COMPARE(CONFIG, ${sqlClob}) = 0`;
    return { fields, dialect, plsql, lookupSql };
}

export async function createButton(args) {
    let sent = false, confirmed = false;
    try {
        const plan = planButtonCreate(args);
        return await runGuardedWrite({ args, toolName: 'mge_dd_criar_botao',
            requestBody: { banco: plan.dialect, via: 'DMEXE', rootEntity: 'DMEXE', tabela: 'TSIBTA', fields: plan.fields,
                geradorIdBtnAcao: 'STP_KEYGEN_TGFNUM', plsql: plan.plsql,
                reinicioEntidades: { automatico: true, entidades: [plan.fields.NOMEINSTANCIA] } },
            execute: async () => {
                try { sent = true; await executeDmexe(plan.plsql); confirmed = true; }
                catch (e) {
                    return { ...jsonResult({ via: 'DMEXE', gravadoNoBanco: null, idBtnAcao: null, naoRepetirGravacao: true,
                        erro: safeDmexeError(e.message), validacaoFuncionalConfirmada: false,
                        orientacao: 'Confira TSIBTA pela descricao/instancia antes de qualquer nova tentativa. Sem retry ou fallback para gravar BotaoAcao pelo servico nativo.' }), isError: true };
                }
                let idBtnAcao = null, erroConferencia;
                try {
                    const found = await callJson('DbExplorerSP.executeQuery', { sql: plan.lookupSql }, { retrySession: false });
                    const rows = found.data?.responseBody?.rows;
                    if (!found.ok || String(found.data?.status) !== '1' || !Array.isArray(rows) || rows.length !== 1) throw new Error('Nao foi possivel conferir unicamente o botao criado.');
                    const value = rows[0][0]; idBtnAcao = Number(value?.$ ?? value); positiveId(idBtnAcao, 'IDBTNACAO retornado');
                } catch (e) { idBtnAcao = null; erroConferencia = safeDmexeError(e.message); }
                const reinicioEntidades = await restartEntities([plan.fields.NOMEINSTANCIA]);
                const partial = !!erroConferencia || !reinicioEntidades.concluido;
                return { ...jsonResult({ via: 'DMEXE', gravadoNoBanco: true, idBtnAcao, fields: plan.fields, erroConferencia,
                    reinicioEntidades, sucessoParcial: partial, naoRepetirGravacao: true, validacaoFuncionalConfirmada: false,
                    orientacao: 'Botao gravado; nao repita a criacao. Confira a chave, a exibicao na tela e o teste funcional. Reiniciar metadados nao executa a rotina do botao.' }), ...(partial ? { isError: true } : {}) };
            } });
    } catch (e) {
        if (sent) return { ...jsonResult({ via: 'DMEXE', gravadoNoBanco: confirmed ? true : null,
            naoRepetirGravacao: true, validacaoFuncionalConfirmada: false, erro: safeDmexeError(e.message),
            orientacao: 'Confira TSIBTA e a recarga antes de qualquer nova tentativa. Nenhuma escrita foi repetida.' }), isError: true };
        return errorResult(`Falha ao preparar botao: ${safeDmexeError(e.message)}. Nenhuma gravacao enviada.`);
    }
}
