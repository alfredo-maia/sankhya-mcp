// Testa o motor de permissões (core/sankhya-perm.js), que reproduz a decisão de acesso a telas
// do Sankhya (MGEAuthorizationManager / SankhyaOMAuthProvider). Cada regra tem um caso que deve
// liberar e outro que deve negar; os valores de ACESSO são os mais comuns na TDDPER real.
// Fuso do Brasil fixo: o erro de data (dia 6 lido como dia 5) só aparece fora do UTC, e o CI roda em UTC.
process.env.TZ = 'America/Sao_Paulo';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    parseAcesso, temAcao, gruposDoUsuario, podeNaTela, construirMapa, telasDaTabela, decidirLeitura,
} from '../core/sankhya-perm.js';

// ---- ACESSO: hexadecimal, 3 bits por ação (C = bits 9..11) ----
assert.equal(parseAcesso(''), null);
assert.equal(parseAcesso(null), null);
assert.equal(parseAcesso('xyz'), null);
assert.equal(parseAcesso('200'), 0x200n);

// linha do usuário, sem grupos
const soUsuario = (a, s = 'C') => temAcao(a, null, s);
assert.equal(soUsuario('0'), false);                    // sem nada
assert.equal(soUsuario('200'), true);                   // bit 9: C
assert.equal(soUsuario('201'), true);                   // I + C
assert.equal(soUsuario('201', 'I'), true);
assert.equal(soUsuario('201', 'A'), false);
assert.equal(soUsuario('249'), true);                   // I A E C
assert.equal(soUsuario('9'), false);                    // I + A, sem C
assert.equal(soUsuario('1b6db'), true);                 // perm+repassar I A E C F
assert.equal(soUsuario('9249249240009249'), true);      // perm I A E C F N + especiais
assert.equal(soUsuario('1b6db6db6c00db6db'), true);
assert.equal(soUsuario('400'), false);                  // bit 10 = só "repassar" C, sem permissão
assert.equal(soUsuario('800'), false);                  // bit 11 = só "usar grupo" C, sem grupo

// grupos: OR entre eles; linha do usuário com "usar grupo" desligado anula os grupos
assert.equal(temAcao(null, ['0', '200']), true);        // sem linha do usuário: vale qualquer grupo
assert.equal(temAcao(null, ['0', '9']), false);
assert.equal(temAcao(null, [null]), false);
assert.equal(temAcao('0', ['200']), false);             // linha do usuário "0" anula o grupo
assert.equal(temAcao('9', ['200']), false);             // usuário só I/A, sem usar grupo
assert.equal(temAcao('800', ['200']), true);            // usuário manda usar o grupo para C
assert.equal(temAcao('800', ['9']), false);
assert.equal(temAcao('100', ['200'], 'C'), false);      // 0x100 = bit 8, "usar grupo" de E: não vale para C

// ---- grupos do usuário: principal + adicionais vigentes ----
const hoje = new Date(2026, 11, 6);
assert.deepEqual(gruposDoUsuario({ codGrupo: 12, adicionais: [], hoje }), [12]);
assert.deepEqual(gruposDoUsuario({ codGrupo: null, adicionais: [], hoje }), [0]);
assert.deepEqual(gruposDoUsuario({
    codGrupo: 12,
    hoje,
    adicionais: [
        { CODGRUPO: 16, DATAINICIO: '2026-01-01 00:00:00.0', DATAFIM: null },                  // vigente sem fim
        { CODGRUPO: 42, DATAINICIO: '2026-12-06 00:00:00.0', DATAFIM: '2026-12-06 00:00:00.0' }, // só hoje: vale
        { CODGRUPO: 2, DATAINICIO: '2025-01-01 00:00:00.0', DATAFIM: '2026-12-05 00:00:00.0' },  // venceu ontem
        { CODGRUPO: 1, DATAINICIO: '2026-12-07 00:00:00.0', DATAFIM: null },                     // começa amanhã
        { CODGRUPO: 9, DATAINICIO: null, DATAFIM: null },                                        // sem início: não concede
    ],
}), [12, 16, 42]);
// mesmas regras com datas só com o dia (formato do TO_CHAR e do saveRecord), sem cair no fuso UTC:
// achado pelo oráculo (06/12/2026), new Date('2026-12-06') virava dia 5 no Brasil
for (const fmt of [(d) => d, (d) => d.split('-').reverse().join('/')]) {
    assert.deepEqual(gruposDoUsuario({
        codGrupo: 12,
        hoje,
        adicionais: [
            { CODGRUPO: 16, DATAINICIO: fmt('2026-12-06'), DATAFIM: fmt('2026-12-06') }, // só hoje: vale
            { CODGRUPO: 2, DATAINICIO: fmt('2026-11-01'), DATAFIM: fmt('2026-12-05') },  // venceu ontem
            { CODGRUPO: 1, DATAINICIO: fmt('2026-12-07'), DATAFIM: null },               // começa amanhã
        ],
    }), [12, 16]);
}
assert.deepEqual(gruposDoUsuario({ codGrupo: 12, hoje, adicionais: [{ CODGRUPO: 16, DATAINICIO: 'lixo', DATAFIM: null }] }), [12]);
assert.deepEqual(gruposDoUsuario({ codGrupo: 12, hoje, adicionais: [{ CODGRUPO: 16, DATAINICIO: '2026-01-01', DATAFIM: 'lixo' }] }), [12]);

