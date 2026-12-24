/**
 * Cadeia de tabelas do Sankhya (#161): de qual tabela "dona" cada tabela sem tela depende.
 * Cálculo puro, sem ERP. Só classifica: nada aqui libera acesso; a herança depende da lista aprovada.
 *
 * Fontes: TDDLIG/TDDLGC (dicionário) e chaves estrangeiras do banco. Quem aponta para quem sai da
 * CHAVE PRIMÁRIA, não da cascata: na NOVA (4.35), 1.119 ligações apontadas pela chave não tinham
 * cascata, e o produto tinha cascata até para o plano de contas (24/12/2026).
 * - os campos do outro lado são a chave primária inteira dele → esta tabela aponta para ele;
 * - e os campos deste lado fazem parte da chave primária daqui → é filha dele (vínculo forte).
 */

/** Cadastros que quase toda tabela cita: apontar para eles não torna ninguém dono. */
export const CADASTROS_COMUNS = Object.freeze(new Set(['TSIUSU', 'TSIEMP', 'TGFEMP', 'TGFPAR', 'TGFPRO']));

/** Folha, usuários, grupos, permissões e parâmetros: nunca herdam acesso por vínculo. */
const SENSIVEL = /^(TFP|TSIUSU|TSIGRU|TSIGPU|TSIPAR$|TDDPER|TSILOG|TSITOK|TSICRE)/;

/** Dicionário, fluxo e configuração do sistema: sem tela própria, só por aprovação manual. */
const TECNICA = /^(TDD|TRD|TWF|TSI)/;

const N = (v) => String(v ?? '').trim().toUpperCase();
const sim = (v) => N(v) === 'S';
const parDeCampos = (campos) => campos.map(([a, b]) => [N(a), N(b)]).sort((x, y) => (x.join() < y.join() ? -1 : 1));

/**
 * Campo genérico (TSILIB.NUCHAVE, TGFIMA.CODIGO): aponta para tabelas diferentes conforme o registro.
 * Sinal: só o dicionário liga, e o nome do campo não lembra o da chave (NUNOTAORIG lembra NUNOTA).
 */
const generico = (v) => !v.fontes.includes('banco') && v.campos.some(([a, b]) => !a.includes(b) && !b.includes(a));

/**
 * @param {{tabelas:{tabela:string, telas?:string[], view?:boolean}[],
 *   ligacoes?:{origem:string, destino:string, campos:[string,string][], inserir?:string, alterar?:string, excluir?:string}[],
 *   fks?:{tabela:string, referencia:string, campos:[string,string][]}[],
 *   pks?:Record<string,string[]>}} dados  campos sempre [campo da origem/tabela, campo do destino/referência]
 * @returns {Map<string,{grupo:string, donos:{tabela:string, campos:[string,string][], fontes:string[], forte:boolean}[], telas:string[]}>}
 *   grupo: com-tela | filha | cruzamento | apoio | so-cadastro-comum | sem-dono | sensivel | tecnica | view |
 *   revisar (só citações fora da chave: não abre sem aprovação)
 *   com-tela também traz os donos da chave: não abrem a tabela, mas a regra de linha sobe por eles
 *   donos.campos: [campo desta tabela, campo da dona]
 */
