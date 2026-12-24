// Grava tools.json com as definições reais das ferramentas. uso: SANKHYA_MGE_PASS=x SANKHYA_TARGET=SOCIAL node extrair.mjs
import { writeFileSync } from 'node:fs';
const nomes = ['mge_crud_resumir', 'mge_relatorio_gerar', 'mge_crud_find', 'mge_crud_load_records']; const out = [];
for (const f of ['crud-resumo', 'relatorio', 'dbexplorer-crud']) out.push(...(await import(`../../tools/${f}.js`)).default.map((t) => t.definition ?? t.schema ?? t.tool ?? t).filter((t) => nomes.includes(t.name)));
if (out.length !== nomes.length) { console.error('faltou ferramenta:', nomes.filter((n) => !out.some((t) => t.name === n))); process.exit(1); }
out.push(...(await import('../../core/receitas.js')).receitaToolDefs().slice(0, 2));
writeFileSync(new URL('./tools.json', import.meta.url), JSON.stringify(out.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })))); process.exit(0);
