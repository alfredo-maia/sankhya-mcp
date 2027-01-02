// Permissão da pessoa para ver dado pessoal e folha na conversa (docs/specs/221-permissao-dados-pessoais.md).
import assert from 'node:assert/strict';
import { checkChannel } from '../core/channel-guard.js';
import { GUIAS, SERVER_INSTRUCTIONS } from '../core/guias.js';
import { MASK } from '../core/lgpd-mask.js';
import { detalheDoErro, medirDepois, soComRegistro } from '../core/lgpd-registro.js';
import { escondeDaPessoa, lerPermissao, ligarPermissao, somaDoQueEsconde } from '../core/permissao-dados.js';
import { comProtecao } from '../core/protecao-dados.js';

const LIGADA = { mascararDados: true };
const DIRETOR = { dadosPessoais: true, folha: true }; const VENDEDOR = { dadosPessoais: true, folha: false };
const RH = { dadosPessoais: false, folha: true }; const NINGUEM = { dadosPessoais: false, folha: false };
const CPF = '529.982.247-25'; const CNPJ = '11.222.333/0001-81';
const linha = { NOMEPARC: 'ANA', TELEFONE: '62991230496', EMAIL: 'ana@x.com', CGC_CPF: CPF, VLRSALARIO: 5000, SENHA: 'abc123' };
const contexto = (pode, security = LIGADA, canal = false) => ({ currentFeatures: () => ({ security }), maskOn: () => canal, pessoaPode: () => pode });
const pede = async (ctx, args, resposta, name = 'mge_dbexplorer_query') => {
    let foi = 0;
    const r = await comProtecao(ctx, { params: { name, arguments: args } }, async () => { foi++; return { content: [{ type: 'text', text: JSON.stringify(resposta) }] }; }, (t) => ({ isError: true, content: [{ type: 'text', text: t }] }), new WeakMap());
    return { r, foi, t: r.content[0].text, aviso: r.content[1]?.text ?? '' };
};
const cru = (pode, canal) => pede(contexto(pode, LIGADA, canal), { entityName: 'Parceiro' }, linha, 'mge_crud_find');