export function classificar({ tabelas, ligacoes = [], fks = [], pks = {} }) {
    const telas = new Map(tabelas.map((t) => [N(t.tabela), t.telas ?? []]));
    const pk = new Map(Object.entries(pks).map(([t, cs]) => [N(t), new Set(cs.map(N))]));
    const vinculos = new Map([...telas.keys()].map((t) => [t, new Map()]));
    const views = new Set(tabelas.filter((t) => t.view).map((t) => N(t.tabela)));
    const citadas = new Set();
    const ehChave = (t, cs) => { const p = pk.get(t); return !!p && p.size === cs.length && cs.every((c) => p.has(c)); };
    const naChave = (t, cs) => cs.every((c) => pk.get(t)?.has(c));

    const vincular = (filha, dona, campos, fonte, cascata) => {
        const f = N(filha), d = N(dona);
        if (f === d || !campos.length || !vinculos.has(f)) return;
        citadas.add(d);
        const cs = parDeCampos(campos);
        const chave = `${d}|${cs.map((c) => c.join('=')).join(',')}`;
        const v = vinculos.get(f).get(chave) ?? { tabela: d, campos: cs, fontes: [], forte: false };
        if (!v.fontes.includes(fonte)) v.fontes.push(fonte);
        if (cascata && !v.fontes.includes('cascata')) v.fontes.push('cascata');
        v.forte ||= naChave(f, cs.map(([c]) => c));
        vinculos.get(f).set(chave, v);
    };
    for (const l of ligacoes) {
        const o = N(l.origem), d = N(l.destino);
        const co = l.campos.map(([c]) => N(c)), cd = l.campos.map(([, c]) => N(c));
        const cascata = sim(l.inserir) || sim(l.alterar) || sim(l.excluir);
        const origemEhDona = ehChave(o, co), destinoEhDono = ehChave(d, cd);
        // chave com chave (1 para 1): a direção vem da cascata ou da chave estrangeira (laço abaixo); só o
        // dicionário não diz quem é o complemento de quem (TGFCAB liga em TGFNFE, mas a dona é a nota)
        if (origemEhDona && destinoEhDono && !cascata) continue;
        if (origemEhDona) vincular(d, o, l.campos.map(([a, b]) => [b, a]), 'dicionario', cascata);
        else if (destinoEhDono) vincular(o, d, l.campos, 'dicionario', false);
        // nenhum lado é chave: não dá para saber a direção; fica sem dono
    }
    for (const k of fks) vincular(k.tabela, k.referencia, k.campos, 'banco', false);

    const saida = new Map();
    for (const [t, ts] of telas) {
        const todos = [...vinculos.get(t).values()];
        // cadastro comum só é dono quando a tabela é parte dele (chave + cascata), como TGFCPL do parceiro
        // view pode ler qualquer tabela por dentro: não herda pelo dicionário
        const donos = todos.filter((v) => !generico(v)).filter((v) => !CADASTROS_COMUNS.has(v.tabela) || (v.forte && v.fontes.includes('cascata')));
        // Vínculo pela chave: todos os donos da chave são exigidos, inclusive os cadastros comuns.
        // Só citação fora da chave (TGFFRE) não prova dono: vai para aprovação manual.
        const fortes = donos.some((v) => v.forte) ? todos.filter((v) => v.forte && !generico(v)) : [];
        const usados = fortes.length ? fortes : donos;
        const grupo = SENSIVEL.test(t) ? 'sensivel'
            : ts.length ? 'com-tela'
                : views.has(t) ? 'view'
                    : TECNICA.test(t) ? 'tecnica'
                        : fortes.length === 1 ? 'filha'
                            : fortes.length ? 'cruzamento'
                                : donos.length ? 'revisar'
                                    : citadas.has(t) ? 'apoio'
                                        : todos.some((v) => CADASTROS_COMUNS.has(v.tabela)) ? 'so-cadastro-comum' : 'sem-dono';
        saida.set(t, { grupo, donos: ['filha', 'cruzamento', 'revisar'].includes(grupo) ? usados : grupo === 'com-tela' ? fortes : [], telas: ts });
    }
    return saida;
}

/**
 * A tabela abriria pela herança? Sobe a cadeia: tabela com tela exige a tela dela; filha e cruzamento
 * exigem TODOS os donos. Ciclo, dono desconhecido, apoio e os demais grupos não abrem.
 * @param {(telas:string[])=>boolean} podeTela
 * @param {Set<string>} aprovadas tabelas do grupo revisar aprovadas pelo dono
 * @returns {{abre:boolean, caminho:string[]}}
 */
export function herdaAcesso(mapa, tabela, podeTela, aprovadas = new Set(), visitadas = []) {
    const t = N(tabela);
    const caminho = [...visitadas, t];
    const c = mapa.get(t);
    if (!c || visitadas.includes(t) || c.grupo === 'sensivel' || (c.grupo === 'revisar' && !aprovadas.has(t))) return { abre: false, caminho };
    if (c.grupo === 'com-tela') return { abre: podeTela(c.telas), caminho };
    if (!c.donos.length) return { abre: false, caminho };
    let ultimo = caminho;
    for (const d of c.donos) {
        const r = herdaAcesso(mapa, d.tabela, podeTela, aprovadas, caminho);
        if (!r.abre) return r;
        ultimo = r.caminho;
    }
    return { abre: true, caminho: ultimo };
}
