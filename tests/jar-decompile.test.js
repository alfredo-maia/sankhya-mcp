// Descompilação de JAR (#154), com ERP e JADX simulados: nenhuma chamada real.
process.env.SANKHYA_DB_TYPE = 'oracle';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(tmpdir(), 'sankhya-descompilar-'));
const falso = path.join(dir, 'java');
const chamadas = path.join(dir, 'chamadas.log');
Object.assign(process.env, { TMPDIR: dir, INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'SOCIAL', SANKHYA_MGE_PASS: 'segredo-de-teste',
    SANKHYA_ALLOW_WRITE: 'false', SANKHYA_LOG_PATH: path.join(dir, 'audit.log'), SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'),
    SANKHYA_JADX_JAVA: falso, SANKHYA_JADX_JAR: falso });

// JADX simulado: anota argumentos e ambiente e grava o fonte na pasta pedida em -d
const jadx = (corpo) => fs.writeFileSync(falso, `#!/bin/sh\necho "$@" >> '${chamadas}'\nenv >> '${chamadas}'\nwhile [ "$1" != "-d" ]; do shift; done\nS="$2/sources"\n${corpo}\n`, { mode: 0o755 });
const NORMAL = `mkdir -p "$S/br/com/x/a" "$S/br/com/x/b" "$S/br/com/x/shaded/okio"
printf 'package br.com.x.a;\\npublic class Botao implements AcaoRotinaJava {\\n  String t = "TGFFIN";\\n}\\n' > "$S/br/com/x/a/Botao.java"
printf 'package br.com.x.a;\\npublic class Ev extends Base implements EventoProgramavelJava {\\n /* JADX WARN: Code duplicated */\\n}\\n' > "$S/br/com/x/a/Ev.java"
printf 'class Util {}\\n' > "$S/br/com/x/a/Util.java"
printf 'class Util { /* Method not decompiled: x */ }\\n' > "$S/br/com/x/b/Util.java"
printf 'class Buffer { String t = "tgffin"; }\\n' > "$S/br/com/x/shaded/okio/Buffer.java"
i=0; while [ $i -lt 900 ]; do echo "linha $i ........................................................"; i=$((i+1)); done > "$S/br/com/x/a/Grande.java"
exit 1`;

