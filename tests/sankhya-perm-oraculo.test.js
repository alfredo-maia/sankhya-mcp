// Testa o oráculo "sem login" (core/sankhya-perm-oraculo.js).
// 1) lerFolha com respostas REAIS do serviço capturadas na homologação da Social e na Zapi.
// 2) compararUsuario contra um Sankhya falso escrito a partir do código Java 4.36
//    (MGEAuthorizationManager.getMGEResourceAuthorization + PermissaoAcessoSPBean), sem usar o motor.
//    O oráculo tem que dar 0 divergência com dados iguais e ACUSAR cada sabotagem do motor;
//    um oráculo que nunca diverge não prova nada.
process.env.TZ = 'America/Sao_Paulo';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    lerFolha, esperadoFolhaUsuario, esperadoFolhaGrupo, efetivoSankhya, compararUsuario,
} from '../core/sankhya-perm-oraculo.js';

const fx = (n) => readFileSync(new URL(`./fixtures/permissao-folha/${n}.xml`, import.meta.url), 'utf8');

// ---- 1. respostas reais ----
assert.deepEqual(lerFolha(fx('social-usuario-linha-propria')), { allow: true, group: false }); // ACESSO 200 do próprio usuário
assert.deepEqual(lerFolha(fx('social-usuario-so-grupo')), { allow: false, group: true });     // só linha do grupo
assert.deepEqual(lerFolha(fx('social-grupo')), { allow: true, group: false });               // grupo 12, ACESSO 201
assert.deepEqual(lerFolha(fx('social-usuario-tela-vazia')), { allow: false, group: false }); // nenhuma linha
assert.deepEqual(lerFolha(fx('zapi-sup')), { allow: true, group: true });                    // SUP
// a ação "CONSULTEDZ" (especial) não pode ser confundida com C
assert.match(fx('social-usuario-tela-vazia'), /sigla="CONSULTEDZ"/);
assert.deepEqual(lerFolha(fx('social-usuario-linha-propria'), 'I'), { allow: false, group: false });
// ação especial que começa com "C" vindo ANTES da C (no Sankhya, especiais vêm depois; aqui a ordem é invertida de propósito)
assert.deepEqual(lerFolha('<serviceResponse status="1"><accesses><access sigla="CONSULTEDZ" allow="S" group="S"/><access sigla="C" allow="N" group="N"/></accesses></serviceResponse>'), { allow: false, group: false });
// ordem dos atributos não importa
assert.deepEqual(lerFolha('<serviceResponse status="1"><accesses><access group="S" allow="N" sigla="C"/></accesses></serviceResponse>'), { allow: false, group: true });
// erro do Sankhya, resposta truncada ou sem a ação viram erro, nunca "sem acesso" nem "com acesso"
assert.ok(lerFolha('<serviceResponse status="0"><statusMessage>x</statusMessage></serviceResponse>').erro);
assert.ok(lerFolha('').erro);
assert.ok(lerFolha('<html>login</html>').erro);
assert.ok(lerFolha('<serviceResponse status="1"><accesses><access sigla="I" allow="S" group="S"/></accesses></serviceResponse>').erro);
assert.ok(lerFolha('<serviceResponse status="1"><accesses><access sigla="C" allow="?" group="S"/></accesses></serviceResponse>').erro);

