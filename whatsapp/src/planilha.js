// Lê planilha recebida (.xlsx e .csv) sem dependência e resume para o assistente. As somas são feitas
// aqui, por código, sobre TODAS as linhas lidas: a IA não soma linha a linha.
// O arquivo vem de fora: tamanho descompactado, linhas e colunas têm teto, e a leitura do XML é linear.
import { inflateRawSync } from 'node:zlib';

const MAX_PARTE = 40 * 1024 * 1024; const MAX_ABERTO = 80 * 1024 * 1024;
export const MAX_LINHAS = 20000; const MAX_COLUNAS = 100; const MAX_ABAS = 10; const MAX_CELULA = 200;
export class ArquivoIlegivel extends Error {}

function abrirZip(buf) {
    const fim = buf.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
    if (fim < 0 || fim + 22 > buf.length) throw new ArquivoIlegivel('A planilha está corrompida ou incompleta.');
    const partes = new Map(); let p = buf.readUInt32LE(fim + 16); let aberto = 0;
    for (let i = buf.readUInt16LE(fim + 10); i > 0 && p + 46 <= buf.length; i--) {
        const n = buf.readUInt16LE(p + 28); const nome = buf.toString('utf8', p + 46, p + 46 + n);
        partes.set(nome, { flags: buf.readUInt16LE(p + 8), metodo: buf.readUInt16LE(p + 10), tam: buf.readUInt32LE(p + 20), pos: buf.readUInt32LE(p + 42) });
        p += 46 + n + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    }
    return (nome) => {
        const e = partes.get(nome); if (!e) return null;
        if (e.flags & 1) throw new ArquivoIlegivel('A planilha está protegida por senha.');
        const ini = e.pos + 30 + buf.readUInt16LE(e.pos + 26) + buf.readUInt16LE(e.pos + 28); const z = buf.subarray(ini, ini + e.tam);
        let dados;
        try { dados = e.metodo === 0 ? z : inflateRawSync(z, { maxOutputLength: MAX_PARTE }); } catch (err) {
            throw new ArquivoIlegivel(err.code === 'ERR_BUFFER_TOO_LARGE' ? 'A planilha é grande demais. Mande só a parte que interessa.' : 'A planilha está corrompida.');
        }
        aberto += dados.length; if (aberto > MAX_ABERTO) throw new ArquivoIlegivel('A planilha é grande demais. Mande só a parte que interessa.');
        return dados.toString('utf8');
    };
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const ent = (t) => (t.includes('&') ? t.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w{1,5}));/gi, (m, d, h, n) => { const c = d ? Number(d) : h ? parseInt(h, 16) : null; return c !== null ? (c <= 0x10ffff ? String.fromCodePoint(c) : '') : ENT[n] ?? m; }) : t);
/** Percorre as marcas em ordem: { nome, fecha, vazia, attr(k), texto depois da marca }. */
function* marcas(xml) {
    for (const [, fecha, nome, attrs, texto] of xml.matchAll(/<(\/?)([\w:.-]+)([^<>]*)>([^<]*)/g)) {
        yield { nome: nome.slice(nome.indexOf(':') + 1), fecha: !!fecha, vazia: attrs.endsWith('/'), attr: (k) => { const m = new RegExp(`(?:^|\\s)${k}="([^"]*)"`).exec(attrs); return m ? ent(m[1]) : null; }, texto };
    }
}
/** Textos (t) dentro de cada `dono`, sem a transcrição fonética (rPh). */
function textos(xml, dono) {
    const out = []; let s = ''; let fon = false;
    for (const m of marcas(xml)) {
        if (m.nome === dono) { if (m.fecha || m.vazia) { out.push(s); s = ''; } else s = ''; } else if (m.nome === 'rPh') fon = !m.fecha && !m.vazia;
        else if (m.nome === 't' && !m.fecha && !fon) s += ent(m.texto);
    }
    return out;
}
const dois = (n) => String(n).padStart(2, '0');
function dataDe(n, base1904) {
    const d = new Date(Math.round((n - (base1904 ? 24107 : 25569)) * 86400000)); if (Number.isNaN(d.getTime())) return n;
    const hora = Math.abs(n % 1) > 1e-6 ? `${dois(d.getUTCHours())}:${dois(d.getUTCMinutes())}` : '';
    return n < 1 ? hora || '00:00' : `${dois(d.getUTCDate())}/${dois(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}${hora ? ` ${hora}` : ''}`;
}
/** Índices de estilo que mostram data ou hora. */
function estilosDeData(xml) {
    const datas = new Set(); const custom = new Set(); let xfs = false; let i = 0;
    for (const m of marcas(xml ?? '')) {
        if (m.nome === 'numFmt' && /[dmyhs]/i.test((m.attr('formatCode') ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''))) custom.add(m.attr('numFmtId'));
        else if (m.nome === 'cellXfs') xfs = !m.fecha;
        else if (xfs && m.nome === 'xf' && !m.fecha) { const f = m.attr('numFmtId'); const n = Number(f); if (custom.has(f) || (n >= 14 && n <= 22) || (n >= 45 && n <= 47)) datas.add(i); i++; }
    }
    return datas;
}
const coluna = (ref) => { let n = 0; for (const c of /^[A-Z]*/.exec(ref ?? '')[0]) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };

