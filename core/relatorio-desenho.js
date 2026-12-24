// Desenho do relatório (mge_relatorio_gerar): imagem PNG para ler no celular e PDF com a tabela.
// Recebe só dados já calculados a partir do ERP; nada aqui consulta nem inventa número.
// A imagem é SVG convertido no próprio servidor (resvg), com a fonte do repositório.
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import PDFDocument from 'pdfkit';

const FONTES = { normal: fileURLToPath(new URL('./fonts/Roboto-Regular.ttf', import.meta.url)), media: fileURLToPath(new URL('./fonts/Roboto-Medium.ttf', import.meta.url)) };
const COR = { padrao: '#257de0', fundo: '#ffffff', texto: '#191919', apoio: '#666666', grade: '#e4e4e4', trilho: '#f1f1f1', outros: '#a3a3a3', negativo: '#d63b3c', aviso: '#8a4b00', avisoFundo: '#fff3e0' };
// séries (cor fixa por posição, validada para daltonismo no fundo branco); Outros é sempre cinza
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'];
const L = 540; // largura lógica; a imagem sai com o dobro (1080 px)
const M = 28;
const UTIL = L - 2 * M;

const regua = new PDFDocument({ autoFirstPage: false });
regua.registerFont('n', FONTES.normal).registerFont('m', FONTES.media);
const largura = (t, tam, media = false) => regua.font(media ? 'm' : 'n').fontSize(tam).widthOfString(String(t));
/** Corta com reticências só o que não cabe na largura medida. */
export function caber(t, max, tam, media = false) {
    let s = String(t);
    if (largura(s, tam, media) <= max) return s;
    while (s.length > 1 && largura(`${s.trimEnd()}…`, tam, media) > max) s = s.slice(0, -1);
    return `${s.trimEnd()}…`;
}
function quebrar(t, max, tam, media = false, maxLinhas = 3) {
    const linhas = [''];
    for (const p of String(t).split(/\s+/).filter(Boolean)) {
        const tenta = linhas.at(-1) ? `${linhas.at(-1)} ${p}` : p;
        if (largura(tenta, tam, media) <= max || !linhas.at(-1)) linhas[linhas.length - 1] = tenta;
        else linhas.push(p);
    }
    const out = linhas.slice(0, maxLinhas);
    if (linhas.length > maxLinhas) out[maxLinhas - 1] = `${out[maxLinhas - 1]}…`;
    return out.map((l) => caber(l, max, tam, media));
}

const x = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const txt = (t, px, py, { tam = 13, cor = COR.texto, media = false, fim = false, meio = false, contorno = false } = {}) =>
    `<text${contorno ? ` stroke="${COR.fundo}" stroke-width="4" stroke-linejoin="round" paint-order="stroke"` : ''} x="${px}" y="${py}" font-size="${tam}" fill="${cor}" font-family="Roboto" font-weight="${media ? 500 : 400}"${fim ? ' text-anchor="end"' : meio ? ' text-anchor="middle"' : ''}>${x(t)}</text>`;

export const numero = (n, casas = 0) => Number(n).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
export function valor(n, unidade) {
    if (unidade === 'reais') return `${n < 0 ? '-' : ''}R$ ${numero(Math.abs(n), 2)}`;
    return numero(n, Number.isInteger(n) ? 0 : 2);
}
const curto = (n) => {
    const a = Math.abs(n);
    const f = (v, s) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}${s}`;
    return a >= 1e9 ? f(n / 1e9, ' bi') : a >= 1e6 ? f(n / 1e6, ' mi') : a >= 1e4 ? f(n / 1e3, ' mil') : f(n, '');
};
/** Variação contra o período comparado; null quando a base é zero (porcentagem não existe). */
export function variacao(atual, antes) {
    if (!antes) return null;
    const p = ((atual - antes) / Math.abs(antes)) * 100;
    return `${p > 0 ? '+' : ''}${p.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

/** Cor da empresa se der para enxergar no branco (contraste de 3:1); senão, a cor padrão. */
export function corDaMarca(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? '').trim());
    if (!m) return COR.padrao;
    const c = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    const lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return 1.05 / (lum + 0.05) >= 3 ? `#${m[1].toLowerCase()}` : COR.padrao;
}
const LOGO = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/;
export const logoValida = (u) => (typeof u === 'string' && u.length <= 700_000 && LOGO.test(u) ? u : null);

