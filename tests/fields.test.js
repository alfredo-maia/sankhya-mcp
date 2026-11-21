import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const dir=mkdtempSync(path.join(tmpdir(),'sankhya-fields-'));
Object.assign(process.env,{INFISICAL_CLIENT_ID:'',INFISICAL_CLIENT_SECRET:'',SANKHYA_TARGET:'SOCIAL',SANKHYA_DB_TYPE:'oracle',
SANKHYA_MGE_PASS:'test-only',SANKHYA_ALLOW_WRITE:'true',SANKHYA_BASE_URL:'http://127.0.0.1:9',
SANKHYA_COOKIES_PATH:path.join(dir,'cookies.json'),SANKHYA_LOG_PATH:path.join(dir,'audit.log')});
try {
 const {planFieldSize,fieldWriteResult}=await import('../core/field-plan.js');
 const {default:dd}=await import('../tools/dicionario-dados.js');
 const {default:telas}=await import('../tools/construtor-telas.js');
 const {buildMetadataXml}=await import('../core/construtor-telas.js');
 const {setCachedSession}=await import('../core/session.js');
 const {default:axios}=await import('axios');
 const tool=name=>[...dd,...telas].find(t=>t.definition.name===name).handler;
 const args={nomeTabela:'AD_LOGTESTE',nomeCampo:'MENSAGEM',descricao:'Mensagem',tipoCampo:'S',tamanho:4000};
 const table={nomeTabela:'AD_LOGTESTE',descricao:'Log teste',chavePrimaria:['CODIGO'],campos:[{nome:'CODIGO',descricao:'Código',tipo:'I'},{nome:'MENSAGEM',descricao:'Mensagem',tipo:'S',tamanho:4000}]};
 assert.throws(()=>planFieldSize({tipo:'S',tamanho:4000}),/capacidade física de 100/);
 assert.equal(planFieldSize({tipo:'S',apresentacao:'T',tamanho:4000}).capacidadeFisica,4000);
 assert.throws(()=>planFieldSize({tipo:'S',apresentacao:'O',tamanho:100}),/capacidade física de 10/);
 for(const tamanho of [0,-1,1.5,'4000',NaN])assert.throws(()=>planFieldSize({tipo:'S',tamanho}));
 // Registrar uma coluna física existente não deve ser confundido com criá-la.
 assert.ok(buildMetadataXml(table).includes('size="4000"'));
 const original=axios.post;let calls=[];let response;
 axios.post=async(url,body)=>{calls.push({url:String(url),body});return{data:response};};
 try {
  const invalid=await tool('mge_dd_criar_campo')({...args,confirm:true});assert.equal(invalid.isError,true);assert.equal(calls.length,0);
  assert.equal((await tool('mge_tela_criar_tabela')({...table,confirm:true})).isError,true);assert.equal(calls.length,0);
  const dry=JSON.parse((await tool('mge_dd_criar_campo')({...args,tipoApresentacao:'T'})).content[0].text);
  assert.equal(dry.dryRun,true);assert.equal(dry.wouldSend.colunaPlanejada.capacidadeFisica,4000);assert.equal(calls.length,0);
  const tableDry=JSON.parse((await tool('mge_tela_criar_tabela')({...table,campos:table.campos.map(c=>c.nome==='MENSAGEM'?{...c,apresentacao:'T'}:c)})).content[0].text);
  assert.equal(tableDry.wouldSend.colunasPlanejadas[1].capacidadeFisica,4000);assert.equal(calls.length,0);
  setCachedSession({jsessionid:'test-only',obtainedAt:Date.now()});
  for(const xml of [
   `<serviceResponse status="0"><statusMessage><![CDATA[${Buffer.from('Erro interno. Não autorizado.','latin1').toString('base64')}]]></statusMessage></serviceResponse>`,
   '<serviceResponse status="3"><statusMessage>Sessão expirada</statusMessage></serviceResponse>',
   '<serviceResponse><statusMessage>Resposta incompleta</statusMessage></serviceResponse>'
  ]) {
   for(const [name,input] of [['mge_dd_criar_campo',{...args,tipoApresentacao:'T'}],['mge_dd_editar_campo',{nuCampo:123,campos:{DESCRCAMPO:'Mensagem'}}]]) {
    calls=[];response=xml;const refused=await tool(name)({...input,confirm:true});assert.equal(refused.isError,true);
    const data=JSON.parse(refused.content[0].text);assert.equal(data.naoRepetirGravacao,true);assert.equal(data.gravadoNoBanco,null);
    assert.equal(calls.length,1,'recusa não pode causar login, outra escrita ou fallback');assert.ok(calls[0].url.includes('CRUDServiceProvider.saveRecord'));
    if(xml.includes('status="0"'))assert.equal(data.erro,'Erro interno. Não autorizado.');
   }
  }
  calls=[];response='<serviceResponse status="1"/>';
  assert.ok(!(await tool('mge_dd_criar_campo')({...args,tipoApresentacao:'T',confirm:true})).isError);assert.equal(calls.length,1);
  assert.equal(fieldWriteResult({status:'0',statusMessage:{$:Buffer.from('Não autorizado.').toString('base64')}}).isError,true);
  assert.ok(!fieldWriteResult({status:'1'}).isError);
 } finally {axios.post=original;}
 const client=new Client({name:'field-validation-test',version:'1'});
 try {
  await client.connect(new StdioClientTransport({command:process.execPath,args:['index.js'],env:{...process.env},stderr:'pipe'}));
  const invalid=await client.callTool({name:'mge_dd_criar_campo',arguments:{...args,tipoApresentacao:'P',confirm:false}});
  assert.equal(invalid.isError,true,'a política central deve encaminhar o dry-run à validação específica');
  const valid=await client.callTool({name:'mge_dd_criar_campo',arguments:{...args,tipoApresentacao:'T',confirm:false}});
  assert.ok(!valid.isError,JSON.stringify(valid));
  const dry=JSON.parse(valid.content[0].text);assert.equal(dry.dryRun,true);assert.equal(dry.wouldSend.colunaPlanejada.capacidadeFisica,4000);
 } finally {await client.close();}
 console.log('OK: tamanho físico previsto, 4000/P recusado antes de HTTP, 4000/T aceito, recusa Campo sinalizada sem retry/login/fallback; validação pelo protocolo MCP. Sem ERP real.');
} finally {rmSync(dir,{recursive:true,force:true});}
