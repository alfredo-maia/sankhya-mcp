// Relatórios salvos no assistente do WhatsApp: antes de montar um relatório, ver se já existe um
// parecido (sankhya_receitas_listar) e usar; ao terminar um que a pessoa vai repetir, oferecer
// salvar e só salvar com o "sim" dela; ao corrigir um filtro, atualizar a receita.
// Tenta quebrar: as ferramentas de receita fora do --allowedTools (a IA nem conseguiria chamar),
// salvar sem perguntar, o canal deixando de ser só consulta no ERP, lista do assistente diferente
// da lista que o portal aplica ao token do WhatsApp.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { systemPrompt, claudeArgs, READ_TOOLS } from '../whatsapp/src/claude.js';

const RECEITAS = ['sankhya_receitas_listar', 'sankhya_receita_ler', 'sankhya_receita_salvar', 'sankhya_receita_apagar'];
const p = systemPrompt({ empresa: 'Zapi' });

// 1) o prompt manda procurar, usar, oferecer salvar (com o sim) e atualizar ao corrigir
assert.match(p, /sankhya_receitas_listar/);
assert.match(p, /antes de montar um relatório/i);
assert.match(p, /sankhya_receita_ler/);
assert.match(p, /Só salve quando a pessoa pedir ou escolher "Salvar este relatório"/);
assert.match(p, /ou escolher "Salvar este relatório", numa mensagem dela/);
assert.match(p, /corrigir um filtro de um relatório salvo[^.]*atualize/i);
// as regras de antes continuam
assert.match(p, /SOMENTE CONSULTA/);
assert.match(p, /NUNCA use tabelas/);
assert.match(p, /Valores em R\$ no formato brasileiro/);

// 2) as ferramentas de receita estão liberadas para a IA; as de gravação no ERP, não
{
    for (const t of RECEITAS) assert.ok(READ_TOOLS.includes(t), t);
    const args = claudeArgs({ prompt: 'oi', link: { empresa: 'Zapi' }, mcpConfigPath: '/x' });
    const allowed = args[args.indexOf('--allowedTools') + 1].split(',');
    for (const t of RECEITAS) assert.ok(allowed.includes(`mcp__sankhya__${t}`), t);
    for (const w of ['mge_crud_save', 'mge_dbexplorer_query', 'mge_generic_raw_service']) assert.ok(!READ_TOOLS.includes(w), w);
}

// 3) a lista do assistente é a mesma que o portal aplica ao token do WhatsApp
{
    const ts = readFileSync(new URL('../portal/api/src/internal/channel-policy.ts', import.meta.url), 'utf8');
    const bloco = ts.slice(ts.indexOf('WHATSAPP_ALLOWED_TOOLS'), ts.indexOf(']);'));
    const doPortal = [...bloco.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    assert.deepEqual([...READ_TOOLS].sort(), [...doPortal].sort());
}
console.log('whatsapp-receitas: ok');
