// Negação sobre campo de ligação (#181): NOT (Parceiro.X ...) traduzido para subconsulta inclui a linha
// sem a ligação, que o certo deixaria de fora, e a soma sai errada sem aviso. Toda forma é recusada.
// Uso: node tests/crud-ligacao-negacao.test.js [recusa|comentario|continua|ferramentas]; sem nome, roda todos.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { traduzirLigacoes } from '../core/crud-ligacao.js';

const resolver = async (_, ligacao) => (ligacao === 'Parceiro'
    ? { tabela: 'TGFPAR', pares: [{ orig: 'CODPARC', dest: 'CODPARC' }], campos: ['EMAIL', 'ATIVO', 'CODCID'] } : null);
const tr = (e) => traduzirLigacoes(e, 'CabecalhoNota', resolver);
const sub = (cond) => `this.CODPARC IN (SELECT CODPARC FROM TGFPAR WHERE ${cond})`;

async function recusados(filtros) {
    for (const e of filtros) {
        const { erro } = await tr(e);
        assert.ok(erro, `devia recusar: ${e}`);
        assert.match(erro, /não traduz com segurança/, e);
        assert.match(erro, /Escreva como subconsulta: this\.CODPARC IN \(SELECT CODPARC FROM TGFPAR WHERE <condição com \w+>\)/, e);
    }
}

