// Chamada ao Claude Code em modo não interativo (claude -p), isolado:
// sem ferramentas internas (não lê arquivo, não roda comando), só o MCP do snkia com o
// token só leitura do vínculo, e só as ferramentas de consulta listadas abaixo.
import { spawn } from 'node:child_process';

// Ferramentas de negócio liberadas. O token já é só leitura; esta lista é a segunda trava.
export const READ_TOOLS = ['mge_dbexplorer_query', 'mge_crud_find', 'mge_crud_load_records',
    'mge_consulta_produtos', 'mge_kardex_gerar', 'mge_simular_valores_nota', 'mge_dd_listar_tabelas',
    'mge_dd_listar_campos', 'mge_guia', 'mge_session_status', 'sankhya_listar_clientes',
    'sankhya_selecionar_cliente'];

export function systemPrompt(link) {
    const empresa = link.empresa ? ` da empresa ${link.empresa}` : '';
    return `Você é o assistente pessoal do ERP Sankhya${empresa}, atendendo ${link.ownerName || 'o usuário'} pelo WhatsApp.
Regras:
- Responda em português do Brasil, direto e curto (até ~15 linhas). Ofereça detalhar se houver mais.
- Formato WhatsApp: *negrito*, _itálico_, listas com "• ". NUNCA use tabelas markdown, cabeçalhos com # ou blocos de código.
- Consulte o ERP ao vivo pelas ferramentas sankhya (mge_dbexplorer_query aceita SELECT). Não invente números: se a consulta falhar, diga o que falhou.
- Se houver mais de uma empresa disponível e a pergunta não disser qual, pergunte antes de consultar.
- Este canal é SOMENTE CONSULTA. Nunca tente alterar dados. Se pedirem alteração, explique que pelo WhatsApp só é possível consultar.
- Dados sensíveis (usuários, folha de pagamento, contas bancárias, parâmetros do sistema) são protegidos neste canal. Se uma consulta for recusada por isso, diga que essa informação não está disponível pelo WhatsApp e NÃO tente outro caminho para obtê-la.
- Não exponha SQL, nomes de ferramentas, tokens ou detalhes técnicos, a menos que o usuário peça.
- Valores em R$ no formato brasileiro; datas dd/mm/aaaa.`;
}

export function claudeArgs({ prompt, link, mcpConfigPath, model = 'sonnet', resumeId = null }) {
    const args = ['-p', prompt, '--output-format', 'json', '--model', model,
        '--tools', '', '--strict-mcp-config', '--mcp-config', mcpConfigPath,
        '--allowedTools', READ_TOOLS.map((t) => `mcp__sankhya__${t}`).join(','),
        '--system-prompt', systemPrompt(link),
        '--settings', JSON.stringify({ disableAllHooks: true })];
    if (resumeId) args.push('--resume', resumeId);
    return args;
}

/** Roda o claude e devolve o JSON final ({ result, session_id, num_turns, total_cost_usd, is_error }). */
export function runClaude(args, { bin = 'claude', cwd, env = process.env, timeoutMs = 180000 } = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(bin, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = ''; let err = '';
        const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error(`tempo esgotado (${timeoutMs / 1000} s)`)); }, timeoutMs);
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { err += d; });
        child.once('error', (e) => { clearTimeout(timer); reject(e); });
        child.once('close', (code) => {
            clearTimeout(timer);
            try { resolve(JSON.parse(out)); } catch { reject(new Error(`claude saiu com ${code}: ${(err || out).slice(0, 300)}`)); }
        });
    });
}