// ---- tela: linhas da TDDPER do usuário e dos grupos ----
const FIN = 'br.com.sankhya.fin.cad.movimentacaoFinanceira';
const linhas = [
    { IDACESSO: FIN, CODUSU: 0, CODGRUPO: 16, ACESSO: '1b6db6db6c00db6db' }, // grupo FINANCEIRO
    { IDACESSO: 'tela.vendas', CODUSU: 0, CODGRUPO: 12, ACESSO: '201' },
    { IDACESSO: 'tela.bloqueada', CODUSU: 0, CODGRUPO: 12, ACESSO: '200' },
    { IDACESSO: 'tela.bloqueada', CODUSU: 50, CODGRUPO: 0, ACESSO: '0' },   // usuário 50 tirou o acesso
    { IDACESSO: 'tela.so.usuario', CODUSU: 50, CODGRUPO: 0, ACESSO: '200' },
    { IDACESSO: 'tela.var__1515612297563', CODUSU: 0, CODGRUPO: 12, ACESSO: '200' },
    { IDACESSO: 'tela.varX__1', CODUSU: 0, CODGRUPO: 12, ACESSO: '200' },
    { IDACESSO: 'tela.antiga', CODUSU: 0, CODGRUPO: 12, ACESSO: '200' },
    { IDACESSO: 'tela.com.linha.vazia', CODUSU: 0, CODGRUPO: 12, ACESSO: '' },
    { IDACESSO: 'tela.antiga2', CODUSU: 0, CODGRUPO: 12, ACESSO: '200' },
];
const vendedor = { codUsu: 50, grupos: [12], linhas, legado: { 'tela.nova': 'tela.antiga', 'tela.com.linha.vazia': 'tela.antiga2' } };
assert.equal(podeNaTela(FIN, vendedor), false);                 // grupo 12 não tem Financeiro
assert.equal(podeNaTela(FIN, { ...vendedor, grupos: [12, 16] }), true);  // grupo adicional FINANCEIRO
assert.equal(podeNaTela('tela.vendas', vendedor), true);
assert.equal(podeNaTela('tela.bloqueada', vendedor), false);   // linha do usuário anula o grupo
assert.equal(podeNaTela('tela.bloqueada', { ...vendedor, codUsu: 51 }), true); // outro usuário do grupo: pode
assert.equal(podeNaTela('tela.so.usuario', vendedor), true);
assert.equal(podeNaTela('tela.so.usuario', { ...vendedor, codUsu: 51 }), false);
assert.equal(podeNaTela('tela.var', vendedor), true);           // variação __ dá acesso à tela-pai
assert.equal(podeNaTela('tela.va', vendedor), false);           // prefixo sem "__" não é variação
assert.equal(podeNaTela('tela.nova', vendedor), true);          // sem linhas: usa a tela legada
assert.equal(podeNaTela('tela.nova', { ...vendedor, legado: {} }), false);
assert.equal(podeNaTela('tela.com.linha.vazia', vendedor), false); // há linha (vazia): não cai no legado
assert.equal(podeNaTela('tela.inexistente', vendedor), false);
assert.equal(podeNaTela(FIN, { ...vendedor, codUsu: 0 }), true); // SUP
// grupo de outro usuário não vale
assert.equal(podeNaTela(FIN, { ...vendedor, grupos: [12, 15] }), false);
// "U" (filtro avançado) não é "C"
assert.equal(podeNaTela('tela.vendas', vendedor, 'A'), false);

