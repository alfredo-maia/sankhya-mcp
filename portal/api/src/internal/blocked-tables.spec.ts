import { blockedTablesFor } from './internal.service';
import { WHATSAPP_DEFAULT_BLOCKED_TABLES } from '../clients/client.types';

describe('blockedTablesFor (tabelas protegidas por uso do token)', () => {
  it('token comum (ou OAuth) não tem restrição', () => {
    expect(blockedTablesFor(null, { whatsapp: { enabled: true, blockedTables: ['X'] } })).toBeNull();
  });
  it('token do WhatsApp usa o padrão quando a empresa não definiu', () => {
    expect(blockedTablesFor('whatsapp', null)).toEqual(WHATSAPP_DEFAULT_BLOCKED_TABLES);
    expect(blockedTablesFor('whatsapp', { whatsapp: { enabled: true } })).toEqual(WHATSAPP_DEFAULT_BLOCKED_TABLES);
    expect(WHATSAPP_DEFAULT_BLOCKED_TABLES).toEqual(expect.arrayContaining(['TSIUSU', 'TFP*', 'TSICTA', 'TSIPAR']));
  });
  it('a empresa pode trocar a lista ou zerar', () => {
    expect(blockedTablesFor('whatsapp', { whatsapp: { enabled: true, blockedTables: ['TGFFIN'] } })).toEqual(['TGFFIN']);
    expect(blockedTablesFor('whatsapp', { whatsapp: { enabled: true, blockedTables: [] } })).toBeNull();
  });
});
