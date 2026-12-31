// Máscara em XML do Sankhya. Descobre de que campo é cada valor e esconde o protegido, em qualquer embrulho
// (CDATA, comentário, <value>). O campo pode estar na tag, em um atributo, na tag ao lado ou só na posição (f0, f1...).
// Lê o texto uma vez: o custo é proporcional ao tamanho.

export const NOME_DO_PAR = ['name', 'nome', 'fieldName', 'campo', 'chave', 'key', 'parametro', 'field', 'coluna', 'column'];
/** 'CODUSU, ,SENHA' → ['CODUSU', '', 'SENHA']: o nome em branco guarda a posição. */
export const separarNomes = (x) => (/[,;]/.test(x) ? x.split(/[,;]/).map((n) => n.trim()) : x.split(/\s+/).filter(Boolean));

export const VALOR_DO_PAR = ['value', 'valor', 'content', 'conteudo', 'text', 'val', 'dado'];

export const EH_CABECALHO = /^(?:fields?|fieldset|campos?|colunas?|columns?|headers?|cabecalho|names?|nomes?|fieldsMetadata)$/i;
const NOMES = new Set(NOME_DO_PAR.map((n) => n.toLowerCase()));
const VALORES = new Set(VALOR_DO_PAR);
// nome de tag ou atributo: aceita acento, ponto e hífen (<Usuario.SENHA>)
const NOME = String.raw`(?:[\w-]{1,64}:)?([\p{L}_][\p{L}\p{N}_$.\-]{0,127})`;
const ATRIBUTO = new RegExp(String.raw`((?:^|\s)${NOME}\s*=\s*)("[^"]*"|'[^']*'|[^\s"'<>=]+)`, 'gu');
// `>` dentro de aspas não fecha a tag; se as aspas não fecham (texto cortado), vale o primeiro `>`
const TAG = new RegExp(String.raw`<(\/?)${NOME}(\s(?:[^<>"']|"[^"]*"|'[^']*')*|\/)?>`, 'uy');
const TAG_CORTADA = new RegExp(String.raw`<(\/?)${NOME}(\s[^<>]*)>`, 'uy');
const COLUNA = /^(?:field|column|coluna|campo|col)$/i;
const ESTRUTURA = /^(?:type|tipo|xmlns|nil)$/i;

