import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const dir = mkdtempSync(path.join(tmpdir(), 'dmexe-dialects-'));
Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'SOCIAL',
    SANKHYA_DB_TYPE: 'oracle', SANKHYA_MGE_PASS: 'test-only', SANKHYA_ALLOW_WRITE: 'true',
    SANKHYA_BASE_URL: 'http://127.0.0.1:9', SANKHYA_LOG_PATH: path.join(dir,'audit.log'),
    SANKHYA_COOKIES_PATH: path.join(dir,'cookies.json'), SANKHYA_MODULE_ACTIVATION_CONFIG: path.join(dir,'none.json') });
try {
    const { databaseType, sqlServerText } = await import('../core/database.js');
    const { planButtonCreate, createButton } = await import('../core/button-write.js');
    const { planEventCreate, planEventUpdate, createEvent } = await import('../core/event-write.js');
    const { buildButtonUpdate, buildJarWrite } = await import('../core/dmexe.js');
    const { moduleEntitiesSql } = await import('../core/entity-restart.js');
    const { resolveAgentProfile, agentProfiles } = await import('../agent-profiles.js');
    const { default: uploads } = await import('../tools/modulo-java.js');
    const { default: axios } = await import('axios');
    const args = { nomeInstancia: 'Produto', descricao: "Ação d'água 😀", tipo: 'RJ',
        actionConfigXml: '<actionConfig><javaCall codModulo="42" className="br.exemplo.Botao" entityName="Produto"/></actionConfig>' };
    const event = { NOMEINSTANCIA: 'Produto', DESCRICAO: args.descricao, TIPO: 'RJ', ATIVO: 'N',
        CONFIG: '<eventConfig><javaCall codModulo="42" className="br.exemplo.Evento"/></eventConfig>' };
    for (const d of ['oracle','sqlserver']) {
        const button = planButtonCreate(args, d);
        const create = planEventCreate(event, d);
        const edit = planEventUpdate(123, { ATIVO:'S', CONFIG:event.CONFIG }, 'Produto', d);
        const binary = Buffer.alloc(15001); for (let i=0;i<binary.length;i++) binary[i]=i%256;
        const jar = buildJarWrite(binary,{fileName:"ação d'água.jar",codModulo:42,codJar:1},d);
        const update = buildButtonUpdate(12,{CONFIG:args.actionConfigXml,DESCRICAO:args.descricao,ORDEM:0},d);
        const discovery = moduleEntitiesSql(42,d);
        for (const sql of [button.plsql, create.plsql, edit.plsql, jar, update]) {
            assert.doesNotMatch(sql, /\bEXTRACTVALUE\b|\bCOMMIT\b|MAX\((?:NUEVENTO|IDBTNACAO)\)/i);
            if (d==='oracle') assert.doesNotMatch(sql, /THROW |UPDLOCK|nvarchar|@v_/i);
            else assert.doesNotMatch(sql, /DBMS_|UTL_|HEXTORAW|SYS.XMLTYPE|FOR UPDATE|NVL\(/i);
        }
        assert.equal(button.dialect,d); assert.equal(create.dialect,d); assert.equal(edit.dialect,d);
        if(d==='oracle') {
            assert.match(button.plsql,/XMLTABLE\('\/actionConfig\/javaCall'/);
            assert.match(button.plsql,/IF v_entity IS NULL OR v_entity <>/);
            assert.match(create.plsql,/XMLTABLE\('\/eventConfig\/javaCall'/);
            assert.match(edit.plsql,/XMLTABLE/);
        } else {
            assert.match(button.plsql,/EXEC STP_KEYGEN_TGFNUM 'TSIBTA', 1, 'TSIBTA', 'IDBTNACAO', 0, @v_id OUTPUT/);
            assert.match(create.plsql,/EXEC STP_KEYGEN_TGFNUM 'TSIEVP'/);
            assert.match(edit.plsql,/FROM TSIEVP WITH \(UPDLOCK, HOLDLOCK, NOWAIT\) WHERE NUEVENTO = 123/);
            assert.doesNotMatch(planEventUpdate(123,{ATIVO:'N'},undefined,d).plsql,/CONVERT\(xml/);
            assert.match(discovery,/X.doc.exist\('\/\*\/javaCall\[@codModulo = 42\]'\)/);
            assert.match(button.lookupSql,/CONVERT\(varbinary\(max\), CONVERT\(nvarchar\(max\), CONFIG\)\)/);
            const reconstructed = Buffer.concat([...jar.matchAll(/SET @v_arquivo = @v_arquivo \+ 0x([a-f0-9]+);/g)].map(m=>Buffer.from(m[1],'hex')));
            assert.deepEqual(reconstructed,binary);
            assert.match(jar,/DATALENGTH\(ARQUIVO\)/);
        }
    }
    const unicode = "ação '; DROP TABLE TSIBTA; -- 😀\n".repeat(400);
    const literal = sqlServerText(unicode);
    assert.doesNotMatch(literal,/DROP TABLE/);
    assert.equal(Buffer.concat([...literal.matchAll(/0x([a-f0-9]+)/g)].map(m=>Buffer.from(m[1],'hex'))).toString('utf16le'),unicode);
    assert.throws(()=>databaseType('postgresql'));
    const name='sankhya-social-producao-interno', p=agentProfiles[name];
    const headers = { 'X-Sankhya-Url':p.url,'X-Sankhya-User':p.user,'X-Sankhya-Agent':'605a370b-ac7f-41a5-90e2-cdecf8fc1d61',
        'X-Sankhya-Password':Buffer.from('test-only').toString('base64'),'X-Sankhya-Allow-Write':'true' };
    process.env.SANKHYA_DB_TYPE='sqlserver';
    const access=()=>resolveAgentProfile({query:{profile:name},header:k=>headers[k]});
    assert.equal(access().env.SANKHYA_DB_TYPE,'oracle','o gateway não herda o banco de outro cliente');
    const saved=p.databaseType;
    try { delete p.databaseType; assert.equal(access().env.SANKHYA_DB_TYPE,''); }
    finally { p.databaseType=saved; }
    let calls=0; const original=axios.post; axios.post=async()=>{calls++;throw new Error('HTTP inesperado');};
    try {
        for(const d of ['oracle','sqlserver']) {
            process.env.SANKHYA_DB_TYPE=d;
            for(const result of [await createButton(args), await createEvent({nomeInstancia:'Produto',descricao:'Evento',tipo:'RJ',configXml:event.CONFIG,ativo:false}),
                await uploads[0].handler({codModulo:42,codJar:1,nomeArquivo:'test.jar',conteudoBase64:'YWJj'})]) {
                assert.ok(!result.isError,JSON.stringify(result));
                const dry=JSON.parse(result.content[0].text);assert.equal(dry.dryRun,true);assert.equal(dry.wouldSend.banco,d);
            }
        }
        delete process.env.SANKHYA_DB_TYPE;
        assert.throws(()=>planButtonCreate(args),/Banco não configurado/);
        assert.equal((await createButton({...args,confirm:true})).isError,true);
        assert.equal((await uploads[0].handler({codModulo:42,codJar:1,nomeArquivo:'x.jar',conteudoBase64:'YWJj',confirm:true})).isError,true);
        assert.equal(calls,0,'banco ausente e dry-run não podem enviar escrita nem login');
    } finally {axios.post=original;}
    console.log('OK: Oracle/SQL Server dispatch, XML regression, binary/Unicode reconstruction, unknown database blocks before HTTP, profile isolation and dry-runs. No real database execution.');
} finally { rmSync(dir,{recursive:true,force:true}); }
