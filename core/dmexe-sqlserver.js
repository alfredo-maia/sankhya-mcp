import { sqlServerText as text } from './database.js';

const fail = (condition, number, message) => `IF ${condition} BEGIN; THROW ${number}, N'${message}', 1; END;`;
const inst = name => `${fail(`(SELECT COUNT(*) FROM TDDINS WHERE NOMEINSTANCIA = ${text(name)}) <> 1`, 50011, 'Instancia inexistente ou ambigua.')}`;
const exactConfig = xml => `CONVERT(varbinary(max), CONVERT(nvarchar(max), CONFIG)) = CONVERT(varbinary(max), ${text(xml)})`;
const checkModule = root => `SET @v_modulo = @v_xml.value('(/${root}/javaCall/@codModulo)[1]', 'bigint');
${fail('@v_modulo IS NULL OR @v_modulo <= 0 OR (SELECT COUNT(*) FROM TSIMOD WHERE CODMODULO = @v_modulo) <> 1', 50016, 'Modulo Java inexistente.')}`;
const eventXml = `SET @v_xml = CONVERT(xml, @v_config);
IF @v_xml IS NULL BEGIN; THROW 50010, N'CONFIG ausente.', 1; END;
IF @v_tipo = 'RJ'
BEGIN
  ${fail(`@v_xml.exist('/eventConfig/javaCall[@codModulo and normalize-space(@className)!=""]') <> 1 OR (@v_xml.exist('/eventConfig/dbCall') = 1 OR @v_xml.exist('/eventConfig/javaCall[2]') = 1)`, 50010, 'CONFIG RJ deve conter um javaCall com codModulo/className.')}
  ${checkModule('eventConfig')}
END
ELSE
BEGIN
  ${fail(`@v_tipo <> 'SP' OR @v_xml.exist('/eventConfig/dbCall[normalize-space(@name)!=""]') <> 1 OR (@v_xml.exist('/eventConfig/javaCall') = 1 OR @v_xml.exist('/eventConfig/dbCall[2]') = 1)`, 50010, 'CONFIG SP deve conter um dbCall com name.')}
END;`;

function creation(table, key, f, xmlCheck, extraColumns, extraValues) {
    const name = text(f.NOMEINSTANCIA), description = text(f.DESCRICAO);
    const order = f.ORDEM ?? `(SELECT ISNULL(MAX(ORDEM), 0) + 1 FROM ${table} WHERE NOMEINSTANCIA = ${name})`;
    const plsql = `DECLARE @v_config nvarchar(max) = ${text(f.CONFIG)}, @v_xml xml, @v_count bigint,
  @v_id numeric(38,0), @v_modulo numeric(38,0), @v_tipo varchar(2) = '${f.TIPO}';
${xmlCheck}
${inst(f.NOMEINSTANCIA)}
SELECT @v_count = COUNT_BIG(*) FROM ${table} WITH (UPDLOCK, HOLDLOCK, NOWAIT);
${fail(`EXISTS (SELECT 1 FROM ${table} WHERE NOMEINSTANCIA = ${name} AND DESCRICAO = ${description})`, 50012, 'Descricao ja existente na instancia; confira antes de repetir.')}
EXEC STP_KEYGEN_TGFNUM '${table}', 1, '${table}', '${key}', 0, @v_id OUTPUT;
${fail('@v_id IS NULL OR @v_id <= 0', 50013, 'Gerador nativo nao retornou chave valida.')}
INSERT INTO ${table} (${key}, NOMEINSTANCIA, DESCRICAO, TIPO, CONFIG, ${extraColumns}, ORDEM)
VALUES (@v_id, ${name}, ${description}, '${f.TIPO}', @v_config, ${extraValues}, ${order});`;
    return { plsql, lookupSql: `SELECT ${key} FROM ${table} WHERE NOMEINSTANCIA = ${name} AND DESCRICAO = ${description} AND TIPO = '${f.TIPO}' AND ${exactConfig(f.CONFIG)}` };
}

export function sqlServerButtonCreate(f) {
    const required = { RJ: 'javaCall[@codModulo and normalize-space(@className)!="" and normalize-space(@entityName)!=""]',
        SP: 'dbCall[normalize-space(@name)!=""]', SC: 'runScript', LC: 'laucher[normalize-space(@resourceID)!=""]' }[f.TIPO];
    const checks = `SET @v_xml = CONVERT(xml, @v_config);
${fail(`@v_xml IS NULL OR @v_xml.exist('/actionConfig/${required}') <> 1 OR @v_xml.exist('/actionConfig/*[self::javaCall or self::dbCall or self::runScript or self::laucher][2]') = 1`, 50020, 'CONFIG nao corresponde ao TIPO do botao ou possui chamadas ambiguas.')}
${f.TIPO === 'RJ' ? `${checkModule('actionConfig')}
${fail(`@v_xml.value('(/actionConfig/javaCall/@entityName)[1]', 'nvarchar(200)') <> ${text(f.NOMEINSTANCIA)}`, 50022, 'entityName difere da instancia do botao.')}` : ''}`;
    const plan = creation('TSIBTA', 'IDBTNACAO', f, checks, 'CONTROLAACESSO', `'${f.CONTROLAACESSO}'`);
    plan.lookupSql += ` AND CONTROLAACESSO = '${f.CONTROLAACESSO}'`;
    return plan;
}