/** Barra com o canto arredondado só na ponta do valor; reta na linha de base. */
function barra(x0, x1, y, h, cor) {
    const w = Math.abs(x1 - x0);
    if (w < 0.5) return '';
    const r = Math.min(4, w, h / 2); const s = x1 >= x0 ? 1 : -1;
    return `<path d="M${x0} ${y}H${x1 - s * r}Q${x1} ${y} ${x1} ${y + r}V${y + h - r}Q${x1} ${y + h} ${x1 - s * r} ${y + h}H${x0}Z" fill="${cor}"/>`;
}

/** Ranking: nome e valor por cima, barra embaixo. O nome tem a linha quase toda, sem corte. */
function blocoBarras(d, y, cor) {
    let s = txt(d.tituloBarras, M, y + 14, { tam: 14, media: true }); y += 32;
    const vals = d.barras.map((b) => b.valor);
    const min = Math.min(0, ...vals); const max = Math.max(0, ...vals);
    const px = (v) => M + (max === min ? 0 : ((v - min) / (max - min)) * UTIL);
    d.barras.forEach((b) => {
        const v = valor(b.valor, d.unidade);
        const lv = largura(v, 13, true);
        s += txt(caber(b.nome, UTIL - lv - 14, 13), M, y + 12) + txt(v, L - M, y + 12, { media: true, fim: true });
        s += `<rect x="${M}" y="${y + 19}" width="${UTIL}" height="10" rx="4" fill="${COR.trilho}"/>`;
        s += barra(px(0), px(b.valor), y + 19, 10, b.outros ? COR.outros : b.valor < 0 ? COR.negativo : cor);
        y += 40;
    });
    return { s, y: y + 4 };
}

function escala(max) {
    if (max <= 0) return { topo: 1, passo: 1 };
    const bruto = max / 4; const p = 10 ** Math.floor(Math.log10(bruto));
    const passo = [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= bruto);
    return { topo: Math.ceil(max / passo) * passo, passo };
}

