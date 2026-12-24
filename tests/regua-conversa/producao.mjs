// Critérios em produção, pelo log (nunca tem o texto). uso: node producao.mjs <desde ISO> arquivo.jsonl...
import { readFileSync } from 'node:fs';
const [, , desde, ...arqs] = process.argv; const L = arqs.flatMap((f) => readFileSync(f, 'utf8').split('\n')).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } })
    .filter((x) => x.msg === 'resposta' && x.at >= desde && x.extra?.chars != null && !x.extra.erro).map((x) => x.extra);
const pct = (c) => (L.length ? Math.round((100 * L.filter(c).length) / L.length) : 0); const med = L.map((x) => x.chars).sort((a, b) => a - b)[L.length >> 1] ?? 0;
const linha = (nome, valor, ok) => console.log(`${ok ? 'OK    ' : 'FALHOU'} ${nome}: ${valor}`);
console.log(`${L.length} respostas${L.length < 30 ? ' (amostra pequena: espere 30)' : ''}`);
if (!L.length) process.exit(0);
const semMedida = L.filter((x) => typeof x.terminaPerguntando !== 'boolean').length; // versão antiga: o log apagava o campo
linha('enquetes, até 10%', `${pct((x) => x.menu === 'escolha')}%`, pct((x) => x.menu === 'escolha') <= 10); if (semMedida) console.log(`SEM DADO terminam em pergunta: ${semMedida} de ${L.length} respostas sem a medida`); else linha('terminam em pergunta, até 20%', `${pct((x) => x.terminaPerguntando)}%`, pct((x) => x.terminaPerguntando) <= 20);
linha('código interno, 0%', `${pct((x) => x.codigo)}%`, !L.some((x) => x.codigo)); linha('tamanho mediano, até 250', med, med <= 250);