const casos = {
    recusa: () => recusados([
        'NOT Parceiro.EMAIL LIKE ?',
        'NOT (Parceiro.EMAIL LIKE ?)',
        'NOT(Parceiro.EMAIL LIKE ?)',
        'not (this.Parceiro.EMAIL LIKE ?)',
        'NOT ((Parceiro.EMAIL LIKE ?))',
        'NOT (this.CODEMP = 1 AND Parceiro.EMAIL LIKE ?)',
        'NOT ((this.CODEMP = 1 OR this.CODEMP = 2) AND Parceiro.EMAIL LIKE ?)',
        'this.CODEMP = 1 AND NOT (Parceiro.EMAIL LIKE ?)',
        "Parceiro.ATIVO = 'S' AND NOT (Parceiro.EMAIL LIKE ?)",
        'NOT (NOT (Parceiro.EMAIL LIKE ?))',
    ]),
    comentario: () => recusados([
        'NOT /* x */ (Parceiro.EMAIL LIKE ?)',
        'NOT -- AND\n (Parceiro.EMAIL LIKE ?)',
        'NOT -- AND\n Parceiro.EMAIL LIKE ?',
        'NOT ( /* ) */ Parceiro.EMAIL LIKE ?)',
        'NOT ( -- )\n Parceiro.EMAIL LIKE ?)',
    ]),
    async continua() {
        for (const [de, para] of [
            ["Parceiro.ATIVO NOT IN ('N')", sub("ATIVO NOT IN ('N')")],
            ['Parceiro.EMAIL NOT LIKE ?', sub('EMAIL NOT LIKE ?')],
            ['Parceiro.EMAIL IS NOT NULL', sub('EMAIL IS NOT NULL')],
            ['((Parceiro.EMAIL LIKE ?))', `((${sub('EMAIL LIKE ?')}))`],
            ['NOT (this.CODEMP = 1) AND Parceiro.EMAIL LIKE ?', `NOT (this.CODEMP = 1) AND ${sub('EMAIL LIKE ?')}`],
            ['Parceiro.EMAIL LIKE ? AND NOT (this.CODEMP = 1)', `${sub('EMAIL LIKE ?')} AND NOT (this.CODEMP = 1)`],
            ['NOT (this.CODEMP = 1) AND (this.CODEMP = 2 OR Parceiro.EMAIL LIKE ?)', `NOT (this.CODEMP = 1) AND (this.CODEMP = 2 OR ${sub('EMAIL LIKE ?')})`],
            ['NOT EXISTS (SELECT 1 FROM TGFITE) AND Parceiro.EMAIL LIKE ?', `NOT EXISTS (SELECT 1 FROM TGFITE) AND ${sub('EMAIL LIKE ?')}`],
            ["this.OBSERVACAO = 'NOT (' AND Parceiro.EMAIL LIKE ?", `this.OBSERVACAO = 'NOT (' AND ${sub('EMAIL LIKE ?')}`],
        ]) {
            const r = await tr(de);
            assert.equal(r.erro, undefined, de);
            assert.equal(r.expressao, para, de);
        }
    },
    async ferramentas() {
        const dir = mkdtempSync(path.join(tmpdir(), 'crud-ligacao-negacao-'));
        try {
            Object.assign(process.env, { INFISICAL_CLIENT_ID: '', INFISICAL_CLIENT_SECRET: '', SANKHYA_TARGET: 'SOCIAL',
                SANKHYA_MGE_PASS: 'test-only', SANKHYA_LOG_PATH: path.join(dir, 'audit.log'), SANKHYA_QUERY_STRATEGY: 'direct',
                SANKHYA_COOKIES_PATH: path.join(dir, 'cookies.json'), SANKHYA_BASE_URL: 'http://127.0.0.1:9' });
            const { default: axios } = await import('axios');
            const { setCachedSession } = await import('../core/session.js');
            const { default: crud } = await import('../tools/dbexplorer-crud.js');
            const { default: resumo } = await import('../tools/crud-resumo.js');
            setCachedSession({ jsessionid: 'sessao-teste', obtainedAt: Date.now() });
            let enviados = 0;
            const tabela = (cols, rows) => ({ status: 200, data: { status: '1', responseBody: { fieldsMetadata: cols.map((name) => ({ name })), rows } } });
            axios.post = async (url, body) => {
                if (/loadRecords/.test(url)) {
                    enviados++;
                    return { status: 200, data: '<serviceResponse status="1"><responseBody><entities total="0"></entities></responseBody></serviceResponse>' };
                }
                const { sql } = (typeof body === 'string' ? JSON.parse(body) : body).requestBody;
                if (/TDDLGC/.test(sql)) return tabela(['NOMETAB', 'ORIG', 'DEST'], [['TGFPAR', 'CODPARC', 'CODPARC']]);
                if (/FROM TDDCAM WHERE NOMETAB = 'TGFPAR'$/.test(sql)) return tabela(['NOMECAMPO'], [['CODPARC'], ['EMAIL']]);
                if (/FROM TDDINS/.test(sql)) return tabela(['NOMETAB'], [['TGFCAB']]);
                if (/USER_CONSTRAINTS/.test(sql)) return tabela(['COLUMN_NAME'], [['NUNOTA']]);
                if (/SELECT TIPCAMPO FROM TDDCAM/.test(sql)) return tabela(['TIPCAMPO'], [['I']]);
                throw new Error(`SQL inesperado: ${sql}`);
            };
            const ler = crud.find((t) => t.definition.name === 'mge_crud_load_records');
            const base = { rootEntity: 'CabecalhoNota', fieldset: 'NUNOTA' };
            // controle: sem a negação, o mesmo filtro chega ao Sankhya
            const ok = await ler.handler({ ...base, criteriaExpression: "Parceiro.EMAIL LIKE 'a%'" });
            assert.ok(!ok.isError, ok.content?.[0]?.text);
            assert.equal(enviados, 1);
            const negado = "NOT (Parceiro.EMAIL LIKE 'a%')";
            for (const [nome, chamar] of [
                ['load_records', () => ler.handler({ ...base, criteriaExpression: negado })],
                ['load_records todas', () => ler.handler({ ...base, criteriaExpression: negado, todas: true })],
                ['resumir', () => resumo[0].handler({ rootEntity: 'CabecalhoNota', criteriaExpression: negado, somar: ['VLRNOTA'] })],
            ]) {
                const r = await chamar();
                assert.equal(r.isError, true, nome);
                assert.match(r.content[0].text, /não traduz com segurança/, nome);
                assert.equal(enviados, 1, `${nome}: recusa antes de chamar o Sankhya`);
            }
        } finally { rmSync(dir, { recursive: true, force: true }); }
    },
};

const pedido = process.argv[2];
assert.ok(!pedido || Object.hasOwn(casos, pedido), `caso desconhecido: ${pedido}`);
for (const nome of pedido ? [pedido] : Object.keys(casos)) { await casos[nome](); console.log(`crud-ligacao-negacao ${nome}: ok`); }
process.exit(0);