/** Evolução no tempo: linha com escala a partir do zero; rotula só o maior e o último ponto. */
function blocoLinha(d, y, cor) {
    let s = txt(d.tituloLinha, M, y + 14, { tam: 14, media: true }); y += 40;
    const pts = d.evolucao; const alt = 150;
    const { topo, passo } = escala(Math.max(...pts.map((p) => p.valor)));
    const menor = Math.min(0, ...pts.map((p) => p.valor));
    const base = menor < 0 ? -Math.ceil(-menor / passo) * passo : 0;
    const ticks = []; for (let t = base; t <= topo + passo / 1e6; t += passo) ticks.push(t);
    const eixo = Math.max(...ticks.map((t) => largura(curto(t), 11))) + 10;
    const x0 = M + eixo; const w = L - M - x0;
    // meio rótulo de folga nas pontas: a data fica centrada no ponto sem sair da área
    const folga = Math.max(...pts.map((p) => largura(p.rotulo, 11))) / 2;
    const px = (i) => x0 + folga + (i / (pts.length - 1)) * (w - 2 * folga);
    const py = (v) => y + alt - ((v - base) / (topo - base)) * alt;
    for (const t of ticks) s += `<line x1="${x0}" x2="${L - M}" y1="${py(t)}" y2="${py(t)}" stroke="${t === 0 ? '#bdbdbd' : COR.grade}" stroke-width="1"/>` + txt(curto(t), x0 - 8, py(t) + 4, { tam: 11, cor: COR.apoio, fim: true });
    const linha = pts.map((p, i) => `${i ? 'L' : 'M'}${px(i).toFixed(1)} ${py(p.valor).toFixed(1)}`).join('');
    s += `<path d="${linha}L${px(pts.length - 1)} ${py(0)}L${px(0)} ${py(0)}Z" fill="${cor}" fill-opacity="0.1"/><path d="${linha}" fill="none" stroke="${cor}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    const ultimo = pts.length - 1; const maior = pts.reduce((m, p, i) => (p.valor > pts[m].valor ? i : m), 0);
    const marcar = Math.abs(px(maior) - px(ultimo)) < 90 && maior !== ultimo ? [maior] : [...new Set([maior, ultimo])];
    for (const i of marcar) {
        const t = curto(pts[i].valor); const meia = largura(t, 12, true) / 2;
        // a linha chega de cima: o rótulo vai para baixo do ponto, se couber antes do eixo
        const abaixo = i === ultimo && pts[i - 1].valor > pts[i].valor && py(pts[i].valor) + 26 < y + alt;
        const cx = Math.min(Math.max(px(i), x0 + meia), L - M - meia);
        s += `<circle cx="${px(i)}" cy="${py(pts[i].valor)}" r="4.5" fill="${cor}" stroke="${COR.fundo}" stroke-width="2"/>` + txt(t, cx, py(pts[i].valor) + (abaixo ? 21 : -10), { tam: 12, media: true, meio: true, contorno: true });
    }
    // rótulos do tempo: só os que cabem lado a lado, sempre com o primeiro e o último
    const lr = Math.max(...pts.map((p) => largura(p.rotulo, 11))) + 14;
    const cada = Math.max(1, Math.ceil(pts.length / Math.max(1, Math.floor((w - 2 * folga) / lr))));
    pts.forEach((p, i) => {
        if (i !== ultimo && (i % cada !== 0 || px(ultimo) - px(i) < lr)) return;
        s += txt(p.rotulo, px(i), y + alt + 18, { tam: 11, cor: COR.apoio, meio: true });
    });
    return { s, y: y + alt + 36 };
}

function blocoNumeros(d, y) {
    let s = '';
    const [p, ...resto] = d.numeros;
    s += txt(p.rotulo, M, y + 12, { tam: 13, cor: COR.apoio }) + txt(p.valor, M, y + 48, { tam: 34, media: true });
    y += 58;
    if (p.nota) { for (const l of quebrar(p.nota, UTIL, 13, false, 2)) { s += txt(l, M, y + 14, { tam: 13, cor: COR.apoio }); y += 18; } y += 4; }
    if (resto.length) {
        const w = UTIL / resto.length;
        resto.forEach((r, i) => { s += txt(caber(r.rotulo, w - 10, 12), M + i * w, y + 18, { tam: 12, cor: COR.apoio }) + txt(caber(r.valor, w - 10, 17, true), M + i * w, y + 40, { tam: 17, media: true }); });
        y += 50;
    }
    return { s, y: y + 16 };
}

/** Cor de cada série; a última é cinza quando é "Outros". */
const corDaSerie = (i, n, outros) => (outros && i === n - 1 ? COR.outros : SERIES[i % SERIES.length]);
/** Legenda em linhas, com quebra: quadrado da cor e o nome em cor de texto. */
function legenda(itens, y) {
    let s = ''; let px = M;
    for (const { nome, cor } of itens) {
        const n = caber(nome, UTIL - 20, 12); const w = 16 + largura(n, 12) + 16;
        if (px > M && px + w > L - M) { px = M; y += 20; }
        s += `<rect x="${px}" y="${y}" width="10" height="10" rx="2" fill="${cor}"/>` + txt(n, px + 16, y + 9.5, { tam: 12 }); px += w;
    }
    return { s, y: y + 24 };
}
const legendaDasSeries = (d, y) => legenda(d.series.map((nome, i) => ({ nome, cor: corDaSerie(i, d.series.length, d.seriesOutros) })), y);

/** Barras divididas por cor: um traço por item, com 2 px de fundo entre as partes. */
function blocoEmpilhado(d, y) {
    let s = txt(d.tituloBarras, M, y + 14, { tam: 14, media: true }); const lg = legendaDasSeries(d, y + 28); s += lg.s; y = lg.y + 8;
    const max = Math.max(...d.barras.map((b) => b.valor), 0) || 1;
    for (const b of d.barras) {
        const v = valor(b.valor, d.unidade); const lv = largura(v, 13, true);
        s += txt(caber(b.nome, UTIL - lv - 14, 13), M, y + 12) + txt(v, L - M, y + 12, { media: true, fim: true });
        let px = M; const ult = b.partes.findLastIndex((p) => p > 0);
        b.partes.forEach((p, i) => { const w = (p / max) * UTIL; if (w <= 0) return; const fim = px + w; const c = corDaSerie(i, d.series.length, d.seriesOutros);
            s += i === ult ? barra(px, fim, y + 19, 12, c) : w > 2 ? `<rect x="${px}" y="${y + 19}" width="${w - 2}" height="12" fill="${c}"/>` : ''; px = fim; });
        y += 42;
    }
    return { s, y: y + 4 };
}

/** Este período e o comparado, um embaixo do outro. */
function blocoComparado(d, y, cor) {
    let s = txt(d.tituloBarras, M, y + 14, { tam: 14, media: true });
    const lg = legenda([{ nome: d.periodos[0], cor }, { nome: d.periodos[1], cor: COR.outros }], y + 28); s += lg.s; y = lg.y + 8;
    const vs = d.barras.flatMap((b) => [b.valor, b.antes]); const min = Math.min(0, ...vs); const max = Math.max(0, ...vs);
    const px = (v) => M + (max === min ? 0 : ((v - min) / (max - min)) * UTIL);
    const notaDe = (b) => variacao(b.valor, b.antes) ?? (b.antes === 0 ? 'sem base' : '');
    const ln = Math.max(...d.barras.map((b) => largura(notaDe(b), 12))) + 12; // coluna da variação, para os valores ficarem alinhados
    for (const b of d.barras) {
        const v = `${valor(b.valor, d.unidade)}`; const nota = notaDe(b);
        const lv = largura(v, 13, true);
        s += txt(caber(b.nome, UTIL - lv - ln - 14, 13), M, y + 12) + txt(v, L - M - ln, y + 12, { media: true, fim: true }) + (nota ? txt(nota, L - M, y + 12, { tam: 12, cor: COR.apoio, fim: true }) : '');
        s += barra(px(0), px(b.valor), y + 19, 9, b.valor < 0 ? COR.negativo : cor) + barra(px(0), px(b.antes), y + 30, 9, COR.outros); y += 52;
    }
    return { s, y: y + 4 };
}

/** Curva ABC: o resumo das três classes e o ranking com a classe e o acumulado de cada item. */
function blocoAbc(d, y, cor) {
    let s = txt(`Curva ABC por ${d.nomeGrupo}`, M, y + 14, { tam: 14, media: true }); y += 32;
    const op = { A: 1, B: 0.62, C: 0.36 };
    for (const c of d.abc) {
        s += txt(`Classe ${c.classe}`, M, y + 12, { media: true }) + txt(`${numero(c.itens)} ${c.itens === 1 ? 'item' : 'itens'}`, M + 70, y + 12, { cor: COR.apoio }) + txt(`${valor(c.valor, d.unidade)} (${numero(c.parte, 1)}%)`, L - M, y + 12, { media: true, fim: true });
        s += `<rect x="${M}" y="${y + 19}" width="${UTIL}" height="10" rx="4" fill="${COR.trilho}"/><g opacity="${op[c.classe]}">${barra(M, M + (Math.min(c.parte, 100) / 100) * UTIL, y + 19, 10, cor)}</g>`; y += 40;
    }
    y += 6; const max = Math.max(...d.barras.map((b) => b.valor)) || 1;
    s += txt(d.tituloBarras, M, y + 14, { tam: 14, media: true }) + txt('acumulado', L - M, y + 14, { tam: 11, cor: COR.apoio, fim: true }); y += 32;
    for (const b of d.barras) {
        const ac = b.outros ? '100%' : `${numero(b.acumulado, 1)}%`; const v = valor(b.valor, d.unidade); const lv = largura(v, 13, true);
        s += txt(b.classe ?? '', M, y + 12, { media: true }) + txt(caber(b.nome, UTIL - lv - 86, 13), M + 18, y + 12) + txt(v, L - M - 58, y + 12, { media: true, fim: true }) + txt(ac, L - M, y + 12, { tam: 12, cor: COR.apoio, fim: true });
        s += `<g opacity="${op[b.classe] ?? 1}">${barra(M, M + (b.valor / max) * UTIL, y + 19, 8, b.outros ? COR.outros : cor)}</g>`; y += 38;
    }
    return { s, y: y + 4 };
}

/** Rosca: partes de um todo, com nome, valor e % na legenda (o desenho sozinho não carrega número). */
function blocoRosca(d, y) {
    const itens = d.itensForma; const total = itens.reduce((s, i) => s + i.valor, 0);
    let s = txt(d.tituloBarras, M, y + 14, { tam: 14, media: true }); y += 34;
    const R = 84; const r = 52; const cx = L / 2; const cy = y + R; let ang = -Math.PI / 2; const visiveis = itens.filter((i) => i.valor > 0).length;
    const outros = itens.at(-1).outros === true; const pt = (rr, a) => `${(cx + rr * Math.cos(a)).toFixed(2)} ${(cy + rr * Math.sin(a)).toFixed(2)}`;
    itens.forEach((it, i) => {
        const c = corDaSerie(i, itens.length, outros); const a0 = ang; const a1 = ang + (it.valor / total) * 2 * Math.PI; ang = a1;
        if (it.valor <= 0) return;
        if (visiveis === 1) { s += `<circle cx="${cx}" cy="${cy}" r="${(R + r) / 2}" fill="none" stroke="${c}" stroke-width="${R - r}"/>`; return; }
        const g = a1 - a0 > Math.PI ? 1 : 0;
        s += `<path d="M${pt(R, a0)}A${R} ${R} 0 ${g} 1 ${pt(R, a1)}L${pt(r, a1)}A${r} ${r} 0 ${g} 0 ${pt(r, a0)}Z" fill="${c}" stroke="${COR.fundo}" stroke-width="2"/>`;
    });
    s += txt(curto(total), cx, cy + 6, { tam: 17, media: true, meio: true }); y = cy + R + 20;
    itens.forEach((it, i) => {
        const v = `${valor(it.valor, d.unidade)}`; const p = `${numero((it.valor / total) * 100, 1)}%`; const lv = largura(v, 13, true);
        s += `<rect x="${M}" y="${y + 2}" width="11" height="11" rx="2" fill="${corDaSerie(i, itens.length, outros)}"/>` + txt(caber(it.nome, UTIL - lv - 86, 13), M + 20, y + 12) + txt(v, L - M - 58, y + 12, { media: true, fim: true }) + txt(p, L - M, y + 12, { tam: 12, cor: COR.apoio, fim: true }); y += 24;
    });
    return { s, y: y + 8 };
}

/** Colunas a partir do zero: poucas categorias (nome em até 3 linhas) ou pontos no tempo; podem ser divididas por cor. */
function blocoColunas(d, y, cor, itens, titulo, tempo) {
    let s = txt(titulo, M, y + 14, { tam: 14, media: true }); y += 28;
    const div = d.series && itens.some((i) => i.partes);
    if (div) { const lg = legendaDasSeries(d, y); s += lg.s; y = lg.y; }
    y += 20; const alt = 170;
    const vs = itens.map((i) => i.valor); const max = Math.max(...vs, 0); const { topo, passo } = escala(max > 0 ? max : Math.max(...vs.map(Math.abs)));
    const menor = Math.min(0, ...vs); const base = menor < 0 ? -Math.ceil(-menor / passo) * passo : 0; const alto = max > 0 ? topo : 0;
    const ticks = []; for (let t = base; t <= alto + passo / 1e6; t += passo) ticks.push(Math.abs(t) < passo / 1e6 ? 0 : t);
    const x0 = M + Math.max(...ticks.map((t) => largura(curto(t), 11))) + 10; const banda = (L - M - x0) / itens.length; const w = Math.min(24, Math.max(3, banda * 0.66));
    const faixa = alto - base || 1; const py = (v) => y + alt - ((v - base) / faixa) * alt;
    for (const t of ticks) s += `<line x1="${x0}" x2="${L - M}" y1="${py(t)}" y2="${py(t)}" stroke="${t === 0 ? '#bdbdbd' : COR.grade}" stroke-width="1"/>` + txt(curto(t), x0 - 8, py(t) + 4, { tam: 11, cor: COR.apoio, fim: true });
    const coluna = (px, v0, v1, c, ponta) => { const a = py(v0); const b = py(v1); const h = Math.abs(a - b); if (h < 0.5) return ''; const r = ponta ? Math.min(4, w / 2, h) : 0; const q = b <= a ? 1 : -1;
        return `<path d="M${px} ${a}V${b + q * r}Q${px} ${b} ${px + r} ${b}H${px + w - r}Q${px + w} ${b} ${px + w} ${b + q * r}V${a}Z" fill="${c}"/>`; };
    const cabeValor = itens.every((i) => largura(curto(i.valor), 11, true) <= banda - 4); const maior = vs.indexOf(Math.max(...vs)); let fundo = 0;
    const lr = Math.max(...itens.map((i) => largura(i.rotulo ?? '', 11))) + 10; const cada = Math.max(1, Math.ceil(lr / banda));
    itens.forEach((it, i) => {
        const cx = x0 + banda * (i + 0.5); const px = cx - w / 2;
        if (div && it.partes) { let ac = 0; const ult = it.partes.findLastIndex((p) => p > 0); it.partes.forEach((p, k) => { if (p <= 0) return; const folga = k === ult ? 0 : Math.min((2 / alt) * faixa, p * 0.5); s += coluna(px, ac, ac + p - folga, corDaSerie(k, d.series.length, d.seriesOutros), k === ult); ac += p; }); }
        else s += coluna(px, 0, it.valor, it.outros ? COR.outros : it.valor < 0 ? COR.negativo : cor, true);
        if (cabeValor || i === maior) { const t = curto(it.valor); const m = largura(t, 11, true) / 2; s += txt(t, Math.min(Math.max(cx, x0 + m), L - M - m), it.valor < 0 ? py(it.valor) + 14 : py(it.valor) - 6, { tam: 11, media: true, meio: true, contorno: true }); }
        if (tempo) { if (i === itens.length - 1 || (i % cada === 0 && (itens.length - 1 - i) * banda >= lr)) s += txt(it.rotulo, Math.min(cx, L - M - largura(it.rotulo, 11) / 2), y + alt + 18, { tam: 11, cor: COR.apoio, meio: true }); }
        else { const ls = quebrar(it.nome, banda - 6, 11, false, 3); fundo = Math.max(fundo, ls.length); ls.forEach((l, k) => { s += txt(l, cx, y + alt + 18 + k * 14, { tam: 11, cor: COR.apoio, meio: true }); }); }
    });
    return { s, y: y + alt + (tempo ? 36 : 26 + fundo * 14) };
}

/** Quanto da meta foi atingido: trilho claro da mesma cor, sem estourar quando passa de 100%. */
function blocoMeta(d, y, cor) {
    const m = d.meta; const p = `${numero(m.parte, 1)}%`; const pos = Math.max(0, Math.min(m.parte, 100)) / 100;
    let s = txt(`${m.rotulo}: ${valor(m.valor, d.unidade)}`, M, y + 12, { cor: COR.apoio }) + txt(m.parte >= 100 ? `${p}, meta atingida` : `${p} da meta`, L - M, y + 12, { media: true, fim: true });
    s += `<rect x="${M}" y="${y + 20}" width="${UTIL}" height="12" rx="4" fill="${cor}" fill-opacity="0.16"/>` + barra(M, M + pos * UTIL, y + 20, 12, cor);
    return { s, y: y + 48 };
}

/** Blocos de gráfico, na ordem, conforme a forma pedida. */
function graficosDe(d) {
    const g = [];
    if (d.meta) g.push(blocoMeta);
    if (d.evolucao?.length > 1) g.push(d.formaEvolucao === 'colunas' ? (dd, y, cor) => blocoColunas(dd, y, cor, dd.evolucao, dd.tituloLinha, true) : blocoLinha);
    if (d.itensForma) g.push(d.forma === 'rosca' ? blocoRosca : (dd, y, cor) => blocoColunas(dd, y, cor, dd.itensForma, dd.tituloBarras, false));
    else if (d.barras?.length) g.push(d.forma === 'abc' ? blocoAbc : d.forma === 'comparado' ? blocoComparado : d.barras[0].partes ? blocoEmpilhado : blocoBarras);
    return g;
}

const divisor = (y) => `<line x1="${M}" x2="${L - M}" y1="${y}" y2="${y}" stroke="${COR.grade}" stroke-width="1"/>`;

function png(corpo, altura, escalaPx = 2) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${L}" height="${Math.ceil(altura)}"><rect width="100%" height="100%" fill="${COR.fundo}"/>${corpo}</svg>`;
    return new Resvg(svg, { fitTo: { mode: 'zoom', value: escalaPx }, font: { fontFiles: Object.values(FONTES), loadSystemFonts: false, defaultFontFamily: 'Roboto' } }).render().asPng();
}

