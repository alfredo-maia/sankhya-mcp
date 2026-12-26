// O caderno evita repetir o erro? Mesmo pedido, IA real, ERP fictício que recusa subconsulta, em conversas novas:
// sem caderno e com o que ele aprendeu sozinho na primeira que falhou. uso: node caderno.mjs <pasta src> <vezes>
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'; import { tmpdir } from 'node:os';
const [, , src, vezes] = process.argv; const { runClaude, claudeArgs, replyTextOf } = await import(`${src}/claude.js`); const { cadernoPrompt } = await import(`${src}/caderno.js`);
const Q = ['me mostre o faturamento da semana por dia, o melhor vendedor e a linha de produto mais vendida', 'qual o produto mais vendido hoje?'];
const um = async (rot, q, caderno) => { const d = `${tmpdir()}/regua-cad-${rot}`; mkdirSync(d, { recursive: true }); writeFileSync(`${d}/mcp.json`, JSON.stringify({ mcpServers: { sankhya: { command: 'node', args: [new URL('./stub.mjs', import.meta.url).pathname] } } }));
    try { const t0 = Date.now(); const r = await runClaude(claudeArgs({ prompt: q, link: { empresa: 'Exemplo', ownerName: 'Ana' }, mcpConfigPath: `${d}/mcp.json`, caderno, graficos: true, now: new Date('2026-12-24T17:30:00-03:00') }), { cwd: d, timeoutMs: 100000 });
        const t = replyTextOf(r); return { q, falhas: r.caminhos.falhas, aprendeu: r.caminhos.certos.filter((c) => c.motivo), turnos: r.num_turns, s: Math.round((Date.now() - t0) / 1000), certo: q === Q[0] ? /471\.484,76/.test(t) && /MANTA A QUENTE/i.test(t) : /ASFALTO PRONTO/i.test(t) }; } finally { rmSync(d, { recursive: true, force: true }); } };
const rodada = (rot, cad) => Promise.all(Array.from({ length: Number(vezes) }, (_, i) => Q.map((q, k) => um(`${rot}-${i}-${k}`, q, cad))).flat());
const ver = (nome, l) => console.log(`${nome}: consultas que falharam ${l.reduce((x, r) => x + r.falhas, 0)} em ${l.length} pedidos (${l.filter((r) => r.falhas).length} pedidos com falha) | números certos ${l.filter((r) => r.certo).length}/${l.length} | passos ${l.map((r) => r.turnos).join(',')} | segundos ${l.map((r) => r.s).join(',')}`);
const antes = await rodada('sem', []); ver('SEM caderno', antes); const cad = [...new Map(antes.flatMap((r) => r.aprendeu).map((c) => [JSON.stringify(c), c])).values()]; console.log(cadernoPrompt(cad).split('<caderno>\n')[1] ?? '(nada aprendido)');
if (cad.length) ver('COM caderno', await rodada('com', cad));
