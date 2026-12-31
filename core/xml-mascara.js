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
/** Tag que diz um nome, e não um valor: <nomeCampo>SENHA</nomeCampo>, mas não <TIPO>INTERNO</TIPO>. */
const DIZ_NOME = /nome|name|campo|field|colun|column|chave|key|param|^col$/i;
const POSICAO = /^f\d+$/i;

const semAspas = (v) => (/^["']/.test(v) ? v.slice(1, -1) : v);
/** Nomes de campo citados nos atributos da tag. */
const nomesNosAtributos = (attrs) => [...attrs.matchAll(ATRIBUTO)].filter((m) => NOMES.has(m[2].toLowerCase())).map((m) => semAspas(m[3]).trim()).filter((n) => n.length <= 128);

/** Separa o XML em tags e trechos de valor. CDATA e comentário fazem parte do trecho. */
export function separar(s) {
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
export const listasNoXml = (partes) => listasDasPartes(partes).map((l) => l.texto);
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
        if (VALORES.has(p.tag.toLowerCase()) || (p.attrs && valorNoAtributo(p.attrs) !== null)) { if (p.fecha) proxima = i; continue; } // valor não é rótulo
        proxima = i; if (!p.fecha) aberta = i;
    }
}

const valorNoAtributo = (attrs) => { const m = [...attrs.matchAll(ATRIBUTO)].find((x) => VALORES.has(x[2].toLowerCase())); return m ? semAspas(m[3]).trim() : null; };
/**
 * Nome dito por uma tag, pelo conteúdo e não pelo formato: o texto, um atributo de nome, ou a única tag dentro dela. Havendo
 * um protegido, vale ele: <name>X</name>, <field key="false">X</field>, <field name="X"></field>, <field><name value="X"/></field>.
 */
function nomeDaTag(partes, i, protegido, fundo = 0) {
    const p = partes[i]; const par = partes[p.fim]?.abre === i;
    if (!p.vazia && (!par || p.fim > i + 12)) return null;
    const dentro = p.vazia ? [] : partes.slice(i + 1, p.fim).filter((x) => x.tag || x.valor.trim());
    const texto = dentro.length === 1 && !dentro[0].tag ? dentro[0].valor.trim() : null;
    const atributos = p.attrs ? nomesNosAtributos(p.attrs) : []; const valor = p.attrs ? valorNoAtributo(p.attrs) : null;
    const eNome = NOMES.has(p.tag.toLowerCase());
    if (texto && !DIZ_NOME.test(p.tag)) return null;
    if (texto) return [texto, ...atributos].find(protegido) && !protegido(texto) ? null : texto; // <field name="X">v</field> é um par completo
    if (!dentro.length) return valor !== null && (!eNome || atributos.some(protegido)) ? null : [valor, ...atributos].find((n) => n && protegido(n)) ?? (eNome ? valor : null) ?? atributos[0] ?? null;
    const unica = dentro[0].tag && !dentro[0].fecha && (dentro.length === 1 ? dentro[0].vazia : partes[dentro[0].fim] === dentro.at(-1));
    const filho = unica && fundo < 3 && valor === null && !VALORES.has(dentro[0].tag.toLowerCase()) ? nomeDaTag(partes, partes.indexOf(dentro[0], i), protegido, fundo + 1) : null;
    return filho && !atributos.some(protegido) ? filho : null;
}

/**
 * <nome>SENHA</nome><tipo>S</tipo><valor>v</valor>: entre tags irmãs, o valor é do nome anterior. Se o grupo começa
 * pelo valor ou termina por um nome, a ordem pode ser a inversa: ele é do nome seguinte e, na dúvida, também do anterior.
 */
function irmaos(partes, protegido) {
    const grupos = [{ nomes: [], itens: [], textos: [], nivel: 0 }];
    const fechar = ({ nomes, itens, textos, dono, doPai }) => {
        // valor uma tag mais fundo só interessa se não há outro mais perto
        if (itens.some((x) => x.p && !x.longe)) itens = itens.filter((x) => !x.longe);
        if (doPai?.length) for (const x of itens) if (x.longe) x.p.doPai = doPai;
        if (!nomes.length) return;
        // <field value="v"><name>SENHA</name></field>: o nome na tag filha vale para o valor da tag de fora, no atributo ou solto
        const filho = dono === undefined ? null : nomes.find(protegido);
        if (filho) { partes[dono].nomeFilho = filho; if (!itens.some((x) => x.p)) for (const x of textos) x.nomeFilho = filho; }
        // nomes seguidos são do mesmo par (<name>SENHA</name><key>false</key>): basta um ser protegido; senão, o mais próximo
        const ligar = (lista) => {
            let nome = null; let depoisDeValor = true;
            for (const x of lista) {
                if (x.p) { depoisDeValor = true; if (nome) x.p.irmaos.push(nome); continue; }
                if (depoisDeValor || !protegido(nome)) nome = x.nome;
                depoisDeValor = false;
            }
        };
        const inverso = !itens[0].nome || !!itens.at(-1).nome; // há nome depois do último valor: não se sabe de que lado é o par
        for (const x of itens) if (x.p) x.p.irmaos ??= [];
        ligar(itens); if (inverso) ligar(itens.reverse());
    };
    partes.forEach((p, i) => {
        if (!p.tag) { grupos.at(-1).textos.push(p); return; }
        if (p.fecha) { if (p.abre !== undefined && grupos.length > 1 && grupos.at(-1).dono === p.abre) {
            const g = grupos.pop(); const fora = grupos.at(-1); fechar(g); if (g.nivel > 3) return;
            const temValor = g.itens.some((x) => x.p && !x.longe); const solto = g.textos.some((x) => x.valor.trim());
            // nome sem valor na própria tag é do valor que está na tag de fora: <field><name>SENHA</name><type>S</type></field><value>v</value>
            const nome = !temValor && !g.temValor && (g.nomes.find(protegido) ?? (solto ? null : g.doPai.find(protegido)));
            if (nome) { fora.nomes.push(nome); fora.itens.push({ nome }); fora.nivel = Math.max(fora.nivel, g.nivel + 1); }
            else if (temValor && !g.nomes.length && !g.doPai.length && !POSICAO.test(partes[g.dono].tag)) for (const x of g.itens) if (x.p && !x.longe) fora.itens.push({ p: x.p, longe: true });
        } return; }
        const par = partes[p.fim]?.abre === i; const g = grupos.at(-1); const ehNome = NOMES.has(p.tag.toLowerCase()) || COLUNA.test(p.tag);
        const valor = p.attrs ? valorNoAtributo(p.attrs) : null;
        if (VALORES.has(p.tag.toLowerCase()) || (valor !== null && !ehNome && !nomesNosAtributos(p.attrs).length)) { g.itens.push({ p }); p.doPai = g.doPai; }
        else {
            const nome = nomeDaTag(partes, i, protegido);
            if (nome && nome.length <= 128 && (ehNome || protegido(nome))) { g.nomes.push(nome); g.itens.push({ nome }); }
        }
        if (par) grupos.push({ dono: i, doPai: p.attrs ? nomesNosAtributos(p.attrs) : [], nomes: [], itens: [], textos: [], nivel: 0, temValor: valor !== null && !ehNome });
    });
    while (grupos.length) fechar(grupos.pop());
}

/** Nome da coluna em <field name="X"/>, <field><name>X</name></field> ou <field>X</field>. */
function nomeDaColuna(partes, i, protegido) {
    // com mais de um possível nome (key="false" name="SENHA"), basta um ser protegido; senão, vale `name`
    const p = partes[i]; const nomes = nomesNosAtributos(p.attrs); const filhos = [];
    const doAtributo = nomes.find(protegido) ?? (nomes.length > 1 ? semAspas([...p.attrs.matchAll(ATRIBUTO)].find((m) => /^name$/i.test(m[2]))?.[3] ?? nomes[0]).trim() : nomes[0]);
    if (p.vazia || protegido(doAtributo)) return doAtributo ?? '';
    const geral = nomeDaTag(partes, i, protegido); if (protegido(geral)) return geral;
    let direto = '';
    for (let j = i + 1; j < Math.min(p.fim ?? 0, i + 40); j++) {
        const x = partes[j];
        if (!x.tag) { if (j === i + 1) direto = x.valor.trim(); continue; }
        if (!x.fecha && NOMES.has(x.tag.toLowerCase())) { const v = nomeDaTag(partes, j, protegido) ?? partes[j + 1]?.valor?.trim(); if (v && v.length <= 128) filhos.push({ v, name: /^name$/i.test(x.tag) }); }
    }
    if (protegido(direto)) return direto;
    return filhos.find((f) => protegido(f.v))?.v ?? doAtributo ?? (filhos.find((f) => f.name) ?? filhos[0])?.v ?? (direto.length <= 128 ? direto : '');
}

/** Nomes de cada bloco de metadata: <field name="X"/> na ordem de f0, f1... */
function blocosDeNomes(partes, protegido) {
    const blocos = []; let novo = true; let fim = -1;
    partes.forEach((p, i) => {
        if (!p.tag || p.fecha || i < fim) return;
        if (/^f\d+$/i.test(p.tag) || /(?:^|[\s:])f\d+\s*=/i.test(p.attrs)) { novo = true; return; }
        if (!COLUNA.test(p.tag)) return;
        if (novo) { blocos.push({ i, nomes: [] }); novo = false; }
        const nome = nomeDaColuna(partes, i, protegido); blocos.at(-1).nomes.push(nome);
        if (nome && !p.vazia) fim = p.fim ?? i; // <field><name>X</name><campo>Y</campo></field> é uma coluna só
    });
    return blocos.filter((b) => b.nomes.some(Boolean));
}

/** Colunas seguidas, sem outra tag no meio. */
function gruposDeColunas(partes, protegido) {
    const grupos = []; let fim = -1; let ultimo = false;
    partes.forEach((p, i) => {
        if (!p.tag || i < fim) return;
        if (p.fecha || !COLUNA.test(p.tag)) { ultimo = false; return; }
        if (!ultimo) grupos.push({ i, nomes: [] });
        ultimo = true; grupos.at(-1).nomes.push(nomeDaColuna(partes, i, protegido)); fim = p.vazia ? i : (p.fim ?? i) + 1;
    });
    return grupos;
}

/** Cabeçalhos com o alcance de cada um: o elemento da tabela, e não a tabela ao lado. `<metadata>` e `<fields>` só embrulham. */
function cabecalhosDasTabelas(partes, protegido) {
    const pai = []; const abertas = [];
    partes.forEach((p, i) => {
        while (abertas.length && partes[abertas.at(-1)].fim <= i) abertas.pop();
        pai[i] = abertas.at(-1);
        if (p.tag && !p.fecha && !p.vazia && partes[p.fim]?.abre === i) abertas.push(i);
    });
    const tipos = new Map();
    const embrulho = (i) => {
        const { tag } = partes[i]; let r = tipos.get(tag);
        if (r === undefined) tipos.set(tag, r = EH_CABECALHO.test(tag) || COLUNA.test(tag) || /^metadata$/i.test(tag));
        return r;
    };
    // lista em atributo da tabela (<t fields="A,B">) vale só dentro dela. Uma passada para cada dado: custo proporcional
    const donoDe = []; const tabelaDe = []; const proxima = new Map();
    partes.forEach((p, i) => { donoDe[i] = p.tag && embrulho(i) ? (pai[i] === undefined ? undefined : donoDe[pai[i]]) : i; });
    for (let i = partes.length - 1; i >= 0; i--) {
        tabelaDe[i] = proxima.get(donoDe[i]);
        if (partes[i].tag && !partes[i].fecha && !embrulho(i)) proxima.set(pai[i], i);
    }
    const comAlcance = (cab) => {
        const dono = donoDe[cab.i];
        return { ...cab, dono, ate: dono === undefined ? partes.length : partes[dono].vazia ? dono + 1 : partes[dono].fim, tabela: tabelaDe[cab.i] };
    };
    // embrulho sem colunas também conta: encerra o cabeçalho anterior
    const vazios = partes.flatMap((p, i) => (p.tag && !p.fecha && embrulho(i) && !COLUNA.test(p.tag) ? [{ i, nomes: [] }] : []));
    const cabecalhos = [...vazios, ...gruposDeColunas(partes, protegido), ...listasDasPartes(partes).map(({ i, texto }) => ({ i, nomes: separarNomes(texto) }))]
        .sort((a, b) => a.i - b.i).map(comAlcance);
    /** A linha é da tabela deste cabeçalho: filha direta do dono, ou dentro da primeira tabela depois dele. */
    const alcanca = (c, i, noAtributo) => {
        const linha = noAtributo ? i : pai[i]; let b = linha;
        if (linha === c.dono) return true;
        for (let n = 0; b !== undefined && pai[b] !== c.dono; n += 1) b = n < 50 ? pai[b] : undefined; // fundo demais: não libera
        return b !== undefined && (b === linha || b === c.tabela);
    };
    // alguma tabela traz linhas antes do próprio cabeçalho: não dá para saber de quem é cada linha
    const linhasAte = [0]; const comNome = new Set();
    partes.forEach((p, i) => { linhasAte[i + 1] = linhasAte[i] + (p.tag && !p.fecha && (/^f\d+$/i.test(p.tag) || /(?:^|[\s:])f\d+\s*=/i.test(p.attrs)) ? 1 : 0); });
    const depois = cabecalhos.some((c) => {
        if (!c.nomes.some(Boolean) || comNome.has(c.dono)) return false;
        comNome.add(c.dono); return linhasAte[c.i] > linhasAte[c.dono ?? 0];
    });
    return { cabecalhos, alcanca, depois };
}

/**
 * Posições protegidas em qualquer leitura possível do cabeçalho: a tabela vazia não tem linhas que a separem da seguinte
 * (<field/><field/><rows/><field/>), o cabeçalho pode vir depois das linhas (`depois`), e sem cabeçalho algum os nomes podem vir na primeira linha (<f0>COD</f0><f1>SENHA</f1>).
 */
function posicoesNaDuvida(partes, blocos, regra, protegido, depois) {
    const finos = gruposDeColunas(partes, protegido).map((g) => g.nomes);
    const out = new Map(); const por = (n, i) => { if (protegido(n) && !out.has(i)) out.set(i, n); };
    if (depois || finos.filter((l) => l.some(Boolean)).length > blocos.length) for (const l of finos) l.forEach(por);
    if (!blocos.length && !regra.daResposta?.length) partes.forEach((p, i) => {
        if (!p.tag || p.fecha) return;
        const f = /^f(\d{1,6})$/i.exec(p.tag); const v = partes[i + 1]?.valor?.trim();
        if (f && v && v.length <= 128) por(v, Number(f[1]));
        for (const m of p.attrs.matchAll(ATRIBUTO)) { const g = /^f(\d{1,6})$/i.exec(m[2]); if (g && m[3].length <= 130) por(semAspas(m[3]).trim(), Number(g[1])); }
    });
    return out;
}

/**
 * @param partes de separar(s)
 * @param regra {campo, listas, padrao} de core/lgpd-mask.js
 * @param troca (nome, valor) => marca | null
 * @param documento (texto) => o mesmo, sem os valores protegidos
 */
export function mascararXml(s, partes, regra, troca, nomeNaPosicao, documento) {
    if (!partes.length) return s;
    parear(partes);
    const vistos = new Map();
    const protegido = (n) => { if (!n) return false; if (!vistos.has(n)) vistos.set(n, !!regra.campo(n)); return vistos.get(n); };
    irmaos(partes, protegido);
    const blocos = blocosDeNomes(partes, protegido); let bloco = -1;
    const { cabecalhos, alcanca, depois } = /f\d/i.test(s) ? cabecalhosDasTabelas(partes, protegido) : { cabecalhos: [] }; let atual = -1; const emVigor = [];
    const naDuvida = posicoesNaDuvida(partes, blocos, regra, protegido, depois);
    // null: não é posição, ou é de campo comum | {nome} | {tudo: true}: posição desconhecida, nada passa
    const daPosicao = (tag, i, noAtributo = false) => {
        const n = /^f(\d{1,6})$/i.exec(tag); if (!n) return null;
        const nome = (blocos[bloco] ?? blocos[0])?.nomes[Number(n[1])];
        if (protegido(nome)) return { nome };
        // depois de um detalhe, volta a valer o cabeçalho da tabela de fora
        const proprio = emVigor.at(-1)?.nomes[Number(n[1])];
        if (protegido(proprio)) return { nome: proprio };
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
            const marca = (donos.length ? marcaDe(donos.at(-1), p.valor) ?? marcaDe(donos[0], p.valor) : null) ?? (p.nomeFilho ? marcaDe({ nome: p.nomeFilho }, p.valor) : null);
            if (marca) { por(p, marca); return; }
            if (p.valor.length >= p.ate - p.de || !p.valor.includes('<') || !s.slice(p.de, p.ate).includes('<![CDATA[')) return;
            const m = documento(p.valor); // outro documento dentro do CDATA
            if (m !== p.valor) por(p, `<![CDATA[${m.replaceAll(']]>', ']]]]><![CDATA[>')}]]>`);
            return;
        }
        if (p.fecha) return;
        while (blocos[bloco + 1]?.i <= i) bloco += 1;
        while (emVigor.length && emVigor.at(-1).ate <= i) emVigor.pop();
        while (cabecalhos[atual + 1]?.i <= i) { atual += 1; if (cabecalhos[atual].ate > i) emVigor.push(cabecalhos[atual]); }
        const citados = p.attrs ? nomesNosAtributos(p.attrs) : [];
        const nome = [p.tag, ...(p.irmaos ?? []), ...(p.doPai ?? []), ...citados].find(protegido);
        const dono = nome ? { nome } : daPosicao(p.tag, i);
        const ehValor = VALORES.has(p.tag.toLowerCase()); // <value v="..."/>: o valor pode estar em qualquer atributo
        const attrs = p.attrs.replace(ATRIBUTO, (m, antes, attr, valor) => {
            const a = attr.toLowerCase();
            // dentro de um campo protegido, o valor pode estar em qualquer atributo da tag filha
            const quem = (VALORES.has(a) || (ehValor && !NOMES.has(a) && !ESTRUTURA.test(a)) ? dono ?? (p.nomeFilho ? { nome: p.nomeFilho } : null) : daPosicao(attr, i, true)) ?? (NOMES.has(a) || ESTRUTURA.test(a) ? null : donos.at(-1));
            const marca = quem && marcaDe(quem, semAspas(valor));
            return marca ? `${antes}"${marca}"` : m;
        });
        if (attrs !== p.attrs) por(p, s.slice(p.de, p.ate - 1 - p.attrs.length) + attrs + '>');
        if (!dono || p.vazia) return;
        // <column name="TELEFONE"><description>Telefone</description>: rótulo não é valor. Em segredo, nada passa.
        const fim = dono.nome && !protegido(p.tag) && citados.includes(dono.nome) && !regra.segredo?.(dono.nome) ? Math.min(p.fim, p.filha) : p.fim;
        // <field name="TELEFONE"><value><x>v</x></value>: o valor vale inteiro, mesmo com tags dentro
        if (p.doPai?.includes(dono.nome)) for (const d of [donos[0], donos.at(-1)]) if (d) d.fim = Math.max(d.fim, p.fim);
        donos.push({ ...dono, fim: Math.min(fim, donos.at(-1)?.fim ?? Infinity) });
    });
    return ate ? out.join('') + s.slice(ate) : s;
}