/** Painel inteiro numa imagem: marca, título, números, evolução, ranking e rodapé. */
export function desenharImagem(d) {
    const cor = corDaMarca(d.marca?.cor); const logo = logoValida(d.marca?.logo);
    let s = `<rect width="${L}" height="6" fill="${cor}"/>`; let y = 26;
    if (logo) { s += `<image x="${M}" y="${y}" width="150" height="40" preserveAspectRatio="xMinYMid meet" xlink:href="${logo}"/>`; y += 54; }
    else if (d.marca?.nome) { s += txt(caber(d.marca.nome, UTIL, 13), M, y + 12, { cor: COR.apoio }); y += 24; }
    for (const l of quebrar(d.titulo, UTIL, 21, true, 3)) { s += txt(l, M, y + 20, { tam: 21, media: true }); y += 27; }
    if (d.subtitulo) for (const l of quebrar(d.subtitulo, UTIL, 14, false, 2)) { s += txt(l, M, y + 14, { tam: 14, cor: COR.apoio }); y += 20; }
    y += 14;
    if (d.aviso) {
        const ls = quebrar(d.aviso, UTIL - 24, 13, false, 4);
        s += `<rect x="${M}" y="${y}" width="${UTIL}" height="${ls.length * 18 + 16}" rx="6" fill="${COR.avisoFundo}"/>`;
        ls.forEach((l, i) => { s += txt(l, M + 12, y + 21 + i * 18, { cor: COR.aviso }); }); y += ls.length * 18 + 30;
    }
    let b = blocoNumeros(d, y); s += b.s; y = b.y;
    for (const bloco of graficosDe(d)) { s += divisor(y); b = bloco(d, y + 16, cor); s += b.s; y = b.y; }
    s += divisor(y); y += 6;
    for (const r of d.rodape) for (const l of quebrar(r, UTIL, 11, false, 3)) { s += txt(l, M, y + 14, { tam: 11, cor: COR.apoio }); y += 16; }
    return png(s, y + 20);
}