// ---- 2. esperado pelo motor ----
const linhas = [
    { IDACESSO: 'tela.usuario', CODUSU: 7, CODGRUPO: 0, ACESSO: '200' },  // C, sem usar grupo
    { IDACESSO: 'tela.usuario', CODUSU: 0, CODGRUPO: 1, ACESSO: '0' },
    { IDACESSO: 'tela.grupo', CODUSU: 0, CODGRUPO: 1, ACESSO: '201' },
    { IDACESSO: 'tela.anula', CODUSU: 7, CODGRUPO: 0, ACESSO: '0' },      // linha do usuário anula o grupo
    { IDACESSO: 'tela.anula', CODUSU: 0, CODGRUPO: 1, ACESSO: '200' },
    { IDACESSO: 'tela.usagrupo', CODUSU: 7, CODGRUPO: 0, ACESSO: '800' }, // manda usar o grupo
    { IDACESSO: 'tela.usagrupo', CODUSU: 0, CODGRUPO: 1, ACESSO: '200' },
    { IDACESSO: 'tela.outrogrupo', CODUSU: 0, CODGRUPO: 9, ACESSO: '200' }, // grupo de que o usuário não é
    { IDACESSO: 'tela.nova.legado', CODUSU: 0, CODGRUPO: 1, ACESSO: '200' },
];
const u = { codUsu: 7, grupos: [1], linhas, legado: { 'tela.nova': 'tela.nova.legado' } };
assert.deepEqual(esperadoFolhaUsuario('tela.usuario', u), { allow: true, group: false, tela: 'tela.usuario' });
assert.deepEqual(esperadoFolhaUsuario('tela.grupo', u), { allow: false, group: true, tela: 'tela.grupo' });
assert.deepEqual(esperadoFolhaUsuario('tela.anula', u), { allow: false, group: false, tela: 'tela.anula' });
assert.deepEqual(esperadoFolhaUsuario('tela.usagrupo', u), { allow: false, group: true, tela: 'tela.usagrupo' });
assert.deepEqual(esperadoFolhaUsuario('tela.outrogrupo', u), { allow: false, group: false, tela: 'tela.outrogrupo' });
assert.deepEqual(esperadoFolhaUsuario('tela.nova', u), { allow: false, group: true, tela: 'tela.nova.legado' });
assert.deepEqual(esperadoFolhaUsuario('tela.qualquer', { ...u, codUsu: 0 }), { allow: true, group: true, tela: 'tela.qualquer' });
assert.deepEqual(esperadoFolhaGrupo('tela.grupo', 1, linhas), { allow: true, group: false });
assert.deepEqual(esperadoFolhaGrupo('tela.grupo', 9, linhas), { allow: false, group: false });
assert.deepEqual(esperadoFolhaGrupo('tela.usuario', 1, linhas), { allow: false, group: false });
assert.equal(efetivoSankhya({ allow: true, group: false }, []), true);
assert.equal(efetivoSankhya({ allow: false, group: false }, [{ allow: true }]), false);
assert.equal(efetivoSankhya({ allow: false, group: true }, [{ allow: false }, { allow: true }]), true);
assert.equal(efetivoSankhya({ allow: false, group: true }, [{ allow: false }]), false);

