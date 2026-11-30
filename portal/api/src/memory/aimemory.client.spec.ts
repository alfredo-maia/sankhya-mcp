import { AiMemoryClient } from './aimemory.client';

// P6a — resumo estrutural da observação de atividade. Função pura e determinística:
// cobre o encode que faz a `chave` chegar ao ai-memory (via user-prompt) e garante
// que não há caminho para o VALOR gravado entrar no texto.
describe('AiMemoryClient.activitySummary (P6a resumo estrutural)', () => {
  it('monta tool + entidade (a chave aparece)', () => {
    expect(AiMemoryClient.activitySummary('mge_pref_salvar', { chave: 'PRECALLSERV' })).toBe(
      'atividade ERP: mge_pref_salvar · chave=PRECALLSERV',
    );
  });

  it('várias entidades viram lista separada por vírgula', () => {
    expect(AiMemoryClient.activitySummary('mge_nota_incluir', { nuNota: 456, codParc: 7 })).toBe(
      'atividade ERP: mge_nota_incluir · nuNota=456, codParc=7',
    );
  });

  it('sem entidades → só a tool', () => {
    expect(AiMemoryClient.activitySummary('mge_x', {})).toBe('atividade ERP: mge_x');
  });

  it('descarta vazio / null / undefined, mantém escalares', () => {
    expect(
      AiMemoryClient.activitySummary('t', {
        a: '',
        b: null as unknown as string,
        c: undefined,
        d: 1,
      }),
    ).toBe('atividade ERP: t · d=1');
  });

  it('nada estrutural → string vazia (o chamador pula o /hook)', () => {
    expect(AiMemoryClient.activitySummary('', {})).toBe('');
    expect(AiMemoryClient.activitySummary(undefined, undefined)).toBe('');
  });

  it('não tem caminho para VALOR/senha (summary só reflete entidades já filtradas)', () => {
    const s = AiMemoryClient.activitySummary('mge_pref_salvar', { chave: 'X' });
    expect(s).not.toMatch(/valor|senha|password/i);
  });
});