/** PDF A4: mesmos números e gráficos, mais a tabela completa dos grupos. @returns {Promise<Buffer>} */
export function desenharPdf(d) {
    return new Promise((ok, falha) => {
        const cor = corDaMarca(d.marca?.cor); const logo = logoValida(d.marca?.logo);
        const doc = new PDFDocument({ size: 'A4', margins: { top: 48, bottom: 56, left: 48, right: 48 }, bufferPages: true, info: { Title: d.titulo, Creator: 'Assistente Sankhya' } });
        const partes = []; doc.on('data', (p) => partes.push(p)); doc.on('end', () => ok(Buffer.concat(partes))); doc.on('error', falha);
        try {
            doc.registerFont('n', FONTES.normal).registerFont('m', FONTES.media);
            const esq = 48; const W = doc.page.width - 96; const fundo = () => doc.page.height - 64;
            doc.rect(0, 0, doc.page.width, 8).fill(cor);
            let y = 40;
            let comLogo = false;
            if (logo) { try { doc.image(Buffer.from(LOGO.exec(logo)[2], 'base64'), esq, y, { fit: [150, 42] }); y += 56; comLogo = true; } catch { /* logo ilegível: sai o nome */ } }
            if (!comLogo && d.marca?.nome) { doc.font('n').fontSize(11).fillColor(COR.apoio).text(d.marca.nome, esq, y); y = doc.y + 8; }
            doc.font('m').fontSize(18).fillColor(COR.texto).text(d.titulo, esq, y, { width: W });
            if (d.subtitulo) doc.font('n').fontSize(11).fillColor(COR.apoio).text(d.subtitulo, { width: W });
            y = doc.y + 12;
            if (d.aviso) { doc.font('n').fontSize(10); const h = doc.heightOfString(d.aviso, { width: W - 20 }) + 14; doc.roundedRect(esq, y, W, h, 4).fill(COR.avisoFundo); doc.fillColor(COR.aviso).text(d.aviso, esq + 10, y + 7, { width: W - 20 }); y += h + 12; }
            const w = W / d.numeros.length;
            d.numeros.forEach((n, i) => { doc.font('n').fontSize(9).fillColor(COR.apoio).text(n.rotulo, esq + i * w, y, { width: w - 8, lineBreak: false }); doc.font('m').fontSize(14).fillColor(COR.texto).text(n.valor, esq + i * w, y + 13, { width: w - 8, lineBreak: false }); });
            y += 36;
            if (d.numeros[0].nota) { doc.font('n').fontSize(10).fillColor(COR.apoio).text(d.numeros[0].nota, esq, y, { width: W }); y = doc.y + 4; }
            y += 10;
            const lg = 400; // largura do gráfico na página
            for (const bloco of graficosDe(d)) {
                const b = bloco(d, 6, cor); const h = (b.y / L) * lg;
                if (y + h > fundo()) { doc.addPage(); y = 48; }
                doc.image(png(b.s, b.y, 3), esq + (W - lg) / 2, y, { width: lg }); y += h + 12;
            }
            if (d.tabela?.linhas.length) y = tabelaPdf(doc, d.tabela, { esq, W, y, fundo });
            doc.font('n').fontSize(9).fillColor(COR.apoio);
            for (const r of d.rodape) { const h = doc.heightOfString(r, { width: W }); if (y + h > fundo()) { doc.addPage(); y = 48; } doc.text(r, esq, y, { width: W }); y += h + 2; }
            const n = doc.bufferedPageRange().count;
            for (let i = 0; i < n; i++) {
                doc.switchToPage(i); doc.page.margins.bottom = 0; // sem isto o rodapé abriria outra página
                doc.font('n').fontSize(8).fillColor(COR.apoio).text(`Página ${i + 1} de ${n}`, esq, doc.page.height - 36, { width: W, align: 'right', lineBreak: false });
            }
            doc.end();
        } catch (e) { falha(e); }
    });
}