const casos = {
    async libera() {
        for (const canal of [false, true]) { // MCP e WhatsApp
            const v = JSON.parse((await cru(VENDEDOR, canal)).t);
            assert.deepEqual([v.TELEFONE, v.EMAIL, v.CGC_CPF, v.VLRSALARIO, v.SENHA], [linha.TELEFONE, linha.EMAIL, CPF, MASK, MASK]);
            const rh = JSON.parse((await cru(RH, canal)).t);
            assert.deepEqual([rh.TELEFONE, rh.EMAIL, rh.CGC_CPF, rh.VLRSALARIO, rh.SENHA], [MASK, MASK, MASK, 5000, MASK]);
            const d = JSON.parse((await cru(DIRETOR, canal)).t);
            assert.deepEqual([d.TELEFONE, d.CGC_CPF, d.VLRSALARIO, d.SENHA], [linha.TELEFONE, CPF, 5000, MASK]);
        }
        const sql = 'SELECT F.NOMEFUNC, E.VLREVENTO VALOR FROM TFPFOL E JOIN TFPFUN F ON F.CODFUNC = E.CODFUNC';
        assert.equal((await pede(contexto(DIRETOR), { sql }, [{ NOMEFUNC: 'ANA', VALOR: 10 }])).foi, 1);
        assert.equal((await pede(contexto(RH), { sql }, [{ NOMEFUNC: 'ANA', VALOR: 10 }])).foi, 1);
        assert.equal((await pede(contexto(VENDEDOR), { sql: 'SELECT TELEFONE FONE2 , TELEFONE CONTATO FROM TGFPAR' }, [{ CONTATO: '1' }])).foi, 1);
    },
    async esconde() {
        for (const pode of [NINGUEM, undefined, null, {}, { dadosPessoais: 'true', folha: 1 }]) {
            const x = await cru(pode); const v = JSON.parse(x.t);
            assert.deepEqual([v.NOMEPARC, v.TELEFONE, v.EMAIL, v.CGC_CPF, v.VLRSALARIO, v.SENHA], ['ANA', MASK, MASK, MASK, MASK, MASK]);
            assert.match(x.aviso, /permissão neste cliente.*administrador do portal/); assert.doesNotMatch(x.aviso, /master/i);
        }
        assert.equal(JSON.parse((await pede({ currentFeatures: () => ({ security: LIGADA }), maskOn: () => false }, {}, linha, 'mge_crud_find')).t).TELEFONE, MASK, 'sessão sem a informação');
        // uma permissão não abre a outra por apelido
        for (const [pode, sql, re] of [
            [VENDEDOR, 'SELECT E.VLREVENTO X, F.NOMEFUNC FROM TFPFOL E JOIN TFPFUN F ON F.CODFUNC = E.CODFUNC', /folha/],
            [VENDEDOR, 'SELECT SALBASE X FROM TFPFUN', /RECUSADO/],
            [RH, 'SELECT TELEFONE X FROM TGFPAR', /RECUSADO/], [RH, 'SELECT (SELECT EMAIL FROM TGFPAR WHERE CODPARC = 1) X FROM DUAL', /RECUSADO/],
        ]) { const x = await pede(contexto(pode), { sql }, []); assert.equal(x.foi, 0, sql); assert.match(x.t, re); }
        // apelido que ainda parece valor da folha passa, mas sai escondido
        assert.equal(JSON.parse((await pede(contexto(VENDEDOR), { sql: 'SELECT CODFUNC, VLREVENTO VALOR2 FROM TFPFOL' }, [{ CODFUNC: 1, VALOR2: 5000 }])).t)[0].VALOR2, MASK);
        // dado sensível bloqueado pela empresa e senha com outro nome continuam recusados
        for (const sql of ['SELECT CODSIND FROM TFPFUN', 'SELECT INTERNO X FROM TSIUSU']) assert.equal((await pede(contexto(DIRETOR, { ...LIGADA, bloquearSensiveis: true }), { sql }, [])).foi, 0, sql);
    },
    async cnpj() {
        for (const v of [CNPJ, '11222333000181', 11222333000181, '11 222 333 0001 81', '11.222.333 / 0001-81', '11_222_333_0001_81']) assert.equal(JSON.parse((await pede(contexto(NINGUEM), {}, { CGC_CPF: v }, 'mge_crud_find')).t).CGC_CPF, v);
        for (const v of [CPF, '52998224725', 52998224725, '11.222.333/0001-82', '11 222 333 0001 82', '529 982 247 25', `${CNPJ} ${CPF}`]) assert.equal(JSON.parse((await pede(contexto(NINGUEM), {}, { CGC_CPF: v }, 'mge_crud_find')).t).CGC_CPF, MASK, String(v));
        // texto livre: pontuação da frase não deixa o CPF passar, e CNPJ que não confere continua escondido
        for (const canal of [false, true]) for (const [de, para] of [[`cnpj ${CNPJ}, cpf 52998224725.`, `cnpj ${CNPJ}, cpf ${MASK}.`], ['cpf 52998224725, cnpj 11222333000181.', `cpf ${MASK}, cnpj 11222333000181.`], ['(52998224725)', `(${MASK})`], ['cnpj 11.222.333/0001-82', `cnpj ${MASK}`], ['vlr 12345678901.50 e 0.52998224725', 'vlr 12345678901.50 e 0.52998224725'],
            ...['-', '/', ',', ';', ':', '|', '#', '_', '=', '"', '1,', 'x'].flatMap((s) => [[`a${s}52998224725`, `a${s}${MASK}`], [`52998224725${[...s].reverse().join('')}`, `${MASK}${[...s].reverse().join('')}`]]),
            ...['529982247-25', '529.982.247/25', '529 982 247 25', '529.982.24725', '529982247 25', '529-982-247-25', '529/982/247/25', '529_982_247_25', '529, 982, 247, 25', '529 . 982 . 247 - 25'].flatMap((c) => [[`doc ${c}.`, `doc ${MASK}.`], [`item 1.${c}`, `item 1.${MASK}`], [`doc_${c}_`, `doc_${MASK}_`], [`doc ${c}.1`, `doc ${MASK}.1`]]),
            ...['11.222.333/0001 82', '11 222 333 0001 82', '11222333/000182', '112223330001-82', '11222333 000182', '11-222-333-0001-82', '11_222_333_0001_82', '11, 222, 333, 0001, 82'].flatMap((c) => [[`doc ${c}.`, `doc ${MASK}.`], [`doc ${c.replace(/2$/, '1')}.`, `doc ${c.replace(/2$/, '1')}.`]]),
            ...['em 20270102 123045', 'em 20270102-123045', 'vlr 123456789012.34', 'vlr 12.345.678.901,23', 'em 2027-01-02 12:30:45', 'cod 11222333000182'].map((x) => [x, x]),
            ['item 1.52998224725', `item 1.${MASK}`], ['item 10.52998224725', `item 10.${MASK}`], ['doc_11.222.333/0001-82_', `doc_${MASK}_`], ['doc_11.222.333/0001-81_', 'doc_11.222.333/0001-81_'],
            ...['_62 99123-0496', '(62) 99123-0496', 'x(62)99123-0496', '5562 99123-0496', '+55 (62) 99123-0496', '62 99123-0496_'].map((f) => [`tel ${f}`, null])]) {
            if (para === null) { const o = JSON.parse((await pede(contexto(NINGUEM, LIGADA, canal), {}, { OBSERVACAO: de }, 'mge_crud_find')).t).OBSERVACAO; assert.match(o, /protegido/, de); assert.doesNotMatch(o, /0496/, de); continue; }
            assert.equal(JSON.parse((await pede(contexto(NINGUEM, LIGADA, canal), {}, { OBSERVACAO: de }, 'mge_crud_find')).t).OBSERVACAO, para);
        }
        const x = JSON.parse((await pede(contexto(NINGUEM), {}, { fieldsMetadata: [{ name: 'CGC_CPF' }], rows: [[CNPJ], [CPF]] })).t);
        assert.deepEqual(x.rows, [[CNPJ], [MASK]]);
    },
    async sessao() {
        for (const mode of ['multi', 'single']) {
            const acesso = { permissaoDados: lerPermissao(DIRETOR) }; let atual = 'c1';
            const ctx = { mode, currentClientId: () => atual, agentAccess: acesso, router: { activePermissaoDados: () => acesso.permissaoDados, setActivePermissaoDados: (p) => { acesso.permissaoDados = p; } } };
            ligarPermissao(ctx);
            assert.equal(escondeDaPessoa(ctx.pessoaPode()), false);
            const esconde = () => escondeDaPessoa(ctx.pessoaPode());
            atual = 'c2'; const doOutro = ctx.conferirPermissao(); atual = 'c1';
            doOutro(NINGUEM); assert.equal(esconde(), false, 'resposta de outro cliente');
            ctx.conferirPermissao()(null); assert.equal(esconde(), true, 'retirada vale na sessão aberta');
            ctx.conferirPermissao()(VENDEDOR); assert.equal(esconde(), 'folha');
            // duas reconferências ao mesmo tempo, respostas fora de ordem: a atrasada tira, mas não devolve
            let [velha, nova] = [ctx.conferirPermissao(), ctx.conferirPermissao()];
            nova(NINGUEM); velha(DIRETOR); assert.equal(esconde(), true, 'a atrasada não devolve');
            ctx.conferirPermissao()(DIRETOR); assert.equal(esconde(), false, 'a seguinte volta a valer');
            [velha, nova] = [ctx.conferirPermissao(), ctx.conferirPermissao()];
            nova(DIRETOR); velha(NINGUEM); assert.equal(esconde(), true, 'a atrasada tira');
            ctx.conferirPermissao()(VENDEDOR);
            atual = null; ctx.conferirPermissao()(DIRETOR); assert.equal(esconde(), 'folha');
        }
        // troca no meio da chamada: vale o que esconde mais
        for (const ordem of [[DIRETOR, NINGUEM], [NINGUEM, DIRETOR], [VENDEDOR, RH]]) {
            let i = 0; const ctx = { ...contexto(null), pessoaPode: () => ordem[Math.min(i++, 1)] };
            const v = JSON.parse((await pede(ctx, { entityName: 'Parceiro' }, linha, 'mge_crud_find')).t); assert.deepEqual([v.TELEFONE, v.VLRSALARIO], [MASK, MASK]);
        }
        let i = 0; const x = await pede({ ...contexto(null), pessoaPode: () => [DIRETOR, NINGUEM][Math.min(i++, 1)] }, { sql: 'SELECT TELEFONE X FROM TGFPAR' }, [{ X: '62991230496' }]);
        assert.ok(x.r.isError); assert.doesNotMatch(x.t, /62991230496/);
        assert.deepEqual([somaDoQueEsconde('folha', 'cadastro'), somaDoQueEsconde(false, 'folha'), somaDoQueEsconde(false, false), somaDoQueEsconde(true, 'folha')], [true, 'folha', false, true]);
    },
    async registro() {
        const mede = async (pode, resposta, security = LIGADA) => medirDepois({ security }, (await pede(contexto(pode, security), {}, resposta, 'mge_crud_find')).r, {});
        assert.deepEqual(await mede(VENDEDOR, linha), { dadosPessoais: { comuns: { NOME: 1, TELEFONE: 1, EMAIL: 1, CPF_CNPJ: 1 }, sensiveis: {}, liberado: true } });
        assert.deepEqual(await mede(VENDEDOR, { NOMEPARC: 'ANA', VLRNOTA: 10 }), {}, 'sem dado pessoal não registra');
        assert.deepEqual(await mede(NINGUEM, linha), {}, 'sem permissão não há o que registrar');
        assert.equal((await mede(NINGUEM, linha, { ...LIGADA, dadosPessoais: 'observar' })).dadosPessoais.liberado, undefined);
        assert.deepEqual(await mede(VENDEDOR, { CGC_CPF: CNPJ }), {}, 'CNPJ sai para todos: não é liberação');
        // com apelido o valor também é entregue, e também fica registrado
        const comSql = async (pode, sql, resposta) => medirDepois({ security: LIGADA }, (await pede(contexto(pode), { sql }, resposta)).r, { sql });
        for (const [pode, sql, resposta] of [[VENDEDOR, 'SELECT TELEFONE CONTATO FROM TGFPAR', [{ CONTATO: '62991230496' }]], [RH, 'SELECT VLREVENTO VALOR FROM TFPFOL', [{ VALOR: 10 }]], [DIRETOR, 'SELECT SALBASE X FROM TFPFUN', [{ X: 10 }]]]) {
            assert.deepEqual(await comSql(pode, sql, resposta), { dadosPessoais: { comuns: { OUTROS: 1 }, sensiveis: {}, liberado: true } }, sql);
        }
        // conta cada valor entregue, também junto de campo com nome conhecido e em qualquer formato da resposta
        const cinco = (o) => Array.from({ length: 5 }, () => o); const comuns = async (...a) => (await comSql(...a)).dadosPessoais.comuns;
        const dois = 'SELECT CODPARC, NOMEPARC, TELEFONE CONTATO, EMAIL FROM TGFPAR'; const um = { CODPARC: 7, NOMEPARC: 'ANA', CONTATO: '62991230496', EMAIL: 'a@b.com' };
        assert.deepEqual(await comuns(VENDEDOR, 'SELECT TELEFONE CONTATO FROM TGFPAR', cinco({ CONTATO: '62991230496' })), { OUTROS: 5 });
        assert.deepEqual(await comuns(VENDEDOR, dois, cinco(um)), { NOME: 5, OUTROS: 5, EMAIL: 5 });
        assert.deepEqual(await comuns(VENDEDOR, dois, { fieldsMetadata: Object.keys(um).map((name) => ({ name })), rows: cinco(Object.values(um)) }), { NOME: 5, OUTROS: 5, EMAIL: 5 });
        assert.deepEqual(await comuns(VENDEDOR, 'SELECT TELEFONE A, FAX B, CODPARC C FROM TGFPAR', cinco({ A: '1', B: '2', C: 3 })), { OUTROS: 10 });
        assert.deepEqual(await comuns(VENDEDOR, 'SELECT TELEFONE NOME FROM TGFPAR', cinco({ NOME: '62991230496' })), { OUTROS: 5 }, 'apelido de outra categoria');
        assert.deepEqual(await comuns(RH, 'SELECT CODFUNC, VLREVENTO VALOR FROM TFPFOL', cinco({ CODFUNC: 1, VALOR: 10 })), { OUTROS: 5 });
        for (const vazia of [[], { fieldsMetadata: [{ name: 'CONTATO' }], rows: [] }, [{ CONTATO: null }]]) assert.deepEqual(await comSql(VENDEDOR, 'SELECT TELEFONE CONTATO FROM TGFPAR', vazia), {}, 'sem linha, nada foi entregue');
        assert.deepEqual(await comSql(DIRETOR, 'SELECT VLRNOTA X FROM TGFCAB', [{ X: 10 }]), {});
        for (const v of [null, '']) assert.deepEqual(await comSql(VENDEDOR, 'SELECT TELEFONE CONTATO, CGC_CPF FROM TGFPAR', [{ CONTATO: v, CGC_CPF: CNPJ }]), {}, 'só o CNPJ, que sai para todos');
        // erro do ERP com o valor no texto: é liberação como qualquer outra, e o valor não vai para a auditoria
        const erro = async (pode, texto, args = {}) => (await comProtecao(contexto(pode), { params: { name: 'mge_dbexplorer_query', arguments: args } }, async () => ({ isError: true, content: [{ type: 'text', text: texto }] }), () => assert.fail('recusou'), new WeakMap()));
        const comCpf = await erro(VENDEDOR, `ORA-20101: CPF ${CPF} inválido`); assert.match(comCpf.content[0].text, /529/);
        assert.deepEqual(await medirDepois({ security: LIGADA }, comCpf, {}), { dadosPessoais: { comuns: { CPF_CNPJ: 1 }, sensiveis: {}, liberado: true } });
        assert.match(detalheDoErro(comCpf), /ORA-20101/); assert.doesNotMatch(detalheDoErro(comCpf), /529/);
        assert.match((await soComRegistro(comCpf, Promise.resolve(false))).content[0].text, /auditoria falhou/);
        const sem = await erro(NINGUEM, `ORA-20101: CPF ${CPF} inválido`); assert.doesNotMatch(sem.content[0].text + detalheDoErro(sem), /529/);
        const comum = await erro(VENDEDOR, 'ORA-00942: tabela não existe'); assert.match(detalheDoErro(comum), /não é guardado\. ORA-00942$/); assert.equal(detalheDoErro(await erro(NINGUEM, 'ORA-00942: tabela não existe')), 'ORA-00942: tabela não existe'); assert.equal(await soComRegistro(comum, Promise.resolve(true)), comum); assert.match((await soComRegistro(comum, Promise.resolve(false))).content[0].text, /auditoria falhou/, 'erro de quem tem a permissão espera o registro');
        assert.doesNotMatch(detalheDoErro(await erro(VENDEDOR, 'ORA-01722: 991230496')), /99123/); assert.deepEqual(await medirDepois({ security: { ...LIGADA, dadosPessoais: 'observar' } }, comum, {}), {});
        for (const f of ['62991230496', '6232120496', '5562991230496', '62 99123 0496', '62 9 9123 0496', '(62)991230496', '+55 62 99123.0496', '991230496', '99123-0496', '9 9123-0496', '3212-0496', '3212 0496', '062991230496', '0 62 99123-0496', '(062) 99123-0496', '015 62 99123-0496', '0xx62 99123-0496', '(0XX62)3212-0496']) {
            const x = await erro(VENDEDOR, `ORA-20101: telefone ${f} recusado`); assert.ok(x.content[0].text.includes(f)); assert.ok(!detalheDoErro(x).includes('0496'), f);
            assert.equal((await medirDepois({ security: LIGADA }, x, {})).dadosPessoais?.liberado, true, f); assert.match((await soComRegistro(x, Promise.resolve(false))).content[0].text, /auditoria falhou/);
            const y = await erro(NINGUEM, `ORA-20101: telefone ${f} recusado`); assert.ok(!y.content[0].text.includes('0496'), f);
        }
        // todas as combinações de sinal entre os grupos, de um a três, em cada formato de telefone
        const sinais = ['-', ' ', '.', '/', '_', ':', '|', '–', '\u00a0', ' - ', ' . ', ' / ', '--', ' -', '- ', '  ', ') ', ')-'];
        const formatos = sinais.flatMap((s) => [`3212${s}0496`, `99123${s}0496`, `9${s}9123${s}0496`, `62${s}3212${s}0496`, `62${s}99123${s}0496`, `062${s}3212${s}0496`, `0${s}62${s}99123${s}0496`, `015${s}62${s}3212${s}0496`, `55${s}62${s}99123${s}0496`, `+55${s}62${s}3212${s}0496`]);
        for (const f of formatos) for (const texto of [`telefone ${f} recusado`, `ORA-20101: ${f}`, `tel${f}.`, `[${f}]`]) {
            assert.doesNotMatch((await erro(NINGUEM, texto)).content[0].text, /0496/, texto); const x = await erro(VENDEDOR, texto); assert.ok(x.content[0].text.includes(f));
            assert.equal((await medirDepois({ security: LIGADA }, x, {})).dadosPessoais?.liberado, true, texto); assert.doesNotMatch(detalheDoErro(x), /0496/, texto);
        }
        for (const m of ['notas 4521; 3344', 'anos 2025 - 2026', 'ORA-20101: nota 33692091 recusada', 'período 2025-2026 fechado', 'em 27/12/2026 10:30:45', 'parceiros 4521, 3344', 'valor 12.345.678,90']) assert.equal((await erro(NINGUEM, m)).content[0].text, m);
        for (const v of [CNPJ, '11222333000181', 11222333000181]) assert.deepEqual(await comSql(VENDEDOR, 'SELECT CGC_CPF DOC FROM TGFPAR', [{ DOC: v }]), {}, 'CNPJ com apelido');
        assert.deepEqual(await comSql(VENDEDOR, 'SELECT CGC_CPF DOC FROM TGFPAR', [{ DOC: CNPJ }, { DOC: CPF }]), { dadosPessoais: { comuns: { OUTROS: 1 }, sensiveis: {}, liberado: true } });
        // empresa que não mascara: quem tem a permissão segue a mesma regra de registro; quem não tem, como antes
        const aberta = { mascararDados: false }; const solto = async (pode, r, security = aberta) => comProtecao(contexto(pode, security), { params: { name: 'mge_crud_find', arguments: {} } }, async () => r, () => assert.fail('recusou'), new WeakMap());
        for (const pode of [VENDEDOR, RH, DIRETOR]) for (const security of [aberta, {}, { ...aberta, protegerSegredos: false }]) {
            const x = await solto(pode, { isError: true, content: [{ type: 'text', text: 'ORA-20101: telefone 3212 - 0496' }] }, security); assert.match(x.content[0].text, /0496/); assert.doesNotMatch(detalheDoErro(x), /0496/);
            assert.match((await soComRegistro(x, Promise.resolve(false))).content[0].text, /auditoria falhou/); assert.equal((await medirDepois({ security }, x, {})).dadosPessoais?.liberado, true);
            const y = await solto(pode, { content: [{ type: 'text', text: JSON.stringify(linha) }] }, security); assert.match(y.content[0].text, /62991230496/); assert.equal((await medirDepois({ security }, y, {})).dadosPessoais?.liberado, true); assert.ok((await soComRegistro(y, Promise.resolve(false))).isError);
        }
        const semPode = await solto(NINGUEM, { content: [{ type: 'text', text: JSON.stringify(linha) }] }); assert.deepEqual(await medirDepois({ security: aberta }, semPode, {}), {}); assert.equal(await soComRegistro(semPode, new Promise(() => {})), semPode);
        const apelido = { sql: 'SELECT TELEFONE X FROM TGFPAR' }; const comX = await erro(VENDEDOR, 'ORA-01722: 62991230496', apelido); assert.doesNotMatch(detalheDoErro(comX), /62991/);
        assert.deepEqual(await medirDepois({ security: LIGADA }, comX, apelido), { dadosPessoais: { comuns: { OUTROS: 1 }, sensiveis: {}, liberado: true } });
        // dado liberado só sai com o registro feito; o resto não espera por ele
        const nunca = new Promise(() => {}); const livre = (await pede(contexto(VENDEDOR), {}, { NOMEPARC: 'ANA' }, 'mge_crud_find')).r; assert.equal(await soComRegistro(livre, nunca), livre);
        const solta = (await pede(contexto(VENDEDOR), {}, linha, 'mge_crud_find')).r; assert.equal(await soComRegistro(solta, Promise.resolve(true)), solta);
        for (const falha of [Promise.resolve(false), Promise.resolve(undefined), Promise.reject(new Error('rede'))]) { const x = await soComRegistro(solta, falha); assert.ok(x.isError); assert.doesNotMatch(JSON.stringify(x), /62991|a@b|529/); }
        assert.doesNotMatch(JSON.stringify(await mede(DIRETOR, linha)), /ana|62991|529/i, 'só números');
    },
    async canal() {
        const ok = new Set(['mge_crud_find']); const args = { criteriaExpression: "this.TELEFONE LIKE '%0496'" };
        assert.match(checkChannel('mge_crud_find', args, ok), /Pode ver dados pessoais/); assert.match(checkChannel('mge_crud_find', args, ok, escondeDaPessoa(RH)), /RECUSADO/);
        for (const p of [VENDEDOR, DIRETOR]) assert.equal(checkChannel('mge_crud_find', args, ok, escondeDaPessoa(p)), null);
        for (const c of ["this.SENHA = 'x'", '1 = (SELECT 1 FROM DUAL)']) assert.match(checkChannel('mge_crud_find', { criteriaExpression: c }, ok, false), /RECUSADO/);
    },
    async instrucao() {
        for (const t of [SERVER_INSTRUCTIONS, JSON.stringify(GUIAS['dados-pessoais'])]) assert.match(t, /pediu[^.]*consulte e entregue[^]*não recuse/i);
    },
};
const pedidos = process.argv.slice(2);
for (const nome of pedidos.length ? pedidos : Object.keys(casos)) { await casos[nome](); console.log(`ok ${nome}`); }
