// Cadeia de tabelas (#161): filha, neta, cruzamento, apoio, cadastro comum, sensível e ciclo.
import assert from 'node:assert/strict';
import { classificar, herdaAcesso } from '../core/central-cadeia.js';

const t = (tabela, ...telas) => ({ tabela, telas });
const mapa = classificar({
    tabelas: [t('TGFCAB', 'notas'), t('TGFFIN', 'financeiro'), t('TGFPAR', 'parceiros'), t('TSIUSU', 'usuarios'), t('TGFITE'), t('NETA'), t('TGFVAR'), t('TGFFRE'),
        t('APOIO'), t('LOG'), t('SOLTA'), t('TFPFUN', 'folha'), t('FILHAFOLHA'), t('CICLOA'), t('CICLOB'), t('ORFA'), t('CPL'), t('PLANO'), t('SEMCASCATA'), t('SEMCHAVE'), t('GENERICA'), t('UMPRAUM'), t('CUSTO'), t('LOCAL', 'locais'), t('TSIXYZ'), { ...t('VISAO'), view: true }],
    ligacoes: [
        { origem: 'TGFCAB', destino: 'TGFITE', campos: [['NUNOTA', 'NUNOTA']], inserir: 'S', excluir: 'S' },
        { origem: 'TGFCAB', destino: 'TGFFIN', campos: [['NUNOTA', 'NUNOTA']], excluir: 'S' }, // filha com tela própria
        { origem: 'TGFCAB', destino: 'TGFPAR', campos: [['CODPARC', 'CODPARC']], inserir: 'N' },
        { origem: 'TGFCAB', destino: 'APOIO', campos: [['CODAP', 'CODAP']] },
        { origem: 'TGFPAR', destino: 'CPL', campos: [['CODPARC', 'CODPARC']], excluir: 'S' }, // filha de verdade de um cadastro comum
        { origem: 'TGFCAB', destino: 'PLANO', campos: [['CODCTA', 'CODCTA']], inserir: 'S' }, // cascata para um cadastro citado
        { origem: 'TGFCAB', destino: 'SEMCASCATA', campos: [['NUNOTA', 'NUNOTA']], inserir: 'N' }, // filha sem cascata
        { origem: 'TGFCAB', destino: 'SEMCHAVE', campos: [['CODX', 'CODX']], excluir: 'S' }, // nenhum lado é chave
        { origem: 'TGFFIN', destino: 'GENERICA', campos: [['NUFIN', 'NUCHAVE']] },
        { origem: 'TGFCAB', destino: 'UMPRAUM', campos: [['NUNOTA', 'NUNOTA']], inserir: 'N' },
        { origem: 'VISAO', destino: 'TGFCAB', campos: [['NUNOTA', 'NUNOTA']] },
        { origem: 'TFPFUN', destino: 'FILHAFOLHA', campos: [['CODFUNC', 'CODFUNC']], excluir: 'S' },
        { origem: 'CICLOA', destino: 'CICLOB', campos: [['A', 'A'], ['B', 'B']], excluir: 'S' },
        { origem: 'CICLOB', destino: 'CICLOA', campos: [['A', 'A'], ['B', 'B']], excluir: 'S' },
    ],
    fks: [
        { tabela: 'TGFITE', referencia: 'TGFCAB', campos: [['NUNOTA', 'NUNOTA']] },
        { tabela: 'TGFCAB', referencia: 'TGFCAB', campos: [['NUNOTAPAI', 'NUNOTA']] },
        { tabela: 'NETA', referencia: 'TGFITE', campos: [['SEQUENCIA', 'SEQUENCIA'], ['NUNOTA', 'NUNOTA']] },
        { tabela: 'TGFVAR', referencia: 'TGFCAB', campos: [['NUNOTA', 'NUNOTA']] },
        { tabela: 'TGFVAR', referencia: 'TGFCAB', campos: [['NUNOTAORIG', 'NUNOTA']] },
        { tabela: 'TGFFRE', referencia: 'TGFCAB', campos: [['NUNOTA', 'NUNOTA']] },
        { tabela: 'TGFFRE', referencia: 'TGFFIN', campos: [['NUFIN', 'NUFIN']] },
        { tabela: 'CUSTO', referencia: 'LOCAL', campos: [['CODLOCAL', 'CODLOCAL']] },
        { tabela: 'CUSTO', referencia: 'TGFPAR', campos: [['CODPARC', 'CODPARC']] },
        { tabela: 'TSIXYZ', referencia: 'TGFCAB', campos: [['NUNOTA', 'NUNOTA']] },
        { tabela: 'UMPRAUM', referencia: 'TGFCAB', campos: [['NUNOTA', 'NUNOTA']] },
        { tabela: 'LOG', referencia: 'TSIUSU', campos: [['CODUSU', 'CODUSU']] },
        { tabela: 'ORFA', referencia: 'FORADICIONARIO', campos: [['X', 'X']] },
    ],
    pks: { TGFCAB: ['NUNOTA'], TGFFIN: ['NUFIN'], TGFPAR: ['CODPARC'], TGFITE: ['NUNOTA', 'SEQUENCIA'], CPL: ['CODPARC'], APOIO: ['CODAP'], TFPFUN: ['CODFUNC'], FILHAFOLHA: ['CODFUNC', 'SEQ'],
        CICLOA: ['A', 'B'], CICLOB: ['A', 'B'], PLANO: ['CODCTA'], SEMCASCATA: ['NUNOTA', 'SEQ'], SEMCHAVE: ['ID'], UMPRAUM: ['NUNOTA'], GENERICA: ['NUCHAVE', 'TABELA'], CUSTO: ['CODLOCAL', 'CODPARC'], NETA: ['NUNOTA', 'SEQUENCIA', 'ITEM'], TGFVAR: ['NUNOTA', 'NUNOTAORIG'], TGFFRE: ['NUACERTO', 'SEQUENCIA'], LOG: ['CODUSU', 'DH'] },
});
const grupos = Object.fromEntries([...mapa].map(([k, v]) => [k, v.grupo]));
assert.deepEqual(grupos, { TGFCAB: 'com-tela', TGFFIN: 'com-tela', TGFPAR: 'com-tela', TSIUSU: 'sensivel', TGFITE: 'filha', NETA: 'filha', TGFVAR: 'cruzamento', TGFFRE: 'revisar',
    APOIO: 'apoio', LOG: 'so-cadastro-comum', SOLTA: 'sem-dono', TFPFUN: 'sensivel', FILHAFOLHA: 'filha', CICLOA: 'filha', CICLOB: 'filha', ORFA: 'revisar', CPL: 'filha',
    PLANO: 'apoio', SEMCASCATA: 'filha', SEMCHAVE: 'sem-dono', GENERICA: 'sem-dono', UMPRAUM: 'filha', CUSTO: 'cruzamento', LOCAL: 'com-tela', TSIXYZ: 'tecnica', VISAO: 'view' });
