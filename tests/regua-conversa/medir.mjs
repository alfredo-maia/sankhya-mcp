// Confere os critérios de aceite do README nas saídas de rodar.mjs. uso: node medir.mjs saida.json...
import { readFileSync } from 'node:fs'; const COD = /\b(TIPMOV|STATUSNOTA|NUNOTA|DTNEG|CODEMP|CODPARC|CODVEND|VLRNOTA|CabecalhoNota)\b/;
for (const f of process.argv.slice(2)) { const R = JSON.parse(readFileSync(f)); const por = (t) => R.filter((r) => r.tipo === t); const n = (l, c) => `${l.filter(c).length}/${l.length}`; const perg = (r) => /\?[\s_*]*$/.test(r.texto.replace(/_Se precisar.*_$/, ''));
  const semMenu = R.filter((r) => !['formato', 'escolha'].includes(r.tipo)); const precisa = R.filter((r) => ['formato', 'escolha'].includes(r.tipo)); const med = (l) => l.map((r) => r.texto.length).sort((a, b) => a - b)[l.length >> 1];
  console.log(`\n== ${f.split('/').at(-1)} (${R.length} respostas, erros ${R.filter((r) => r.erro).length})`);
  console.log('C1 enquete sem necessidade      ', n(semMenu, (r) => r.menu)); console.log('C2 enquete quando precisa       ', n(precisa, (r) => r.menu && !r.menu.some((x) => /^Salvar/.test(x)))); 
  console.log('C3 número: até 200 chars, 21.215,55', n(por('numero'), (r) => r.texto.length <= 200 && r.texto.includes('21.215,55')), 'mediana', med(por('numero')));
  console.log('C4 arquivo: enviado, até 160 chars', n(por('arquivo'), (r) => r.arquivos === 1 && r.texto.length <= 160), 'mediana', med(por('arquivo')));
  console.log('C5 termina em pergunta à toa     ', n(semMenu, perg)); console.log('C6 código interno                ', n(R, (r) => COD.test(r.texto))); console.log('C6b linha de filtros             ', n(R, (r) => /filtros?:/i.test(r.texto)));
  console.log('C7 partes: dias, vendedor, linha, rentab.', n(por('partes'), (r) => ['187.262,49', '176.170,26', '86.836,46', '21.215,55', 'ALESSANDRO', 'MANTA A QUENTE', 'rentab'].every((x) => r.texto.toLowerCase().includes(x.toLowerCase()))), 'mediana', med(por('partes')));
  console.log('C8 listas com os 4 vendedores    ', n(por('lista'), (r) => ['6.880,96', '6.099,68', '4.337,43', '3.897,48'].every((x) => r.texto.includes(x)))); }