const { default: axios } = await import('axios');
const original = { get: axios.get, post: axios.post };
try {
    const { criarZip, descompilar, lerClasse, resumoCurto } = await import('../core/jar-decompile.js');
    const { entradasZip, conferirZip } = await import('../core/jar-download.js');
    const { default: tools } = await import('../tools/modulos.js');
    const { setCachedSession } = await import('../core/session.js');
    const { READ_TOOLS } = await import('../core/tool-policy.js');
    const { TELAS_DA_FERRAMENTA } = await import('../core/perm-guard.js');
    const { checkBlocked, compileBlocked } = await import('../core/table-guard.js');
    const { callOptionsFor } = await import('../core/tool-timeouts.js');
    const { GUIAS } = await import('../core/guias.js');
    const h = (n) => tools.find((t) => t.definition.name === n).handler;
    const NOMES = ['mge_modulo_descompilar_jar', 'mge_modulo_ler_classe', 'mge_modulo_buscar_codigo'];
    const [desc, ler, buscar] = NOMES.map(h);

    const jar = criarZip([['br/com/x/a/Botao.class', Buffer.from('x')], ['sql/criar.sql', Buffer.from('CREATE TABLE AD_X')],
        ['../fora.sql', Buffer.from('fuga')], ['/abs.sql', Buffer.from('fuga')], ['logo.png', Buffer.from('png')]]);
    assert.deepEqual(conferirZip(jar), { entradas: 5, classes: 1 }, 'o ZIP gerado passa na conferência');
    let gets = 0;
    axios.post = async (url) => { assert.match(url, /DbExplorerSP/, 'só leitura'); return { status: 200, data: { status: '1', responseBody: { rows: [['mod.jar', jar.length]] } } }; };
    axios.get = async () => { gets++; return { status: 200, data: jar }; };
    setCachedSession({ jsessionid: 'sessao', obtainedAt: Date.now() });

    jadx(NORMAL);
    const r = await desc({ codModulo: 1, codJar: 1 });
    assert.ok(!r.isError, r.content[0].text);
    const info = JSON.parse(r.content[0].text);
    assert.deepEqual([info.classes, info.classesDeBibliotecas, info.reaproveitado], [5, 1, false]);
    assert.deepEqual([info.botoes, info.eventos], [['br.com.x.a.Botao'], ['br.com.x.a.Ev']]);
    assert.deepEqual([info.comAvisos, info.metodosNaoDescompilados], [['br.com.x.a.Ev'], ['br.com.x.b.Util']]);
    assert.deepEqual(info.recursos, ['recursos/sql/criar.sql'], 'só texto, e sem caminho que escapa da pasta');
    assert.equal(r.content[1].resource.uri, 'snkia-arquivo:mod-fonte.zip');
    const nomes = [...entradasZip(Buffer.from(r.content[1].resource.blob, 'base64'))].map((e) => e.nome);
    assert.ok(nomes.includes('br/com/x/a/Botao.java') && nomes.includes('recursos/sql/criar.sql'));

    // processo isolado: teto de memória e nenhum segredo do MCP
    const log = fs.readFileSync(chamadas, 'utf8');
    assert.match(log, /-Xmx768m/);
    assert.ok(!/segredo-de-teste|SANKHYA_|INFISICAL/.test(log), 'o JADX não recebe as variáveis do MCP');

    // segunda vez: reaproveita, sem rodar o JADX de novo
    const vezes = () => fs.readFileSync(chamadas, 'utf8').split('jadx.cli.JadxCLI').length - 1;
    assert.equal(JSON.parse((await desc({ codModulo: 1, codJar: 1 })).content[0].text).reaproveitado, true);
    assert.equal(vezes(), 1);

    // ler e buscar não voltam ao ERP
    const antes = gets, sha256 = info.sha256;
    const texto = async (a) => { const x = await ler({ sha256, ...a }); return [!!x.isError, x.content[0].text]; };
    for (const classe of ['br.com.x.a.Botao', 'Botao', 'botao', 'br/com/x/a/Botao.java', 'br.com.x.a.Botao$1']) {
        const [erro, t] = await texto({ classe }); assert.ok(!erro, t); assert.match(t, /3\t {2}String t = "TGFFIN"/);
    }
    assert.match((await texto({ classe: 'recursos/sql/criar.sql' }))[1], /CREATE TABLE AD_X/);
    assert.match((await texto({ classe: 'Util' }))[1], /há 2 arquivos/);
    for (const classe of ['../../../../etc/passwd', '/etc/passwd', 'NaoExiste']) assert.match((await texto({ classe }))[1], /não existe neste JAR/);
    const p1 = (await texto({ classe: 'Grande' }))[1], p2 = (await texto({ classe: 'Grande', parte: 2 }))[1];
    assert.match(p1, /parte 1 de 2|parte 1 de 3/); assert.ok(!p1.includes('linha 899') && p2.length > 100);
    assert.match((await texto({ classe: 'Grande', parte: 99 }))[1], /parte\(s\)/);
    const busca = async (a) => JSON.parse((await buscar({ sha256, ...a })).content[0].text);
    assert.deepEqual((await busca({ texto: 'tgffin' })).achados, ['br/com/x/a/Botao.java:3: String t = "TGFFIN";']);
    assert.equal((await busca({ texto: 'tgffin', incluirBibliotecas: true })).total, 2);
    const muitos = await busca({ texto: 'linha', limite: 5 }); assert.deepEqual([muitos.total, muitos.mostrados], [900, 5]);
    assert.equal(gets, antes);
    assert.match((await buscar({ sha256: 'f'.repeat(64), texto: 'abc' })).content[0].text, /mge_modulo_descompilar_jar/);
    assert.equal((await buscar({ sha256, texto: 'a' })).isError, true);

    // falhas: mensagem clara, trava solta e nada deixado em disco
    const trava = path.join(dir, 'snkia-jadx.lock');
    const outro = (n) => criarZip([[`A${n}.class`, Buffer.from(String(n))]]);
    jadx('echo "deu ruim" >&2; exit 2');
    await assert.rejects(descompilar(outro(1)), /JADX falhou: deu ruim/);
    jadx('exit 3'); await assert.rejects(descompilar(outro(2)), /sem memória/);
    jadx('exit 0'); await assert.rejects(descompilar(outro(3)), /não tem classes/);
    assert.ok(!fs.existsSync(trava));
    const raiz = fs.readdirSync(dir).find((n) => n.startsWith('snkia-jadx-'));
    assert.equal(fs.readdirSync(path.join(dir, raiz)).length, 1, 'só o JAR que deu certo');
    process.env.SANKHYA_JADX_JAR = path.join(dir, 'nao-existe');
    await assert.rejects(descompilar(outro(4)), /não está instalado/);
    process.env.SANKHYA_JADX_JAR = falso;

    // trava de processo morto é descartada; chamadas simultâneas do mesmo JAR rodam o JADX uma vez
    fs.writeFileSync(trava, '99999999'); jadx(NORMAL);
    const v = vezes();
    const dois = await Promise.all([descompilar(outro(5)), descompilar(outro(5))]);
    assert.deepEqual(dois.map((d) => d.doCache).sort(), [false, true]); assert.equal(vezes(), v + 1);

    // guarda só os 5 mais recentes
    for (let n = 6; n <= 10; n++) await descompilar(outro(n));
    assert.throws(() => lerClasse(sha256, 'Botao'), /não está descompilado/);
    assert.equal(fs.readdirSync(path.join(dir, raiz)).length, 5);

    // JAR enorme: as listas do resumo são cortadas e dizem quanto faltou
    const curto = resumoCurto({ classes: 9, eventos: Array(100).fill('E'), pacotes: Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`p${i}`, i])) });
    assert.deepEqual([curto.eventos.length, curto.eventos.at(-1), Object.keys(curto.pacotes).length, curto.classes], [61, '… e mais 40', 61, 9]);

    // travas e registros
    for (const n of NOMES) {
        assert.ok(READ_TOOLS.has(n)); assert.deepEqual(TELAS_DA_FERRAMENTA[n][0], ['br.com.sankhya.core.cfg.modulo.java']);
        assert.match(await checkBlocked(n, {}, compileBlocked(['TSI*'])), /TSIJAR/); assert.ok(GUIAS.descompilar.includes(n));
    }
    assert.ok(callOptionsFor('mge_modulo_descompilar_jar'));
    console.log('jar-decompile: ok');
} finally {
    Object.assign(axios, original);
    fs.rmSync(dir, { recursive: true, force: true });
}
