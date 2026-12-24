// Perguntas reais de 24/12/2026 na IA real, com o ERP fictício.
// uso: node rodar.mjs <rótulo> <pasta src do whatsapp> <vezes> [A|B|C] > saida.json
import { tmpdir } from 'node:os';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
const [, , rotulo, src, vezes, somente] = process.argv; const { runClaude, claudeArgs, replyTextOf } = await import(`${src}/claude.js`); const { extrairOpcoes, montarMenu, resolverEscolha } = await import(`${src}/opcoes.js`); const { separarAnexos } = await import(`${src}/anexos.js`);
const CONV = { A: [['numero', 'me envie o faturamento de hoje'], ['arquivo', 'me mostre em gráfico'], ['arquivo', 'agora em PDF'], ['lista', 'e por vendedor?'], ['produto', 'Qual o produto mais vendido no dia de hoje?']],
  B: [['partes', 'Me mostre o faturamento dessa semana, faça uma comparação diaria, mostre o melhor vendedor, a linha de produto mais vendida e os vendedores que mais trouxeram rentabilidade para a empresa'], ['formato', 'me manda esse relatório em arquivo'], ['papo', 'valeu, obrigado']],
  C: [['numero', 'Qual o nosso faturamento de hoje?'], ['escolha', 'me mostre a ultima nota de venda do cliente daniel']] };
const um = async (nome, i) => { const d = `${tmpdir()}/regua-${rotulo}-${nome}-${i}`; mkdirSync(d, { recursive: true }); writeFileSync(`${d}/mcp.json`, JSON.stringify({ mcpServers: { sankhya: { command: 'node', args: [new URL('./stub.mjs', import.meta.url).pathname] } } })); const st = {}; let resumeId = null; const out = [];
  for (const [tipo, q] of CONV[nome]) { const r = await runClaude(claudeArgs({ prompt: q, link: { empresa: 'Exemplo', ownerName: 'Daniel' }, mcpConfigPath: `${d}/mcp.json`, model: 'sonnet', resumeId, graficos: true, voz: true, agenda: [], now: new Date('2026-12-24T17:30:00-03:00') }), { cwd: d, timeoutMs: 100000 }); resumeId = r.session_id ?? resumeId;
    const { limpo, modelo } = extrairOpcoes(replyTextOf(r)); const { texto, ids } = separarAnexos(limpo); const menu = montarMenu(st, { modelo, ferramentas: r.ferramentas, texto: limpo, graficos: true }); out.push({ conv: `${nome}${i}`, tipo, q, texto: texto || menu?.pergunta || '', arquivos: ids.length, menu: menu?.itens.map((x) => x.rotulo) ?? null, erro: !!r.is_error }); }
  rmSync(d, { recursive: true, force: true }); return out; };
const jobs = []; for (let i = 1; i <= Number(vezes); i++) for (const n of Object.keys(CONV)) if (!somente || somente.includes(n)) jobs.push([n, i]);
const res = []; await Promise.all(Array.from({ length: 5 }, async () => { for (let j; (j = jobs.shift());) try { res.push(...await um(...j)); } catch (e) { res.push({ conv: j.join(''), erro: true, texto: e.message, tipo: '?' }); } })); console.log(JSON.stringify(res));