export function sqlServerEventCreate(f) {
    return creation('TSIEVP', 'NUEVENTO', f, eventXml, 'ATIVO, RESOURCEID', `'${f.ATIVO}', ${f.RESOURCEID == null ? 'NULL' : text(f.RESOURCEID)}`);
}

const value = (k, v) => v === null ? 'NULL' : ['ORDEM', 'CODMODULO'].includes(k) ? v : text(v);
export function sqlServerEventUpdate(id, f, expectedEntity) {
    const validate = Object.hasOwn(f, 'CONFIG') || Object.hasOwn(f, 'TIPO') || f.ATIVO === 'S';
    return `DECLARE @v_config nvarchar(max), @v_tipo varchar(2), @v_inst nvarchar(200), @v_xml xml, @v_modulo numeric(38,0);
SELECT @v_config = CONVERT(nvarchar(max), CONFIG), @v_tipo = TIPO, @v_inst = NOMEINSTANCIA
FROM TSIEVP WITH (UPDLOCK, HOLDLOCK, NOWAIT) WHERE NUEVENTO = ${id};
${fail('@@ROWCOUNT <> 1', 50015, 'Evento inexistente; nada alterado.')}
${expectedEntity ? fail(`@v_inst <> ${text(expectedEntity)}`, 50014, 'Instancia mudou; releia antes de alterar.') : ''}
${Object.hasOwn(f, 'NOMEINSTANCIA') ? inst(f.NOMEINSTANCIA) : ''}
${f.TIPO ? `SET @v_tipo = '${f.TIPO}';` : ''}
${Object.hasOwn(f, 'CONFIG') ? `SET @v_config = ${text(f.CONFIG)};` : ''}
${validate ? eventXml : ''}
UPDATE TSIEVP SET ${Object.entries(f).map(([k,v]) => `${k} = ${k === 'CONFIG' ? '@v_config' : value(k,v)}`).join(', ')} WHERE NUEVENTO = ${id};
${fail('@@ROWCOUNT <> 1', 50015, 'Evento inexistente; nada alterado.')}`;
}

export function sqlServerButtonUpdate(id, f) {
    return `UPDATE TSIBTA SET ${Object.entries(f).map(([k,v]) => `${k} = ${value(k,v)}`).join(', ')} WHERE IDBTNACAO = ${id};
${fail('@@ROWCOUNT <> 1', 50001, 'Botao inexistente; nada alterado.')}`;
}

export function sqlServerJarWrite(bytes, {fileName, codModulo, codJar}) {
    const chunks = [];
    for (let offset = 0; offset < bytes.length; offset += 6000) chunks.push(`SET @v_arquivo = @v_arquivo + 0x${bytes.subarray(offset, offset+6000).toString('hex')};`);
    return `DECLARE @v_arquivo varbinary(max) = 0x, @v_modulo numeric(38,0), @v_tamanho bigint;
SELECT @v_modulo = CODMODULO FROM TSIMOD WITH (UPDLOCK, HOLDLOCK, NOWAIT) WHERE CODMODULO = ${codModulo};
${fail('@@ROWCOUNT <> 1', 50002, 'Modulo inexistente.')}
${chunks.join('\n')}
${fail(`DATALENGTH(@v_arquivo) <> ${bytes.length}`, 50002, 'Tamanho do JAR divergente.')}
UPDATE TSIJAR SET DESCRICAO = ${text(fileName)}, ARQUIVO = @v_arquivo WHERE CODMODULO = ${codModulo} AND CODJAR = ${codJar};
IF @@ROWCOUNT = 0 INSERT INTO TSIJAR (CODMODULO, CODJAR, DESCRICAO, ARQUIVO) VALUES (${codModulo}, ${codJar}, ${text(fileName)}, @v_arquivo);
SELECT @v_tamanho = DATALENGTH(ARQUIVO) FROM TSIJAR WHERE CODMODULO = ${codModulo} AND CODJAR = ${codJar};
${fail(`@v_tamanho IS NULL OR @v_tamanho <> ${bytes.length}`, 50003, 'Binario gravado com tamanho divergente.')}`;
}

export function sqlServerModuleEntities(code) {
    // CONVERT (sem TRY) torna XML legado inválido uma falha explícita da descoberta.
    // Nenhum vínculo deve ser omitido silenciosamente depois de gravar um JAR.
    return `SELECT DISTINCT NOMEINSTANCIA FROM (
SELECT B.NOMEINSTANCIA FROM TSIBTA B CROSS APPLY (SELECT CONVERT(xml, CONVERT(nvarchar(max), B.CONFIG)) AS doc) X
WHERE B.CODMODULO = ${code} OR X.doc.exist('/*/javaCall[@codModulo = ${code}]') = 1
UNION ALL
SELECT E.NOMEINSTANCIA FROM TSIEVP E CROSS APPLY (SELECT CONVERT(xml, CONVERT(nvarchar(max), E.CONFIG)) AS doc) X
WHERE X.doc.exist('/*/javaCall[@codModulo = ${code}]') = 1
) V WHERE NOMEINSTANCIA IS NOT NULL ORDER BY NOMEINSTANCIA`;
}