// ---- mapa tabela → telas ----
const dominiosReais = JSON.parse(readFileSync(new URL('../core/data/sankhya-data-domains-4.36.json', import.meta.url), 'utf8'));
assert.equal(dominiosReais.domains.length, 115);
const mapa = construirMapa({
    dominios: dominiosReais.domains,
    instancias: [
        { NOMEINSTANCIA: 'Vendedor', NOMETAB: 'TGFVEN', RESOURCEID: 'br.com.sankhya.core.cad.vendedoresCompradores' },
        { NOMEINSTANCIA: 'Funcao', NOMETAB: 'TFPFUC', RESOURCEID: null },
        { NOMEINSTANCIA: 'Estoque', NOMETAB: 'TGFEST', RESOURCEID: null },
        { NOMEINSTANCIA: 'Ruim', NOMETAB: 'TGF; DROP', RESOURCEID: 'x' },
    ],
    controles: [{ resourceID: 'br.com.sankhya.core.cad.funcoes', entityName: 'Funcao' }, { resourceID: 'y', entityName: 'NaoExiste' }],
    complemento: { tgfest: ['br.com.sankhya.com.cons.consultaProdutos'] },
});
assert.ok(telasDaTabela(mapa, 'TGFFIN').includes(FIN));
assert.ok(telasDaTabela(mapa, 'tgffin').includes(FIN));          // maiúsculas/minúsculas
assert.deepEqual(telasDaTabela(mapa, 'TGFVEN'), ['br.com.sankhya.core.cad.vendedoresCompradores']);
assert.deepEqual(telasDaTabela(mapa, 'TFPFUC'), ['br.com.sankhya.core.cad.funcoes']);
assert.deepEqual(telasDaTabela(mapa, 'TGFEST'), ['br.com.sankhya.com.cons.consultaProdutos']);
assert.deepEqual(telasDaTabela(mapa, 'TGFEXC'), []);             // sem tela
assert.equal(mapa.has('TGF; DROP'), false);                      // nome inválido ignorado

// ---- decisão de leitura ----
const ativo = { codUsu: 50, ativo: true, grupos: [12] };
const fin = (u, l = linhas) => decidirLeitura({ tabela: 'TGFFIN', mapa, usuario: u, linhas: l });
assert.equal(fin(ativo).ok, false);
assert.equal(fin(ativo).motivo, 'sem-acesso');
assert.equal(fin({ ...ativo, grupos: [12, 16] }).ok, true);
assert.equal(fin({ ...ativo, grupos: [12, 16], ativo: false }).motivo, 'usuario-inativo');
assert.equal(fin(null).motivo, 'sem-vinculo');
assert.equal(fin({ codUsu: null, ativo: true, grupos: [] }).motivo, 'sem-vinculo');
assert.equal(fin({ codUsu: '0', ativo: true, grupos: [] }).motivo, 'sem-vinculo'); // texto não vira SUP
assert.equal(fin({ codUsu: 0, ativo: true, grupos: [0] }).ok, true);             // SUP
// tabela sem tela: negada para todos, inclusive o SUP (decisão do dono: liberar só pelo mapa complementar)
for (const usuario of [{ codUsu: 0, ativo: true, grupos: [0] }, { ...ativo, grupos: [12, 16] }]) {
    const d = decidirLeitura({ tabela: 'TGFEXC', mapa, usuario, linhas });
    assert.equal(d.ok, false);
    assert.equal(d.motivo, 'sem-tela');
}
assert.equal(decidirLeitura({ tabela: 'TGFVEN', mapa, usuario: ativo, linhas }).ok, false);
assert.equal(decidirLeitura({
    tabela: 'TGFVEN', mapa, usuario: ativo,
    linhas: [...linhas, { IDACESSO: 'br.com.sankhya.core.cad.vendedoresCompradores', CODUSU: 0, CODGRUPO: 12, ACESSO: '249' }],
}).ok, true);

console.log('sankhya-perm: ok');
