import { WHATSAPP_ALLOWED_TOOLS, allowedToolsFor, erpPermissionsFor, maskPersonalDataFor } from './channel-policy';

describe('política do canal WhatsApp', () => {
  it('token comum e OAuth: sem lista de ferramentas e sem máscara', () => {
    expect(allowedToolsFor(null)).toBeNull();
    expect(allowedToolsFor(undefined)).toBeNull();
    expect(maskPersonalDataFor(null)).toBe(false);
    // permissões de tela do Sankhya valem também no MCP normal (token comum e OAuth)
    expect(erpPermissionsFor(null)).toBe(true);
    expect(erpPermissionsFor(undefined)).toBe(true);
  });

  it('WhatsApp: só serviços do Sankhya, sem SQL livre, escrita ou memória; com máscara', () => {
    const list = allowedToolsFor('whatsapp')!;
    expect(list).toEqual(expect.arrayContaining(['mge_crud_find', 'mge_crud_load_records', 'mge_relatorio_gerar']));
    for (const t of ['mge_dbexplorer_query', 'mge_dmexe', 'mge_generic_raw_service', 'mge_executar_botao_acao', 'memory_query', 'memory_write_page']) {
      expect(list).not.toContain(t);
    }
    expect(list.every((t) => /^(mge_crud_|mge_(nota|boleto)_segunda_via$|mge_guia$|mge_relatorio_gerar$|mge_session_status$|sankhya_(listar|selecionar)_cliente|sankhya_receitas?_(listar|ler|salvar|apagar)$|sankhya_conversas_buscar$|sankhya_ajuda_(search_knowledge_unified|get_article_details|get_community_post)$)/.test(t))).toBe(true);
    // relatórios salvos: guardam o procedimento no portal (não o ERP); a execução segue a lista acima
    expect(list).toEqual(expect.arrayContaining(['sankhya_receitas_listar', 'sankhya_receita_ler', 'sankhya_receita_salvar', 'sankhya_receita_apagar']));
    // histórico de conversas: só leitura das conversas da própria pessoa, guardadas no portal
    expect(list).toContain('sankhya_conversas_buscar');
    expect(maskPersonalDataFor('whatsapp')).toBe(true);
    // o gateway aplica as permissões de tela do Sankhya do próprio usuário
    expect(erpPermissionsFor('whatsapp')).toBe(true);
  });

  it('trava do Sankhya: a empresa pode desligar no MCP normal, nunca no WhatsApp', () => {
    const off = { security: { erpPermissions: false } };
    expect(erpPermissionsFor(null, off)).toBe(false);
    expect(erpPermissionsFor(undefined, off)).toBe(false);
    expect(erpPermissionsFor('whatsapp', off)).toBe(true);
    // ausente ou true = ligada
    expect(erpPermissionsFor(null, { security: {} })).toBe(true);
    expect(erpPermissionsFor(null, { security: { erpPermissions: true } })).toBe(true);
    expect(erpPermissionsFor(null, null)).toBe(true);
  });

  it('a lista devolvida é cópia: alterar a resposta não muda a política', () => {
    const a = allowedToolsFor('whatsapp')!;
    a.push('mge_dbexplorer_query');
    expect(allowedToolsFor('whatsapp')).not.toContain('mge_dbexplorer_query');
    expect(Object.isFrozen(WHATSAPP_ALLOWED_TOOLS)).toBe(true);
  });
});