assert.deepEqual(mapa.get('TGFITE').donos, [{ tabela: 'TGFCAB', campos: [['NUNOTA', 'NUNOTA']], fontes: ['dicionario', 'cascata', 'banco'], forte: true }], 'as duas fontes viram um vínculo só');
assert.deepEqual(mapa.get('TGFVAR').donos.map((d) => d.campos[0][0]).sort(), ['NUNOTA', 'NUNOTAORIG'], 'mesma dona por dois campos');

assert.deepEqual(mapa.get('TGFCAB').donos, [], 'a nota não vira filha do complemento');
const com = (...minhas) => (tab) => herdaAcesso(mapa, tab, (ts) => ts.some((x) => minhas.includes(x))).abre;
const notas = com('notas');
for (const x of ['TGFCAB', 'TGFITE', 'NETA', 'TGFVAR', 'SEMCASCATA']) assert.equal(notas(x), true, x);
for (const x of ['TGFFIN', 'TGFFRE', 'TGFPAR', 'CPL', 'APOIO', 'LOG', 'SOLTA', 'ORFA', 'CICLOA', 'CICLOB', 'PLANO', 'SEMCHAVE', 'GENERICA', 'VISAO', 'INEXISTENTE']) assert.equal(notas(x), false, x);
assert.equal(com('notas', 'financeiro')('TGFFRE'), false, 'citação fora da chave não abre sozinha');
const fre = (...m) => herdaAcesso(mapa, 'TGFFRE', (ts) => ts.some((x) => m.includes(x)), new Set(['TGFFRE'])).abre;
assert.equal(fre('notas', 'financeiro'), true, 'aprovada: abre com todos os donos');
assert.equal(fre('notas'), false);
assert.equal(com('locais')('CUSTO'), false, 'cadastro comum na chave também é exigido');
assert.equal(com('locais', 'parceiros')('CUSTO'), true);
assert.equal(com('parceiros')('CPL'), true);
assert.equal(com('usuarios')('LOG'), false, 'vínculo só por CODUSU não libera');
for (const x of ['TFPFUN', 'FILHAFOLHA', 'TSIUSU']) assert.equal(com('folha', 'usuarios')(x), false, `${x} nunca herda`);
assert.deepEqual(herdaAcesso(mapa, 'neta', () => true).caminho, ['NETA', 'TGFITE', 'TGFCAB']);
console.log('central-cadeia: ok');
