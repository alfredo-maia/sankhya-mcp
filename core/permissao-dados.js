// Permissão da pessoa para receber dado pessoal e valor da folha na conversa, por cliente
// (docs/specs/221-permissao-dados-pessoais.md). Vem do portal ao abrir o cliente e a cada reconferência da
// sessão. Sem resposta clara do portal, a pessoa não tem a permissão.

export const SEM_PERMISSAO = Object.freeze({ dadosPessoais: false, folha: false });

export const lerPermissao = (p) => ({ dadosPessoais: p?.dadosPessoais === true, folha: p?.folha === true });

/** O que continua escondido desta pessoa: true (tudo), 'cadastro', 'folha' ou false (nada). */
export function escondeDaPessoa(p) {
    const { dadosPessoais, folha } = lerPermissao(p);
    if (dadosPessoais && folha) return false;
    return dadosPessoais ? 'folha' : folha ? 'cadastro' : true;
}

/** A regra mais forte das duas: 'cadastro' com 'folha' esconde tudo. */
export const somaDoQueEsconde = (a, b) => (a && b && a !== b ? true : a || b);

/** Liga a permissão do cliente ativo ao contexto da sessão. */
export function ligarPermissao(ctx) {
    ctx.pessoaPode = () => (ctx.mode === 'multi' ? ctx.router.activePermissaoDados?.() : ctx.agentAccess?.permissaoDados) ?? SEM_PERMISSAO;
    // a resposta é do cliente que estava ativo no pedido; se ele mudou no meio, não serve
    ctx.atualizarPermissao = (clientId, p) => {
        if (!clientId || clientId !== ctx.currentClientId?.()) return;
        if (ctx.mode === 'multi') ctx.router.setActivePermissaoDados?.(lerPermissao(p));
        else if (ctx.agentAccess) ctx.agentAccess.permissaoDados = lerPermissao(p);
    };
}
