/**
 * Cadeia de tabelas do Sankhya (#161): de qual tabela "dona" cada tabela sem tela depende.
 * Cálculo puro, sem ERP. Só classifica: nada aqui libera acesso; a herança depende da lista aprovada.
 *
 * Fontes: TDDLIG/TDDLGC (com cascata, o destino é filho da origem; sem cascata, a origem só cita o
 * destino) e chaves estrangeiras do banco (a tabela aponta para a referenciada). A chave estrangeira
 * não diz se é filha ou citação: conta como filha quando os campos dela fazem parte da chave primária.
 */

/** Cadastros que quase toda tabela cita: apontar para eles não torna ninguém dono. */
export const CADASTROS_COMUNS = Object.freeze(new Set(['TSIUSU', 'TSIEMP', 'TGFPAR', 'TGFPRO']));

/** Folha, usuários, grupos, permissões e parâmetros: nunca herdam acesso por vínculo. */
const SENSIVEL = /^(TFP|TSIUSU|TSIGRU|TSIGPU|TSIPAR$|TDDPER|TSILOG|TSITOK|TSICRE)/;

const N = (v) => String(v ?? '').trim().toUpperCase();
const sim = (v) => N(v) === 'S';
const parDeCampos = (campos) => campos.map(([a, b]) => [N(a), N(b)]).sort((x, y) => (x.join() < y.join() ? -1 : 1));

/**
 * @param {{tabelas:{tabela:string, telas?:string[]}[],
 *   ligacoes?:{origem:string, destino:string, campos:[string,string][], inserir?:string, alterar?:string, excluir?:string}[],
 *   fks?:{tabela:string, referencia:string, campos:[string,string][]}[],
 *   pks?:Record<string,string[]>}} dados  campos sempre [campo da origem/tabela, campo do destino/referência]
 * @returns {Map<string,{grupo:string, donos:{tabela:string, campos:[string,string][], fontes:string[], forte:boolean}[], telas:string[]}>}
 *   grupo: com-tela | filha | cruzamento | apoio | so-cadastro-comum | sem-dono | sensivel
 *   donos.campos: [campo desta tabela, campo da dona]
 */
export function classificar({ tabelas, ligacoes = [], fks = [], pks = {} }) {
    const telas = new Map(tabelas.map((t) => [N(t.tabela), t.telas ?? []]));
    const pk = new Map(Object.entries(pks).map(([t, cs]) => [N(t), new Set(cs.map(N))]));
    const vinculos = new Map([...telas.keys()].map((t) => [t, new Map()]));
    const citadas = new Set();

    const vincular = (filha, dona, campos, fonte, cascata) => {
        const f = N(filha), d = N(dona);
        if (f === d || !campos.length || !vinculos.has(f)) return;
        const cs = parDeCampos(campos);
        const chave = `${d}|${cs.map((c) => c.join('=')).join(',')}`;
        const v = vinculos.get(f).get(chave) ?? { tabela: d, campos: cs, fontes: [], forte: false };
        if (!v.fontes.includes(fonte)) v.fontes.push(fonte);
        const naChave = cs.every(([c]) => pk.get(f)?.has(c));
        v.forte ||= cascata || naChave;
        vinculos.get(f).set(chave, v);
    };
    for (const l of ligacoes) {
        if (sim(l.inserir) || sim(l.alterar) || sim(l.excluir)) vincular(l.destino, l.origem, l.campos.map(([o, d]) => [d, o]), 'cascata', true);
        else { vincular(l.origem, l.destino, l.campos, 'dicionario', false); if (N(l.origem) !== N(l.destino)) citadas.add(N(l.destino)); }
    }
    for (const k of fks) { vincular(k.tabela, k.referencia, k.campos, 'banco', false); if (N(k.tabela) !== N(k.referencia)) citadas.add(N(k.referencia)); }

    const saida = new Map();
    for (const [t, ts] of telas) {
        const todos = [...vinculos.get(t).values()];
        const donos = todos.filter((v) => !CADASTROS_COMUNS.has(v.tabela) || v.fontes.includes('cascata'));
        const fortes = donos.filter((v) => v.forte);
        const grupo = SENSIVEL.test(t) ? 'sensivel'
            : ts.length ? 'com-tela'
                : donos.length > 1 ? 'cruzamento'
                    : fortes.length === 1 ? 'filha'
                        : donos.length === 1 ? 'cruzamento'
                            : citadas.has(t) ? 'apoio'
                                : todos.length ? 'so-cadastro-comum' : 'sem-dono';
        saida.set(t, { grupo, donos: grupo === 'filha' || grupo === 'cruzamento' ? donos : [], telas: ts });
    }
    return saida;
}

/**
 * A tabela abriria pela herança? Sobe a cadeia: tabela com tela exige a tela dela; filha e cruzamento
 * exigem TODOS os donos. Ciclo, dono desconhecido, apoio e os demais grupos não abrem.
 * @param {(telas:string[])=>boolean} podeTela
 * @returns {{abre:boolean, caminho:string[]}}
 */
export function herdaAcesso(mapa, tabela, podeTela, visitadas = []) {
    const t = N(tabela);
    const caminho = [...visitadas, t];
    const c = mapa.get(t);
    if (!c || visitadas.includes(t) || c.grupo === 'sensivel') return { abre: false, caminho };
    if (c.grupo === 'com-tela') return { abre: podeTela(c.telas), caminho };
    if (!c.donos.length) return { abre: false, caminho };
    let ultimo = caminho;
    for (const d of c.donos) {
        const r = herdaAcesso(mapa, d.tabela, podeTela, caminho);
        if (!r.abre) return r;
        ultimo = r.caminho;
    }
    return { abre: true, caminho: ultimo };
}