function tabelaPdf(doc, t, { esq, W, y, fundo }) {
    const pesos = t.colunas.map((c) => c.peso ?? 1); const soma = pesos.reduce((a, b) => a + b, 0);
    const ls = pesos.map((p) => (p / soma) * W); const ALT = 18;
    const linha = (cels, media) => {
        let px = esq; doc.font(media ? 'm' : 'n').fontSize(9);
        cels.forEach((c, i) => { doc.text(caber(c, ls[i] - 8, 9, media), px + 4, y + 5, { width: ls[i] - 8, align: i ? 'right' : 'left', lineBreak: false }); px += ls[i]; });
        y += ALT;
    };
    const cabeca = () => { doc.rect(esq, y, W, ALT).fill(COR.trilho); doc.fillColor(COR.texto); linha(t.colunas.map((c) => c.nome), true); };
    if (y + ALT * 3 > fundo()) { doc.addPage(); y = 48; }
    cabeca();
    for (const l of t.linhas) {
        if (y + ALT > fundo()) { doc.addPage(); y = 48; cabeca(); }
        doc.fillColor(COR.texto); linha(l, false);
        doc.moveTo(esq, y).lineTo(esq + W, y).lineWidth(0.5).strokeColor(COR.grade).stroke();
    }
    if (t.total) { if (y + ALT > fundo()) { doc.addPage(); y = 48; } doc.fillColor(COR.texto); linha(t.total, true); }
    return y + 12;
}
