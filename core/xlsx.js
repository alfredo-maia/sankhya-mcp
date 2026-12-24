// Gerador mínimo de .xlsx (zip + XML), sem dependência: números como números, cabeçalho fixo, filtro e
// linha de total com fórmula. Texto vai sempre como texto (nunca vira fórmula, mesmo começando com "=").
import { crc32, deflateRawSync } from 'node:zlib';

const x = (t) => String(t ?? '').replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const letra = (i) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

function zip(arquivos) {
    const partes = []; const central = []; let pos = 0;
    for (const [nome, conteudo] of arquivos) {
        const n = Buffer.from(nome); const cru = Buffer.from(conteudo); const z = deflateRawSync(cru);
        const comum = Buffer.alloc(26); // versão, flags, método, hora, data, crc, tamanhos, nome, extra
        comum.writeUInt16LE(20, 0); comum.writeUInt16LE(0x0800, 2); comum.writeUInt16LE(8, 4); comum.writeUInt16LE(0x21, 8);
        comum.writeUInt32LE(crc32(cru), 10); comum.writeUInt32LE(z.length, 14); comum.writeUInt32LE(cru.length, 18); comum.writeUInt16LE(n.length, 22);
        const fim = Buffer.alloc(14); fim.writeUInt32LE(pos, 10);
        partes.push(Buffer.from('PK\x03\x04'), comum, n, z);
        central.push(Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), comum, fim, n);
        pos += 30 + n.length + z.length;
    }
    const c = Buffer.concat(central); const f = Buffer.alloc(22); f.write('PK\x05\x06', 'latin1');
    f.writeUInt16LE(arquivos.length, 8); f.writeUInt16LE(arquivos.length, 10); f.writeUInt32LE(c.length, 12); f.writeUInt32LE(pos, 16);
    return Buffer.concat([...partes, c, f]);
}

// estilos: 0 normal, 1 cabeçalho, 2 reais, 3 número, 4 %, em negrito para o total (5 texto, 6, 7, 8), 9 e 10 inteiro
const ESTILO = { texto: 0, reais: 2, numero: 3, pct: 4, inteiro: 9 }; const TOTAL = { texto: 5, reais: 6, numero: 7, pct: 8, inteiro: 10 };
const xf = (fmt, fonte, extra = '') => `<xf numFmtId="${fmt}" fontId="${fonte}" fillId="${extra ? 2 : 0}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"${extra}`;
const STYLES = `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;R$&quot;\\ #,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF7"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="11">${xf(0, 0)}/>${xf(0, 1, ' applyFill="1"')}/>${xf(164, 0)}/>${xf(4, 0)}/>${xf(10, 0)}/>${xf(0, 1)}/>${xf(164, 1)}/>${xf(4, 1)}/>${xf(10, 1)}/>${xf(3, 0)}/>${xf(3, 1)}/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function celula(ref, v, estilo, formula) {
    if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}" s="${estilo}">${formula ? `<f>${formula}</f>` : ''}<v>${v}</v></c>`;
    return v == null || v === '' ? '' : `<c r="${ref}" s="${estilo}" t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
}

function aba({ colunas, linhas, total }) {
    const larg = colunas.map((c, i) => Math.min(60, Math.max(10, c.nome.length + 3, ...linhas.slice(0, 500).map((l) => (typeof l[i] === 'number' ? 16 : String(l[i] ?? '').length + 2)))));
    const linha = (n, cels) => `<row r="${n}">${cels.join('')}</row>`;
    const fim = linhas.length + 1; const area = `A1:${letra(colunas.length - 1)}${fim}`;
    const corpo = [linha(1, colunas.map((c, i) => celula(`${letra(i)}1`, c.nome, 1))),
        ...linhas.map((l, k) => linha(k + 2, l.map((v, i) => celula(`${letra(i)}${k + 2}`, v, ESTILO[colunas[i].tipo] ?? 0)))),
        ...(total ? [linha(fim + 1, total.map((v, i) => celula(`${letra(i)}${fim + 1}`, v, TOTAL[colunas[i].tipo] ?? 5, typeof v === 'number' ? `SUM(${letra(i)}2:${letra(i)}${fim})` : null)))] : [])];
    return `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${larg.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${corpo.join('')}</sheetData>${linhas.length ? `<autoFilter ref="${area}"/>` : ''}</worksheet>`;
}

/** abas: [{ nome, colunas: [{ nome, tipo: texto|reais|numero|inteiro|pct }], linhas: [[...]], total?: [...] }] → Buffer */
export function gerarXlsx(abas) {
    const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'; const P = 'http://schemas.openxmlformats.org/package/2006'; const M = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
    const h = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    return zip([
        ['[Content_Types].xml', `${h}<Types xmlns="${P}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${M}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${M}.styles+xml"/>${abas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${M}.worksheet+xml"/>`).join('')}</Types>`],
        ['_rels/.rels', `${h}<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
        ['xl/workbook.xml', `${h}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><sheets>${abas.map((a, i) => `<sheet name="${x(a.nome.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
        ['xl/_rels/workbook.xml.rels', `${h}<Relationships xmlns="${P}/relationships">${abas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${abas.length + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
        ['xl/styles.xml', h + STYLES],
        ...abas.map((a, i) => [`xl/worksheets/sheet${i + 1}.xml`, h + aba(a)]),
    ]);
}