const semAspas = (v) => (/^["']/.test(v) ? v.slice(1, -1) : v);
/** Nomes de campo citados nos atributos da tag. */
const nomesNosAtributos = (attrs) => [...attrs.matchAll(ATRIBUTO)].filter((m) => NOMES.has(m[2].toLowerCase())).map((m) => semAspas(m[3]).trim()).filter((n) => n.length <= 128);

/** Separa o XML em tags e trechos de valor. CDATA e comentário fazem parte do trecho. */
function separar(s) {
    const partes = []; let i = 0; let inicio = 0; let valor = '';
    const fecharTrecho = (fim) => { if (fim > inicio) partes.push({ de: inicio, ate: fim, valor }); valor = ''; };
    const semFim = {}; // já se sabe que não há outro fechamento: não procura de novo
    const especial = (abre, fecha, guarda) => {
        if (semFim[fecha] || !s.startsWith(abre, i)) return false;
        const f = s.indexOf(fecha, i + abre.length);
        if (f < 0) { semFim[fecha] = true; return false; }
        if (guarda) valor += s.slice(i + abre.length, f);
        i = f + fecha.length; return true;
    };
    while (i < s.length) {
        const p = s.indexOf('<', i);
        if (p < 0) break;
        valor += s.slice(i, p); i = p;
        if (especial('<![CDATA[', ']]>', true) || especial('<!--', '-->', false)) continue;
        TAG.lastIndex = TAG_CORTADA.lastIndex = i; const m = TAG.exec(s) ?? TAG_CORTADA.exec(s);
        if (!m) { valor += '<'; i += 1; continue; }
        fecharTrecho(i);
        const attrs = m[3] ?? '';
        const fim = i + m[0].length;
        partes.push({ de: i, ate: fim, tag: m[2], fecha: m[1] === '/', attrs, vazia: attrs.endsWith('/') });
        i = inicio = fim;
    }
    valor += s.slice(i); fecharTrecho(s.length);
    return partes;
}

/** Listas de colunas no XML: <fieldset list="CODUSU, SENHA"/> ou <fields>CODUSU, SENHA</fields>, com qualquer espaço ou quebra. */
export const listasNoXml = (s) => listasDasPartes(separar(s)).map((l) => l.texto);
function listasDasPartes(partes) {
    const out = [];
    // <field>X</field> e <name>X</name> são uma coluna; só é lista se trouxer várias
    const por = (i, nome, v) => { if (v && v.length < 20_000 && (/[,;]/.test(v) || !NOMES.has(nome.toLowerCase()))) out.push({ i, texto: v.trim() }); };
    partes.forEach((p, i) => {
        if (!p.tag || p.fecha) return;
        if (EH_CABECALHO.test(p.tag)) por(i, p.tag, partes[i + 1]?.valor);
        for (const m of p.attrs.matchAll(ATRIBUTO)) if (/^list$/i.test(m[2]) || (EH_CABECALHO.test(m[2]) && !NOMES.has(m[2].toLowerCase()))) por(i, m[2], semAspas(m[3]));
    });
    return out;
}

/** Liga cada tag à que a fecha. Sem fechamento (texto cortado), ela vale até a próxima tag que não seja de valor. */
function parear(partes) {
    const abertas = new Map();
    partes.forEach((p, i) => {
        if (!p.tag || p.vazia) return;
        const pilha = abertas.get(p.tag) ?? abertas.set(p.tag, []).get(p.tag);
        if (!p.fecha) pilha.push(i);
        else if (pilha.length) { const a = pilha.pop(); partes[a].fim = i; p.abre = a; }
    });
    let proxima = partes.length; let aberta = partes.length;
    for (let i = partes.length - 1; i >= 0; i--) {
        const p = partes[i];
        if (!p.tag) continue;
        if (!p.fecha && !p.vazia) { p.fim ??= proxima; p.filha = aberta; }
        if (VALORES.has(p.tag.toLowerCase())) { if (p.fecha) proxima = i; continue; }
        proxima = i; if (!p.fecha) aberta = i;
    }
}

/**
 * <nome>SENHA</nome><tipo>S</tipo><valor>v</valor>: entre tags irmãs, o valor é do nome anterior. Se o grupo começa
 * pelo valor, a ordem é a inversa: ele é do nome seguinte e, na dúvida, também do anterior.
 */
function irmaos(partes) {
    const grupos = [{ nomes: [], itens: [] }];
    const fechar = ({ nomes, itens }) => {
        if (!nomes.length) return;
        const inverso = !itens[0].nome; let anterior = null; let seguinte = null;
        for (const x of itens) if (x.nome) anterior = x.nome; else x.p.irmaos = anterior ? [anterior] : [];
        if (inverso) for (const x of itens.reverse()) if (x.nome) seguinte = x.nome; else if (seguinte) x.p.irmaos.push(seguinte);
    };
    partes.forEach((p, i) => {
        if (!p.tag) return;
        if (p.fecha) { if (p.abre !== undefined && grupos.length > 1 && grupos.at(-1).dono === p.abre) fechar(grupos.pop()); return; }
        const par = partes[p.fim]?.abre === i; const g = grupos.at(-1);
        if (VALORES.has(p.tag.toLowerCase())) g.itens.push({ p });
        else if (NOMES.has(p.tag.toLowerCase()) && par && p.fim === i + 2) {
            const nome = partes[i + 1].valor?.trim();
            if (nome && nome.length <= 128) { g.nomes.push(nome); g.itens.push({ nome }); }
        }
        if (par) grupos.push({ dono: i, nomes: [], itens: [] });
    });
    while (grupos.length) fechar(grupos.pop());
}

/** Nome da coluna em <field name="X"/>, <field><name>X</name></field> ou <field>X</field>. */
function nomeDaColuna(partes, i) {
    const p = partes[i]; const [doAtributo] = nomesNosAtributos(p.attrs);
    if (doAtributo || p.vazia) return doAtributo ?? '';
    let direto = '';
    for (let j = i + 1; j < Math.min(p.fim ?? 0, i + 40); j++) {
        const x = partes[j];
        if (!x.tag) { if (j === i + 1) direto = x.valor.trim(); continue; }
        if (!x.fecha && NOMES.has(x.tag.toLowerCase())) { const v = partes[j + 1]?.valor?.trim(); if (v) return v.length <= 128 ? v : ''; }
    }
    return direto.length <= 128 ? direto : '';
}

/** Nomes de cada bloco de metadata: <field name="X"/> na ordem de f0, f1... */
function blocosDeNomes(partes) {
    const blocos = []; let novo = true;
    partes.forEach((p, i) => {
        if (!p.tag || p.fecha) return;
        if (/^f\d+$/i.test(p.tag) || /(?:^|[\s:])f\d+\s*=/i.test(p.attrs)) { novo = true; return; }
        if (!COLUNA.test(p.tag)) return;
        if (novo) { blocos.push({ i, nomes: [] }); novo = false; }
        blocos.at(-1).nomes.push(nomeDaColuna(partes, i));
    });
    return blocos.filter((b) => b.nomes.some(Boolean));
}

/** Colunas seguidas, sem outra tag no meio. */
function gruposDeColunas(partes) {
    const grupos = []; let fim = -1; let ultimo = false;
    partes.forEach((p, i) => {
        if (!p.tag || i < fim) return;
        if (p.fecha || !COLUNA.test(p.tag)) { ultimo = false; return; }
        if (!ultimo) grupos.push({ i, nomes: [] });
        ultimo = true; grupos.at(-1).nomes.push(nomeDaColuna(partes, i)); fim = p.vazia ? i : (p.fim ?? i) + 1;
    });
    return grupos;
}

/** Cabeçalhos com o alcance de cada um: o elemento da tabela, e não a tabela ao lado. `<metadata>` e `<fields>` só embrulham. */
function cabecalhosDasTabelas(partes) {
    const pai = []; const abertas = [];
    partes.forEach((p, i) => {
        while (abertas.length && partes[abertas.at(-1)].fim <= i) abertas.pop();
        pai[i] = abertas.at(-1);
        if (p.tag && !p.fecha && !p.vazia && partes[p.fim]?.abre === i) abertas.push(i);
    });
    const embrulho = (i) => EH_CABECALHO.test(partes[i].tag) || COLUNA.test(partes[i].tag) || /^metadata$/i.test(partes[i].tag);
    // lista em atributo da tabela (<t fields="A,B">) vale só dentro dela
    const comAlcance = (cab) => {
        let dono = cab.i; while (dono !== undefined && embrulho(dono)) dono = pai[dono];
        const ate = dono === undefined ? partes.length : partes[dono].vazia ? dono + 1 : partes[dono].fim;
        let tabela = cab.i + 1; while (tabela < ate && !(partes[tabela].tag && !partes[tabela].fecha && pai[tabela] === dono && !embrulho(tabela))) tabela += 1;
        return { ...cab, dono, ate, tabela };
    };
    // embrulho sem colunas também conta: encerra o cabeçalho anterior
    const vazios = partes.flatMap((p, i) => (p.tag && !p.fecha && embrulho(i) && !COLUNA.test(p.tag) ? [{ i, nomes: [] }] : []));
    const cabecalhos = [...vazios, ...gruposDeColunas(partes), ...listasDasPartes(partes).map(({ i, texto }) => ({ i, nomes: separarNomes(texto) }))]
        .sort((a, b) => a.i - b.i).map(comAlcance);
    /** A linha é da tabela deste cabeçalho: filha direta do dono, ou dentro da primeira tabela depois dele. */
    const alcanca = (c, i, noAtributo) => {
        const linha = noAtributo ? i : pai[i]; let b = linha;
        if (linha === c.dono) return true;
        while (b !== undefined && pai[b] !== c.dono) b = pai[b];
        return b !== undefined && (b === linha || b === c.tabela);
    };
    return { cabecalhos, alcanca };
}

/**
 * Posições protegidas em qualquer leitura possível do cabeçalho: a tabela vazia não tem linhas que a separem da seguinte
 * (<field/><field/><rows/><field/>), e sem cabeçalho algum os nomes podem vir na primeira linha (<f0>COD</f0><f1>SENHA</f1>).
 */
function posicoesNaDuvida(partes, blocos, regra, protegido) {
    const finos = gruposDeColunas(partes).map((g) => g.nomes);
    const out = new Map(); const por = (n, i) => { if (protegido(n) && !out.has(i)) out.set(i, n); };
    if (finos.filter((l) => l.some(Boolean)).length > blocos.length) for (const l of finos) l.forEach(por);
    if (!blocos.length && !regra.daResposta?.length) partes.forEach((p, i) => {
        if (!p.tag || p.fecha) return;
        const f = /^f(\d{1,6})$/i.exec(p.tag); const v = partes[i + 1]?.valor?.trim();
        if (f && v && v.length <= 128) por(v, Number(f[1]));
        for (const m of p.attrs.matchAll(ATRIBUTO)) { const g = /^f(\d{1,6})$/i.exec(m[2]); if (g && m[3].length <= 130) por(semAspas(m[3]).trim(), Number(g[1])); }
    });
    return out;
}

/**
 * @param regra {campo, listas, padrao} de core/lgpd-mask.js
 * @param troca (nome, valor) => marca | null
 */
export function mascararXml(s, regra, troca, nomeNaPosicao) {
    if (!s.includes('<')) return s;
    const partes = separar(s); parear(partes); irmaos(partes);
    const blocos = blocosDeNomes(partes); let bloco = -1;
    const vistos = new Map();
    const protegido = (n) => { if (!n) return false; if (!vistos.has(n)) vistos.set(n, !!regra.campo(n)); return vistos.get(n); };
    const naDuvida = posicoesNaDuvida(partes, blocos, regra, protegido);
    const { cabecalhos, alcanca } = regra.nadaPassa ? cabecalhosDasTabelas(partes) : { cabecalhos: [] }; let atual = -1; const emVigor = [];
    // null: não é posição, ou é de campo comum | {nome} | {tudo: true}: posição desconhecida, nada passa
    const daPosicao = (tag, i, noAtributo = false) => {
        const n = /^f(\d{1,6})$/i.exec(tag); if (!n) return null;
        const nome = (blocos[bloco] ?? blocos[0])?.nomes[Number(n[1])];
        if (protegido(nome)) return { nome };
        // várias tabelas na mesma resposta: na dúvida de qual cabeçalho vale, basta um deles proteger a posição
        const outro = naDuvida.get(Number(n[1])) ?? regra.daResposta?.map((l) => l[Number(n[1])]).find(protegido);
        if (outro) return { nome: outro };
        // pedido com segredo: só passa o que o cabeçalho da própria tabela nomeia
        if (regra.nadaPassa) { const c = emVigor.at(-1); return c?.nomes[Number(n[1])] && alcanca(c, i, noAtributo) ? null : { tudo: true }; }
        if (nome) return null;
        if (!regra.listas) return null;
        if (!regra.listas.length) return { tudo: true };
        const pedido = nomeNaPosicao(regra, Number(n[1])); return pedido ? { nome: pedido } : null;
    };
    const marcaDe = (dono, valor) => (dono.tudo ? (valor.trim() ? regra.padrao : null) : troca(dono.nome, valor));
    const donos = []; const out = []; let ate = 0;
    const por = (p, texto) => { out.push(s.slice(ate, p.de), texto); ate = p.ate; };
    partes.forEach((p, i) => {
        while (donos.length && donos.at(-1).fim <= i) donos.pop();
        if (!p.tag) {
            // o dono de fora e o mais próximo bastam
            const marca = donos.length ? marcaDe(donos.at(-1), p.valor) ?? marcaDe(donos[0], p.valor) : null;
            if (marca) por(p, marca);
            return;
        }
        if (p.fecha) return;
        while (blocos[bloco + 1]?.i <= i) bloco += 1;
        while (emVigor.length && emVigor.at(-1).ate <= i) emVigor.pop();
        while (cabecalhos[atual + 1]?.i <= i) { atual += 1; if (cabecalhos[atual].ate > i) emVigor.push(cabecalhos[atual]); }
        const citados = p.attrs ? nomesNosAtributos(p.attrs) : [];
        const nome = [p.tag, ...(p.irmaos ?? []), ...citados].find(protegido);
        const dono = nome ? { nome } : daPosicao(p.tag, i);
        const attrs = p.attrs.replace(ATRIBUTO, (m, antes, attr, valor) => {
            const a = attr.toLowerCase();
            // dentro de um campo protegido, o valor pode estar em qualquer atributo da tag filha
            const quem = (VALORES.has(a) ? dono : daPosicao(attr, i, true)) ?? (NOMES.has(a) || ESTRUTURA.test(a) ? null : donos.at(-1));
            const marca = quem && marcaDe(quem, semAspas(valor));
            return marca ? `${antes}"${marca}"` : m;
        });
        if (attrs !== p.attrs) por(p, s.slice(p.de, p.ate - 1 - p.attrs.length) + attrs + '>');
        if (!dono || p.vazia) return;
        // <column name="TELEFONE"><description>Telefone</description>: rótulo não é valor. Em segredo, nada passa.
        const fim = dono.nome && !protegido(p.tag) && citados.includes(dono.nome) && !regra.segredo?.(dono.nome) ? Math.min(p.fim, p.filha) : p.fim;
        donos.push({ ...dono, fim: Math.min(fim, donos.at(-1)?.fim ?? Infinity) });
    });
    return ate ? out.join('') + s.slice(ate) : s;
}
