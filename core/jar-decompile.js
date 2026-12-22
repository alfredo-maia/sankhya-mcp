// Descompila com o JADX um JAR já baixado do ERP e conferido (core/jar-download.js).
//
// O JADX roda em outro processo, um por vez no servidor, com teto de memória e de tempo e sem
// herdar as variáveis do MCP (há segredos nelas). O JAR só é lido, nunca executado.
// O resultado fica numa pasta temporária deste processo, que atende um único cliente, e é
// achado pelo SHA-256 do JAR: ler e buscar não voltam ao ERP.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { entradasZip } from './jar-download.js';

const runFile = promisify(execFile);
const PREFIXO = 'snkia-jadx-';
const MAX_CACHE = 5;
const TTL_MS = 2 * 60 * 60 * 1000;
const MAX_EXPANDIDO = 200 * 1024 * 1024;
const MAX_FONTE = 200 * 1024 * 1024;
const MAX_RECURSO = 1024 * 1024;
export const PARTE_CHARS = 30000;
// Espera + execução + download (120 s) ficam abaixo dos 300 s do gateway.
export const ESPERA_MS = 45000;
export const JADX_TIMEOUT_MS = 110000;

const RECURSO_TEXTO = /\.(sql|xml|properties|json|txt|md|ya?ml|js|jsp|html|css|csv|jrxml|mf)$/i;
const BIBLIOTECA = /(^|\/)(shaded|shadow|repackaged)\/|^(okhttp3|okio|kotlin|kotlinx|javax|jakarta|lombok|junit|com\/google|com\/fasterxml|com\/squareup|com\/itextpdf|com\/lowagie|com\/zaxxer|com\/sun|org\/apache|org\/json|org\/slf4j|org\/jetbrains|org\/intellij|org\/bouncycastle|org\/jsoup|org\/w3c|org\/xml|org\/hamcrest|org\/joda|org\/checkerframework|ch\/qos|net\/sf|io\/netty)\//;
const TIPOS = [
    ['botoes', /\bimplements\b[^{]*\bAcaoRotinaJava\b/],
    ['eventos', /\bimplements\b[^{]*\bEventoProgramavelJava\b/],
    ['acoesAgendadas', /\bimplements\b[^{]*\bScheduledAction\b/],
    ['regras', /\bimplements\b[^{]*\b(Regra|RegraNegocioJava)\b/],
    ['callbacks', /\bimplements\b[^{]*\bICustomCallBack\b/]
];

const cache = new Map(); // sha256 -> { dir, arquivos, resumo, usado }
let raiz = null;

const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const apagar = (alvo) => fs.rmSync(alvo, { recursive: true, force: true });

function pastaRaiz() {
    if (raiz) return raiz;
    // sobras de processos que terminaram sem limpar
    for (const nome of fs.readdirSync(tmpdir())) {
        const m = nome.match(/^snkia-jadx-(\d+)-/);
        if (m && (Number(m[1]) === process.pid || !vivo(Number(m[1])))) { try { apagar(path.join(tmpdir(), nome)); } catch { /* de outro usuário */ } }
    }
    raiz = fs.mkdtempSync(path.join(tmpdir(), `${PREFIXO}${process.pid}-`)); // criada com 0700
    process.once('exit', () => { try { apagar(raiz); } catch { /* melhor esforço */ } });
    return raiz;
}

function doCache(sha) {
    for (const [k, v] of cache) if (Date.now() - v.usado > TTL_MS) { apagar(v.dir); cache.delete(k); }
    const item = cache.get(sha);
    if (!item) return null;
    item.usado = Date.now();
    cache.delete(sha); cache.set(sha, item); // mais recente no fim
    return item;
}

/** Um JADX por vez em todo o servidor: cada cliente é um processo, então a trava é um arquivo. */
async function comTrava(fn, espera = ESPERA_MS) {
    const arquivo = path.join(tmpdir(), 'snkia-jadx.lock');
    const limite = Date.now() + espera;
    for (;;) {
        try { fs.writeFileSync(arquivo, String(process.pid), { flag: 'wx', mode: 0o600 }); break; }
        catch (e) {
            if (e.code !== 'EEXIST') throw e;
            try {
                const dono = Number(fs.readFileSync(arquivo, 'utf8'));
                const idade = Date.now() - fs.statSync(arquivo).mtimeMs;
                if ((dono && !vivo(dono)) || idade > JADX_TIMEOUT_MS + 30000) { fs.rmSync(arquivo, { force: true }); continue; }
            } catch (err) { if (err.code === 'ENOENT') continue; throw err; }
            if (Date.now() > limite) throw new Error('outra descompilação está em andamento no servidor. Tente de novo em um minuto');
            await new Promise((r) => setTimeout(r, 500));
        }
    }
    try { return await fn(); } finally { fs.rmSync(arquivo, { force: true }); }
}

async function rodarJadx(jar, saida, trabalho) {
    const java = process.env.SANKHYA_JADX_JAVA || '/opt/jadx/jre/bin/java';
    const jadx = process.env.SANKHYA_JADX_JAR || '/opt/jadx/jadx.jar';
    if (!fs.existsSync(java) || !fs.existsSync(jadx)) {
        throw new Error('o JADX não está instalado neste servidor (SANKHYA_JADX_JAVA e SANKHYA_JADX_JAR). Use mge_modulo_baixar_jar e descompile no seu computador');
    }
    const args = ['-Xmx768m', '-XX:ActiveProcessorCount=2', '-XX:+ExitOnOutOfMemoryError', `-Djava.io.tmpdir=${trabalho}`, `-Duser.home=${trabalho}`,
        '-cp', jadx, 'jadx.cli.JadxCLI', '-j', '2', '--no-res', '--show-bad-code', '--quiet', '--config', 'none', '-d', saida, jar];
    const env = { PATH: '/usr/bin:/bin', HOME: trabalho, LANG: 'C.UTF-8', JADX_CONFIG_DIR: trabalho, JADX_CACHE_DIR: trabalho, JADX_TMP_DIR: trabalho };
    try {
        await runFile(java, args, { cwd: trabalho, env, timeout: JADX_TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024 });
    } catch (e) {
        if (e.killed) throw new Error(`a descompilação passou de ${JADX_TIMEOUT_MS / 1000} s e foi interrompida`);
        if (e.code === 3) throw new Error('o JADX ficou sem memória com este JAR');
        // Classe com problema também dá código diferente de zero: vale o que foi gerado.
        if (!fs.existsSync(path.join(saida, 'sources'))) {
            throw new Error(`o JADX falhou: ${String(e.stderr || e.stdout || e.message).replace(/\s+/g, ' ').trim().slice(-300)}`);
        }
    }
}

function listarArquivos(base) {
    const lista = [];
    const andar = (rel) => {
        for (const d of fs.readdirSync(path.join(base, rel), { withFileTypes: true })) {
            const r = rel ? `${rel}/${d.name}` : d.name;
            if (d.isDirectory()) andar(r); else if (d.isFile()) lista.push(r);
        }
    };
    if (fs.existsSync(base)) andar('');
    return lista.sort();
}

const nomeClasse = (arquivo) => arquivo.replace(/\.java$/, '').replaceAll('/', '.');
export const ehBiblioteca = (arquivo) => BIBLIOTECA.test(arquivo);

function resumir(dir, arquivos) {
    const r = { classes: 0, classesDeBibliotecas: 0, linhas: 0, pacotes: {}, botoes: [], eventos: [], acoesAgendadas: [], regras: [], callbacks: [], recursos: [], comAvisos: [], metodosNaoDescompilados: [] };
    for (const a of arquivos) {
        if (!a.endsWith('.java')) { r.recursos.push(a); continue; }
        if (ehBiblioteca(a)) { r.classesDeBibliotecas++; continue; }
        const txt = fs.readFileSync(path.join(dir, a), 'utf8');
        const classe = nomeClasse(a);
        r.classes++; r.linhas += txt.split('\n').length;
        const pacote = classe.split('.').slice(0, -1).join('.') || '(padrão)';
        r.pacotes[pacote] = (r.pacotes[pacote] || 0) + 1;
        for (const [tipo, re] of TIPOS) if (re.test(txt)) r[tipo].push(classe);
        if (/Method not decompiled/.test(txt)) r.metodosNaoDescompilados.push(classe);
        else if (/JADX (WARN|ERROR)/.test(txt)) r.comAvisos.push(classe);
    }
    return r;
}

/** Corta as listas longas do resumo: um JAR com milhares de classes não pode inundar a conversa. */
export function resumoCurto(resumo, max = 60) {
    return Object.fromEntries(Object.entries(resumo).map(([k, v]) => {
        if (Array.isArray(v)) return [k, v.length > max ? [...v.slice(0, max), `… e mais ${v.length - max}`] : v];
        if (v && typeof v === 'object') {
            const e = Object.entries(v).sort((a, b) => b[1] - a[1]);
            return [k, Object.fromEntries(e.length > max ? [...e.slice(0, max), ['…', `e mais ${e.length - max} pacotes`]] : e)];
        }
        return [k, v];
    }));
}

/** Descompila (ou reaproveita) e devolve { sha256, resumo, doCache }. `dados` já conferido por baixarJar. */
export async function descompilar(dados) {
    const sha256 = createHash('sha256').update(dados).digest('hex');
    const pronto = () => { const c = doCache(sha256); return c && { sha256, resumo: c.resumo, doCache: true }; };
    return pronto() || comTrava(async () => {
        const repetido = pronto(); // terminou enquanto esperávamos
        if (repetido) return repetido;
        const dir = fs.mkdtempSync(path.join(pastaRaiz(), 'jar-'));
        try {
            const fonte = path.join(dir, 'fonte');
            const saida = path.join(dir, 'saida');
            const trabalho = path.join(dir, 'tmp');
            fs.mkdirSync(trabalho);
            const recursos = [];
            let total = 0;
            for (const { nome, dados: conteudo } of entradasZip(dados)) {
                total += conteudo.length;
                if (total > MAX_EXPANDIDO) throw new Error('o conteúdo do JAR expandido passa de 200 MiB');
                const seguro = !nome.includes('\\') && !nome.includes('\0') && !nome.split('/').some((p) => p === '' || p === '.' || p === '..');
                if (seguro && RECURSO_TEXTO.test(nome) && conteudo.length <= MAX_RECURSO) recursos.push([nome, conteudo]);
            }
            const jar = path.join(dir, 'modulo.jar');
            fs.writeFileSync(jar, dados, { mode: 0o600 });
            await rodarJadx(jar, saida, trabalho);
            if (!fs.existsSync(path.join(saida, 'sources'))) throw new Error('o JADX não gerou código: o JAR não tem classes');
            fs.renameSync(path.join(saida, 'sources'), fonte);
            for (const [nome, conteudo] of recursos) {
                const destino = path.join(fonte, 'recursos', nome);
                // nomes que colidem (arquivo e pasta iguais) ficam de fora, sem derrubar o resto
                try { fs.mkdirSync(path.dirname(destino), { recursive: true }); fs.writeFileSync(destino, conteudo, { flag: 'wx' }); } catch { /* ignorado */ }
            }
            for (const sobra of [jar, saida, trabalho]) apagar(sobra);
            const arquivos = listarArquivos(fonte);
            if (arquivos.reduce((s, a) => s + fs.statSync(path.join(fonte, a)).size, 0) > MAX_FONTE) throw new Error('o fonte gerado passa de 200 MiB');
            const resumo = resumir(fonte, arquivos);
            cache.set(sha256, { dir, fonte, arquivos, resumo, usado: Date.now() });
            while (cache.size > MAX_CACHE) { const [k, v] = cache.entries().next().value; apagar(v.dir); cache.delete(k); }
            return { sha256, resumo, doCache: false };
        } catch (e) { apagar(dir); throw e; }
    });
}

function exigir(sha) {
    const item = doCache(String(sha || '').toLowerCase());
    if (!item) throw new Error('este JAR não está descompilado nesta sessão (o resultado é temporário). Chame mge_modulo_descompilar_jar e use o sha256 devolvido');
    return item;
}

/** ZIP do fonte. Se passar do limite, tenta sem as bibliotecas embutidas. */
export function zipDoFonte(sha, limite) {
    const { fonte, arquivos } = exigir(sha);
    const montar = (lista) => criarZip(lista.map((a) => [a, fs.readFileSync(path.join(fonte, a))]));
    const completo = montar(arquivos);
    if (completo.length <= limite) return { dados: completo, semBibliotecas: false };
    const proprio = montar(arquivos.filter((a) => !ehBiblioteca(a)));
    return proprio.length <= limite ? { dados: proprio, semBibliotecas: true } : null;
}

export function criarZip(itens) {
    const locais = [], centrais = [];
    let pos = 0;
    if (itens.length > 65535) throw new Error('arquivos demais para o ZIP');
    for (const [nome, conteudo] of itens) {
        const n = Buffer.from(nome), d = zlib.deflateRawSync(conteudo), crc = zlib.crc32(conteudo);
        const l = Buffer.alloc(30);
        l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(0x0800, 6); l.writeUInt16LE(8, 8); l.writeUInt16LE(0x21, 12);
        l.writeUInt32LE(crc, 14); l.writeUInt32LE(d.length, 18); l.writeUInt32LE(conteudo.length, 22); l.writeUInt16LE(n.length, 26);
        const c = Buffer.alloc(46);
        c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); l.copy(c, 6, 4, 30); c.writeUInt32LE(pos, 42);
        locais.push(l, n, d); centrais.push(c, n);
        pos += 30 + n.length + d.length;
    }
    const tam = centrais.reduce((s, b) => s + b.length, 0);
    const fim = Buffer.alloc(22);
    fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(itens.length, 8); fim.writeUInt16LE(itens.length, 10); fim.writeUInt32LE(tam, 12); fim.writeUInt32LE(pos, 16);
    return Buffer.concat([...locais, ...centrais, fim]);
}

/** Acha o arquivo pelo nome completo, pelo simples ou pelo caminho do recurso. Nunca monta caminho com o texto recebido. */
function localizar(arquivos, pedido) {
    const p = String(pedido || '').trim().replace(/\.(java|class)$/, '');
    if (!p) throw new Error('informe a classe');
    const semInterna = p.replace(/\$.*$/, '');
    const direto = arquivos.find((a) => a === p || a === `recursos/${p}` || (a.endsWith('.java') && nomeClasse(a) === semInterna.replaceAll('/', '.')));
    if (direto) return direto;
    const simples = arquivos.filter((a) => a.endsWith('.java') ? nomeClasse(a).split('.').pop().toLowerCase() === semInterna.toLowerCase() : a.split('/').pop().toLowerCase() === p.toLowerCase());
    if (simples.length === 1) return simples[0];
    if (simples.length) throw new Error(`há ${simples.length} arquivos com esse nome: ${simples.slice(0, 10).join(', ')}. Informe o nome completo`);
    throw new Error(`"${p.slice(0, 120)}" não existe neste JAR. Procure com mge_modulo_buscar_codigo`);
}

export function lerClasse(sha, classe, parte = 1) {
    const { fonte, arquivos } = exigir(sha);
    const arquivo = localizar(arquivos, classe);
    const linhas = fs.readFileSync(path.join(fonte, arquivo), 'utf8').split('\n');
    const partes = [];
    let atual = [], tamanho = 0;
    linhas.forEach((linha, i) => {
        const texto = `${i + 1}\t${linha.length > 2000 ? `${linha.slice(0, 2000)}… [linha cortada]` : linha}`;
        if (tamanho + texto.length > PARTE_CHARS && atual.length) { partes.push(atual.join('\n')); atual = []; tamanho = 0; }
        atual.push(texto); tamanho += texto.length + 1;
    });
    partes.push(atual.join('\n'));
    if (parte > partes.length) throw new Error(`${arquivo} tem ${partes.length} parte(s)`);
    return { arquivo, linhas: linhas.length, parte, partes: partes.length, codigo: partes[parte - 1] };
}

export function buscarCodigo(sha, texto, { incluirBibliotecas = false, limite = 60 } = {}) {
    const { fonte, arquivos } = exigir(sha);
    const alvo = String(texto).toLowerCase();
    const achados = [];
    let total = 0, comAchado = 0;
    for (const a of arquivos) {
        if (!incluirBibliotecas && ehBiblioteca(a)) continue;
        let aqui = 0;
        fs.readFileSync(path.join(fonte, a), 'utf8').split('\n').forEach((linha, i) => {
            const pos = linha.toLowerCase().indexOf(alvo);
            if (pos < 0) return;
            total++; aqui++;
            const ini = Math.max(0, pos - 120);
            if (achados.length < limite) achados.push(`${a}:${i + 1}: ${linha.slice(ini, ini + 300).trim()}`);
        });
        if (aqui) comAchado++;
    }
    return { total, arquivos: comAchado, mostrados: achados.length, achados };
}