/** @returns {{ nome, linhas: (string|number|null)[][], cortada: boolean }[]} abas visíveis */
export function lerXlsx(buf) {
    try { return abas(buf); } catch (e) {
        if (e instanceof RangeError) throw new ArquivoIlegivel('A planilha está corrompida ou incompleta.'); // endereço fora do arquivo
        throw e;
    }
}
function abas(buf) {
    const parte = abrirZip(buf); const wb = parte('xl/workbook.xml');
    if (!wb) throw new ArquivoIlegivel('Esse arquivo não é uma planilha .xlsx. Salve como .xlsx ou .csv e mande de novo.');
    const rel = new Map(); for (const m of marcas(parte('xl/_rels/workbook.xml.rels') ?? '')) if (m.nome === 'Relationship') rel.set(m.attr('Id'), (m.attr('Target') ?? '').replace(/^\/?(xl\/)?/, 'xl/'));
    const folhas = []; let base1904 = false;
    for (const m of marcas(wb)) {
        if (m.nome === 'sheet' && !m.fecha && !/hidden/i.test(m.attr('state') ?? '')) folhas.push({ nome: m.attr('name') ?? 'Planilha', arq: rel.get(m.attr('r:id')) });
        else if (m.nome === 'workbookPr') base1904 = ['1', 'true'].includes(m.attr('date1904'));
    }
    const comuns = textos(parte('xl/sharedStrings.xml') ?? '', 'si'); const datas = estilosDeData(parte('xl/styles.xml'));
    return folhas.slice(0, MAX_ABAS).map(({ nome, arq }) => {
        const linhas = []; let linha = null; let c = null; let em = null; let cortada = false; let prox = 0;
        for (const m of marcas((arq && parte(arq)) || '')) {
            if (m.nome === 'row') { if (m.fecha) { if (linha?.some((v) => v !== null && v !== '')) linhas.push(linha); linha = null; } else if (!m.vazia) { if (linhas.length >= MAX_LINHAS) { cortada = true; break; } linha = []; prox = 0; } }
            else if (m.nome === 'c' && linha) {
                if (!m.fecha) { const k = m.attr('r') ? coluna(m.attr('r')) : prox; prox = k + 1; c = m.vazia ? null : { k, t: m.attr('t'), s: Number(m.attr('s') ?? 0), v: '' }; }
                else if (c) {
                    let v = c.v; if (c.t === 's') v = comuns[Number(v)] ?? ''; else if (c.t === 'b') v = v === '1' ? 'sim' : 'não';
                    else if ((c.t === null || c.t === 'n') && v !== '') { const n = Number(v); v = Number.isFinite(n) ? (datas.has(c.s) ? dataDe(n, base1904) : n) : v; }
                    if (c.k >= 0 && c.k < MAX_COLUNAS) { while (linha.length < c.k) linha.push(null); linha[c.k] = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, MAX_CELULA) : v; }
                    c = null;
                }
            } else if (c && (m.nome === 'v' || m.nome === 't')) { em = !m.fecha; if (em) c.v += ent(m.texto); }
        }
        return { nome, linhas, cortada };
    });
}