// ---- 3. Sankhya falso, escrito a partir do Java (não usa o motor) ----
// banco: {grupoPrincipal, adicionais:[{CODGRUPO,DATAINICIO,DATAFIM}], tddper:[...], legado:{}}, hoje 'YYYY-MM-DD'
function sankhyaFalso(banco) {
    const hoje = banco.hoje;
    const gruposDe = (cu) => {
        const gs = [banco.grupoPrincipal[cu] ?? 0];
        for (const a of banco.adicionais[cu] ?? []) if (a.DATAINICIO && a.DATAINICIO <= hoje && (!a.DATAFIM || hoje <= a.DATAFIM)) gs.push(a.CODGRUPO);
        return gs;
    };
    const acessoUsu = (rid, cu) => banco.tddper.find((l) => l.IDACESSO === rid && l.CODUSU === cu && l.CODGRUPO === 0)?.ACESSO || null;
    const acessosGrp = (rid, gs) => banco.tddper.filter((l) => l.IDACESSO === rid && l.CODUSU === 0 && gs.includes(l.CODGRUPO)).map((l) => l.ACESSO || null);
    const xml = (allow, group) => `<?xml version="1.0"?><serviceResponse serviceName="PermissaoAcessoSP.getXMLPermissaoAcessoFolha" status="1"><responseBody><accesses><access sigla="T" ehTodos="S" allow="N" group="N"/><access name="Consultar" sigla="C" repass="N" allow="${allow ? 'S' : 'N'}" group="${group ? 'S' : 'N'}"/></accesses></responseBody></serviceResponse>`;
    const C = 9n; // (4-1)*3
    const b = (hex, i) => ((BigInt(`0x${hex}`) >> i) & 1n) === 1n;
    return async (rid, alvo) => {
        banco.chamadas = (banco.chamadas ?? 0) + 1;
        if (banco.falhaEm === rid) return '<serviceResponse status="0"><statusMessage>erro</statusMessage></serviceResponse>';
        if (alvo.codGrupo !== undefined) { // getMGEResourceGroupAuthorization: sem legado
            const a = acessosGrp(rid, [alvo.codGrupo])[0];
            return a ? xml(b(a, C), b(a, C + 2n)) : xml(false, false);
        }
        const cu = alvo.codUsu;
        if (cu === 0) return xml(true, true);
        const gs = gruposDe(cu);
        let au = acessoUsu(rid, cu); let ag = acessosGrp(rid, gs);
        if (au === null && ag.length === 0 && banco.legado[rid]) { au = acessoUsu(banco.legado[rid], cu); ag = acessosGrp(banco.legado[rid], gs); }
        if (au === null && ag.length === 0) return xml(false, false); // só G/O → C ausente → Dominio(false,false,false)
        if (au === null) return xml(false, true);                     // Dominio(): grupo = true
        return xml(b(au, C), b(au, C + 2n));
    };
}

const banco = {
    hoje: '2026-12-06',
    grupoPrincipal: { 7: 1 },
    adicionais: { 7: [
        { CODGRUPO: 2, DATAINICIO: '2026-12-06', DATAFIM: null },        // vigente desde hoje
        { CODGRUPO: 3, DATAINICIO: '2026-01-01', DATAFIM: '2026-12-05' }, // venceu ontem
    ] },
    tddper: [
        ...linhas.map((l) => ({ ...l })),
        { IDACESSO: 'tela.adicional', CODUSU: 0, CODGRUPO: 2, ACESSO: '200' },
        { IDACESSO: 'tela.vencido', CODUSU: 0, CODGRUPO: 3, ACESSO: '200' },
        { IDACESSO: 'tela.dois', CODUSU: 0, CODGRUPO: 1, ACESSO: '9' },
        { IDACESSO: 'tela.dois', CODUSU: 0, CODGRUPO: 2, ACESSO: '200' }, // OR entre grupos
    ],
    legado: { 'tela.nova': 'tela.nova.legado' },
};
const telas = [...new Set([...banco.tddper.map((l) => l.IDACESSO), 'tela.nova', 'tela.sem.nada'])];
const { gruposDoUsuario } = await import('../core/sankhya-perm.js');
const uReal = {
    codUsu: 7,
    grupos: gruposDoUsuario({ codGrupo: 1, adicionais: banco.adicionais[7], hoje: new Date(2026, 11, 6, 23, 30) }),
    linhas: banco.tddper,
    legado: banco.legado,
};
assert.deepEqual(uReal.grupos, [1, 2]);

// 3a. motor correto: tudo igual
let r = await compararUsuario({ u: uReal, telas, folha: sankhyaFalso(banco) });
assert.equal(r.erros, 0);
assert.equal(r.divergencias.length, 0, JSON.stringify(r.divergencias));
assert.equal(r.comparadas, telas.length);
assert.equal(r.iguais, telas.length);
// usuario, grupo, usagrupo, nova.legado, nova (pelo legado), adicional, dois
assert.equal(r.liberadasSankhya, 7);

// 3b. sabotagens do motor: cada uma tem que aparecer como divergência
const sabota = async (motorU) => compararUsuario({ u: uReal, telas, folha: sankhyaFalso(banco), motorU });
const rids = (x) => x.divergencias.map((d) => d.rid).sort();

