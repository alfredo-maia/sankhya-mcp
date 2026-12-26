export type CompanyTab = 'recursos' | 'glossario' | 'relatorios' | 'aprendizados' | 'whatsapp' | 'pagina' | 'dados-pessoais' | 'seguranca';
export const TABS: { id: CompanyTab; label: string }[] = [
  { id: 'recursos', label: 'Recursos' },
  { id: 'glossario', label: 'Glossário' },
  { id: 'relatorios', label: 'Relatórios salvos' },
  { id: 'aprendizados', label: 'Aprendizados' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'pagina', label: 'Página da empresa' },
  { id: 'dados-pessoais', label: 'Dados pessoais' },
  { id: 'seguranca', label: 'Segurança' },
];
export const isTab = (v: string | undefined): v is CompanyTab => TABS.some((t) => t.id === v);