/** Número escrito como texto, no padrão brasileiro ou com ponto decimal. Código com zero à esquerda não é número. */
export function numeroBr(t) {
    if (typeof t === 'number') return t;
    const s = String(t ?? '').replace(/^\s*(-?)\s*R\$\s*/, '$1').trim();
    if (/^-?(0|[1-9]\d{0,2}(\.\d{3})+|[1-9]\d*)(,\d+)?$/.test(s) && s.length <= 20) return Number(s.replace(/\./g, '').replace(',', '.'));
    return /^-?(0|[1-9]\d*)\.\d{1,2}$/.test(s) && s.length <= 20 ? Number(s) : null;
}

export function lerCsv(texto) {
    const t = texto.replace(/^\uFEFF/, ''); const cab = t.slice(0, t.search(/\r?\n|$/)); const sep = [';', '\t', ',', '|'].map((s) => [s, cab.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
    const linhas = []; let l = []; let v = ''; let asp = false; let cortada = false;
    const fimCel = () => { if (l.length < MAX_COLUNAS) l.push(v.trim().slice(0, MAX_CELULA)); v = ''; };
    const fimLin = () => { fimCel(); if (l.some(Boolean)) linhas.push(l); l = []; };
    for (let i = 0; i < t.length; i++) {
        const c = t[i];
        if (asp) { if (c === '"') { if (t[i + 1] === '"') { v += '"'; i++; } else asp = false; } else v += c; }
        else if (c === '"' && !v) asp = true; else if (c === sep) fimCel();
        else if (c === '\n') { fimLin(); if (linhas.length >= MAX_LINHAS) { cortada = i < t.length - 1; break; } } else if (c !== '\r') v += c;
    }
    if (!cortada && (v || l.length)) fimLin();
    return [{ nome: 'CSV', linhas, cortada }];
}

const n2 = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
/** Texto para o assistente: tamanho, colunas, somas prontas e as linhas que couberem. */
export function resumirPlanilha(abas, max = 24000) {
    const comDados = abas.filter((a) => a.linhas.length); if (!comDados.length) return null;
    const cota = Math.floor(max / comDados.length);
    return comDados.map((a) => {
        const ic = Math.max(0, a.linhas.slice(0, 15).findIndex((l) => l.filter((v) => typeof v === 'string' && v && numeroBr(v) === null).length >= 2));
        const cab = a.linhas[ic]; const corpo = a.linhas.slice(ic + 1);
        const total = (l) => /^(sub)?total\b|^total geral/i.test(String(l.find((v) => v !== null && v !== '') ?? '')); const dados = corpo.filter((l) => !total(l));
        const somas = cab.flatMap((nome, i) => {
            const cheias = dados.map((l) => l[i]).filter((v) => v !== null && v !== undefined && v !== ''); const ns = cheias.map(numeroBr).filter((n) => n !== null);
            return cheias.length && ns.length >= cheias.length * 0.8 ? [`- ${nome || `coluna ${i + 1}`}: soma ${n2(ns.reduce((s, n) => s + n, 0))}; ${ns.length} valores${ns.length < cheias.length ? ` (${cheias.length - ns.length} não numéricos fora da soma)` : ''}; menor ${n2(ns.reduce((x, n) => Math.min(x, n)))}, maior ${n2(ns.reduce((x, n) => Math.max(x, n)))}`] : [];
        });
        const fmt = (l) => l.map((v) => (typeof v === 'number' ? n2(v).replace(/\./g, '') : v ?? '')).join(' | ');
        const topo = [`ABA "${a.nome}": ${corpo.length} linhas de dados${a.cortada ? ` lidas (o arquivo tem MAIS: só as primeiras ${MAX_LINHAS} foram lidas, as somas são parciais)` : ''}, ${cab.length} colunas`,
            ...(ic ? [`Antes do cabeçalho: ${a.linhas.slice(0, ic).map(fmt).join(' / ').slice(0, 600)}`] : []),
            ...(somas.length ? [`Somas calculadas sobre todas as ${dados.length} linhas${corpo.length > dados.length ? ` (${corpo.length - dados.length} linhas de total ficaram fora)` : ''}:`, ...somas.slice(0, 30)] : []), `COLUNAS: ${fmt(cab)}`].join('\n');
        const vis = []; let usado = topo.length; for (const l of corpo) { const s = fmt(l); if (usado + s.length > cota) break; vis.push(s); usado += s.length + 1; }
        return `${topo}\n${vis.length < corpo.length ? `LINHAS (só as primeiras ${vis.length} de ${corpo.length} aparecem aqui):` : 'LINHAS:'}\n${vis.join('\n')}`;
    }).join('\n\n');
}
