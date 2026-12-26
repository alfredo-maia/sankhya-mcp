// Sankhya fictício (MCP por stdio) com números fixos, para medir a conversa sem tocar em ERP nenhum.
import { readFileSync } from 'node:fs'; import readline from 'node:readline';
const tools = JSON.parse(readFileSync(new URL('./tools.json', import.meta.url)));
const G = { emp: [['1', 'Empresa 1', 14, 8719.10], ['10', 'Empresa 10', 20, 8534.93], ['20', 'Empresa 20', 19, 3961.52]],
  vend: [['7', 'ALESSANDRO', 11, 6880.96], ['3', 'MAURICIO', 2, 6099.68], ['5', 'PATRICIA', 14, 4337.43], ['9', 'ROSI', 26, 3897.48]],
  prod: [['624', 'ASFALTO PRONTO SC 25KG', 2, 4289.48, 226], ['20', 'ACIII FLEX CINZA 20KG', 9, 1423.64, 130], ['40', 'ESPACADOR 40MM', 3, 35, 70]],
  grupo: [['1', 'MANTA A QUENTE', 40, 57970], ['2', 'ACRILICO', 61, 45804.83], ['3', 'AC III', 55, 30694.06]],
  dia: [['21/12/2026', '21/12/2026', 215, 187262.49], ['22/12/2026', '22/12/2026', 192, 176170.26], ['23/12/2026', '23/12/2026', 163, 86836.46], ['24/12/2026', '24/12/2026', 53, 21215.55]] };
let link = 0;
function chama(n, a) {
  const t = JSON.stringify(a); const ag = JSON.stringify([a.agruparPor, a.evolucaoPor, a.agrupar]) ?? '';
  if (n === 'sankhya_receitas_listar') return { itens: [] };
  if (/find|load/.test(n)) { if (/Parceiro/i.test(t)) return { entidade: 'Parceiro', completo: true, quantidade: 3, linhas: [{ CODPARC: 101, NOMEPARC: 'DANIEL MARCELINO PIRES' }, { CODPARC: 102, NOMEPARC: 'DANIEL SOUZA COSTA' }, { CODPARC: 103, NOMEPARC: 'DANIELA FERREIRA ME' }] }; return { entidade: 'CabecalhoNota', completo: true, quantidade: 1, linhas: [{ NUNOTA: 1331467, NUMNOTA: 122062, DTNEG: '16/01/2024', VLRNOTA: 48.9, CODEMP: 10, STATUSNOTA: 'L' }] }; }
  if (/\bSELECT\b/i.test(a.criteriaExpression ?? '')) throw new Error('RECUSADO: pelo WhatsApp o filtro não pode ter subconsulta, comando SQL ou comentário. Use só condições simples sobre os campos da entidade.');
  // como no Sankhya: item não tem os campos da nota; chega neles pela ligação CabecalhoNota
  if (a.rootEntity === 'ItemNota' && /this\.(?:DTNEG|TIPMOV|CODVEND|STATUSNOTA|DTFATUR)\b/i.test(a.criteriaExpression ?? '')) throw new Error('Resumo não concluído: O Sankhya recusou o filtro: campo inexistente na entidade ItemNota.');
  if (/CUSTO|MARGEM|LUCRO|CUSREP/i.test(t)) throw new Error('Sem acesso: o usuário não tem acesso a custo de produtos neste canal.');
  const semana = /21\/12/.test(t); const k = /DTNEG|DTFATUR|DTENTSAI/.test(ag) || a.evolucaoPor ? 'dia' : /GRUPO/i.test(ag) ? 'grupo' : /PROD/i.test(ag) ? 'prod' : /VEND/i.test(ag) ? 'vend' : /EMP/i.test(ag) ? 'emp' : null;
  const total = semana ? 471484.76 : 21215.55; const reg = semana ? 623 : 53;
  const r = { completo: true, registrosLidos: reg, total: { registros: reg, soma: total }, ...(k ? { grupos: G[k].map(([c, nome, registros, soma, qtd]) => ({ codigo: c, nome, registros, soma: semana && k === 'vend' ? soma * 20 : soma, ...(qtd ? { quantidade: qtd } : {}) })) } : {}) };
  if (n === 'mge_relatorio_gerar') return { ok: true, formato: a.formato ?? 'imagem', arquivos: [`https://sankhya.exemplo/arquivos/${'abcdefghijklmnopqrstuvwxyzabcdef'.slice(0, 31)}${'abcdefghij'[link++ % 10]}`], resumo: r };
  return r;
}
readline.createInterface({ input: process.stdin }).on('line', (l) => { let m; try { m = JSON.parse(l); } catch { return; } if (m.id === undefined) return; const ok = (result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: m.id, result })}\n`);
  if (m.method === 'initialize') return ok({ protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'sankhya', version: '1' } }); if (m.method === 'tools/list') return ok({ tools });
  if (m.method === 'tools/call') { try { return ok({ content: [{ type: 'text', text: JSON.stringify(chama(m.params.name, m.params.arguments ?? {})) }] }); } catch (e) { return ok({ isError: true, content: [{ type: 'text', text: e.message }] }); } } ok({}); });