// ignora a linha do próprio usuário (sobrescrita)
r = await sabota({ ...uReal, linhas: uReal.linhas.filter((l) => Number(l.CODUSU) === 0) });
// (tela.usagrupo não muda: a linha "800" só manda usar o grupo, o mesmo que não ter linha)
assert.deepEqual(rids(r), ['tela.anula', 'tela.usuario']);
assert.equal(r.divergencias.find((d) => d.rid === 'tela.anula').tipo, 'decisao'); // liberaria o que o usuário anulou

// esquece o grupo adicional vigente
r = await sabota({ ...uReal, grupos: [1] });
assert.deepEqual(rids(r), ['tela.adicional', 'tela.dois']);

// considera o grupo vencido (o erro de data do PR #92): acusado pelo "usuario" (tela que o Sankhya vê vazia)
r = await sabota({ ...uReal, grupos: [1, 2, 3] });
assert.deepEqual(rids(r), ['tela.vencido']);
assert.equal(r.divergencias[0].tipo, 'decisao');

// ignora a tela legada
r = await sabota({ ...uReal, legado: {} });
assert.deepEqual(rids(r), ['tela.nova']);

// trata o usuário como SUP
r = await sabota({ ...uReal, codUsu: 0 });
assert.ok(r.divergencias.length >= 4);

// 3c. divergência só no "usuario" (decisão igual): o Sankhya acha que o usuário é de um grupo que nós não achamos,
// mas nesse grupo a tela não dá C. A decisão bate, mas a diferença de grupos tem que aparecer.
const banco2 = { ...banco, tddper: [...banco.tddper, { IDACESSO: 'tela.so9', CODUSU: 0, CODGRUPO: 3, ACESSO: '9' }] };
banco2.adicionais = { 7: [...banco.adicionais[7].slice(0, 1), { CODGRUPO: 3, DATAINICIO: '2026-01-01', DATAFIM: null }] };
r = await compararUsuario({ u: uReal, telas: ['tela.so9'], folha: sankhyaFalso(banco2) });
assert.deepEqual(r.divergencias.map((d) => [d.rid, d.tipo]), [['tela.so9', 'usuario']]);

// 3c'. tela legada sozinha (sem cache): o grupo tem que ser perguntado na tela legada, como faz o Sankhya
r = await compararUsuario({ u: uReal, telas: ['tela.nova'], folha: sankhyaFalso(banco) });
assert.deepEqual([r.iguais, r.divergencias.length, r.liberadasSankhya], [1, 0, 1]);

// 3d. erro do Sankhya numa tela: conta como erro, não como igual
r = await compararUsuario({ u: uReal, telas, folha: sankhyaFalso({ ...banco, falhaEm: 'tela.grupo' }) });
assert.equal(r.erros, 1);
assert.equal(r.comparadas, telas.length - 1);
assert.match(r.amostraErros[0], /^tela\.grupo: status 0/);

// 3e. falha só na consulta do grupo também é erro
const falhaGrupo = async (rid, alvo) => (alvo.codGrupo !== undefined ? 'timeout' : sankhyaFalso(banco)(rid, alvo));
r = await compararUsuario({ u: uReal, telas: ['tela.grupo'], folha: falhaGrupo });
assert.deepEqual([r.erros, r.comparadas], [1, 0]);

// 3f. cache dos grupos: cada (tela, grupo) é perguntado uma vez só
const contado = { ...banco, chamadas: 0 };
const cache = new Map();
await compararUsuario({ u: uReal, telas, folha: sankhyaFalso(contado), cacheGrupo: cache });
const primeira = contado.chamadas;
await compararUsuario({ u: uReal, telas, folha: sankhyaFalso(contado), cacheGrupo: cache });
assert.equal(contado.chamadas - primeira, telas.length); // segunda rodada: só as chamadas do usuário

console.log('sankhya-perm-oraculo: ok');
