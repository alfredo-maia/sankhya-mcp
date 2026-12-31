// Trava de permissões do Sankhya no gateway (WhatsApp e MCP normal).
//
// O Sankhya não aplica o acesso do usuário nas leituras pela API (spike P3.0, 06/12/2026): o
// loadRecords, o crud.find e o DbExplorer da conta de serviço devolvem para qualquer usuário o mesmo
// que para o SUP. Aqui o gateway toma a decisão que o Sankhya tomaria na tela, com o usuário do
// Sankhya que a pessoa provou ser dela (login pelo link com a marca da empresa):
//   - crud (find, loadRecords, resumo): "Consultar" em pelo menos uma tela que mostra a tabela da
//     entidade e de cada ligação citada (this.Parceiro.NOMEPARC);
//     e, para cada tabela de subconsulta no critério (this.CODPARC IN (SELECT ... FROM TGFPAR)),
//     a mesma regra de tabela (a subconsulta não escapa da trava);
//   - SQL livre: a tela DbExplorer e, para cada tabela citada no SQL, a mesma regra do crud;
//   - ferramentas sem tabela (dicionário, telas, log, módulos...): a tela equivalente do Sankhya;
//   - serviço genérico: só o SUP (pode chamar qualquer serviço).
// Ferramenta de leitura que não está mapeada aqui é recusada: nada passa sem checagem. Escritas
// não são checadas aqui (seguem as regras de escrita: concessão, dry-run e confirm).
import { LoginRecusado, textoLoginRecusado } from './login-block.js';
import { decidirLeitura } from './sankhya-perm.js';
import { READ_TOOLS } from './tool-policy.js';
import { tabelasDoSql } from './sql-tables.js';
import { fechaParenteses, fimAspas, predicadosDeLigacao } from './crud-ligacao.js';

const ENTITY_ARG = { mge_crud_find: 'entityName', mge_crud_load_records: 'rootEntity', mge_crud_resumir: 'rootEntity', mge_relatorio_gerar: 'rootEntity' };
/** Ferramentas que não leem dados do ERP (guias, estado da sessão). */
const SEM_DADOS = new Set(['mge_guia', 'mge_session_status', 'mge_mobile_login']);

// Telas do Sankhya (resourceID) conferidas na TDDPER/TRDPCO da Zapi em 08/12/2026.
const T = {
    dbExplorer: 'br.com.sankhya.DbExplorer',
    dicionario: 'br.com.sankhya.core.cfg.DicionarioDados',
    telas: 'br.com.sankhya.core.cfg.TelasPersonalizadas',
    servidor: 'br.com.sankhya.core.cfg.AdministracaoServidor',
    moduloJava: 'br.com.sankhya.core.cfg.modulo.java',
    acoesAgendadas: 'br.com.sankhya.AcoesAgendadas',
    preferencias: 'br.com.sankhya.core.cfg.Preferencias',
    menu: 'br.com.sankhya.core.cfg.MenuSistema',
    dashboard: 'br.com.sankhya.core.cfg.DashboardBuilder',
    gadget: 'br.com.sankhya.core.cfg.GadgetBuilder',
    // conferida no data-domains da 4.36 (tabelas TGFREG e TGFITR)
    certificacoes: 'br.com.sankhya.com.avan.cert.centraldeCertificacoes',
    kardex: 'br.com.sankhya.mgecom.relatorios.kardex',
    consultaProdutos: ['br.com.sankhya.com.cons.consultaProdutos', 'br.com.sankhya.ConsultaProdutosWeb'],
};

/** Ferramenta de leitura sem tabela → telas que dão acesso (basta uma) e o nome para a recusa. */
export const TELAS_DA_FERRAMENTA = Object.freeze({
    mge_dd_listar_tabelas: [[T.dicionario, T.telas], 'Dicionário de Dados'],
    mge_dd_listar_campos: [[T.dicionario, T.telas], 'Dicionário de Dados'],
    mge_dd_listar_eventos: [[T.dicionario, T.telas], 'Dicionário de Dados'],
    mge_dd_listar_botoes: [[T.dicionario, T.telas], 'Dicionário de Dados'],
    mge_tela_verificar_view: [[T.telas, T.dicionario], 'Telas Personalizadas'],
    mge_tela_buscar_atributos_campo: [[T.telas, T.dicionario], 'Telas Personalizadas'],
    mge_tela_buscar_painel_filtros: [[T.telas, T.dicionario], 'Telas Personalizadas'],
    mge_tela_carregar_campos_apresentacao: [[T.telas, T.dicionario], 'Telas Personalizadas'],
    mge_tela_carregar_campos_tabela: [[T.telas, T.dicionario], 'Telas Personalizadas'],
    mge_tela_listar_categorias: [[T.telas, T.dicionario], 'Telas Personalizadas'],
    mge_tela_buscar_filtro_formulario: [[T.telas, T.dicionario], 'Telas Personalizadas'],
    mge_tela_ler_config_pesquisa: [[T.telas, T.dicionario], 'Telas Personalizadas'],
    mge_tela_exportar_entidade: [[T.telas, T.dicionario], 'Telas Personalizadas'],
    mge_tela_ajuda_abrir: [[T.telas, T.dicionario], 'Telas Personalizadas'],
    mge_tela_listar_telas: [[T.telas, T.dicionario], 'Telas Personalizadas'],
    mge_tela_listar_opcoes: [[T.telas, T.dicionario], 'Telas Personalizadas'],
    mge_tela_listar_propriedades_campo: [[T.telas, T.dicionario], 'Telas Personalizadas'],
    mge_tela_listar_ligacoes: [[T.telas, T.dicionario], 'Telas Personalizadas'],
    mge_tela_listar_classes_modulo: [[T.telas, T.dicionario, T.moduloJava], 'Telas Personalizadas'],
    mge_tela_procedure_existe: [[T.telas, T.dicionario], 'Telas Personalizadas'],
    mge_aag_listar: [[T.acoesAgendadas], 'Ações Agendadas'],
    mge_pref_ler: [[T.preferencias], 'Preferências'],
    mge_servidor_log: [[T.servidor], 'Administração do Servidor'],
    mge_modulo_listar: [[T.moduloJava], 'Módulo Java'],
    mge_modulo_baixar_jar: [[T.moduloJava], 'Módulo Java'],
    mge_modulo_descompilar_jar: [[T.moduloJava], 'Módulo Java'],
    mge_modulo_ler_classe: [[T.moduloJava], 'Módulo Java'],
    mge_modulo_buscar_codigo: [[T.moduloJava], 'Módulo Java'],
    mge_modulo_status_deploy: [[T.moduloJava], 'Módulo Java'],
    mge_modulo_status_ativador: [[T.moduloJava], 'Módulo Java'],
    mge_modulo_listar_deploys: [[T.moduloJava], 'Módulo Java'],
    mge_certificacao_regras: [[T.certificacoes], 'Central de Certificações'],
    mge_menu_listar_pastas: [[T.menu], 'Menu do Sistema'],
    mge_menu_localizar_lancador: [[T.menu], 'Menu do Sistema'],
    mge_dashboard_get_layout: [[T.dashboard, T.gadget], 'Construtor de Dashboards'],
    mge_gadget_download_xml: [[T.gadget, T.dashboard], 'Construtor de Componentes'],
    mge_kardex_gerar: [[T.kardex], 'Kardex'],
    mge_consulta_produtos: [T.consultaProdutos, 'Consulta de Produtos'],
});
/** Ferramentas de leitura que equivalem a ler uma tabela. */
const TABELA_DA_FERRAMENTA = Object.freeze({
    mge_simular_valores_nota: 'TGFCAB',
    // segunda via: DANFE/XML exige consultar notas; boleto exige consultar o financeiro
    mge_nota_segunda_via: 'TGFCAB',
    mge_boleto_segunda_via: 'TGFFIN',
});
/** Tabelas do dicionário (sem tela própria): quem tem o Dicionário de Dados pode ler pelo SQL. */
const DICIONARIO = /^(TDD|TRD)/;

/** Argumentos onde aparecem caminhos de ligação (Ligacao.CAMPO). */
const ARGS_CAMPOS = ['fields', 'fieldset', 'criteriaExpression', 'filtroPersonalizado', 'criterioFields', 'orderBy', 'ordenarPor', 'groupBy', 'agruparPor', 'empilharPor', 'somar', 'contar'];
const CAMINHO = /[\p{L}_][\p{L}\p{N}_]*(?:\s*\.\s*(?:[\p{L}_][\p{L}\p{N}_]*|\*))+/gu;

function textos(v, out = []) {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach((x) => textos(x, out));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); textos(x, out); }
    return out;
}

/**
 * Tira do texto as subconsultas (SELECT ...): o que está dentro delas é SQL (apelido P.CODPARC,
 * tabela.COLUNA), não caminho de ligação; as tabelas delas são conferidas à parte (tabelasNoCriterio).
 * Literais viram '' e comentários viram espaço. Parênteses sem fechar: devolve o texto sem cortar
 * (na dúvida, tudo continua sendo lido como ligação e quem não confere, recusa).
 */
function semSubconsultas(t) {
    const s = String(t);
    let out = ''; let i = 0;
    while (i < s.length) {
        const c = s[i];
        if (c === "'") { let j = i + 1; while (j < s.length && !(s[j] === "'" && s[j + 1] !== "'")) j += s[j] === "'" ? 2 : 1; out += "''"; i = j + 1; continue; }
        // identificador entre aspas duplas ("--", "/*", "'"): é nome, não comentário nem literal
        // (o mesmo que fimAspas/fechaParenteses fazem na tradução); sem fechar, devolve o texto sem cortar
        if (c === '"') { const j = fimAspas(s, i); if (s[j] !== '"' || j === i) return s; out += '""'; i = j + 1; continue; }
        if (c === '-' && s[i + 1] === '-') { const k = s.indexOf('\n', i); out += ' '; i = k < 0 ? s.length : k + 1; continue; }
        if (c === '/' && s[i + 1] === '*') { const k = s.indexOf('*/', i + 2); if (k < 0) return s; out += ' '; i = k + 2; continue; }
        if (c === '(' && /^\(\s*select\b/i.test(s.slice(i, i + 30))) {
            const j = fechaParenteses(s, i);
            if (j < 0) return s;
            out += '(1)'; i = j + 1; continue;
        }
        out += c; i++;
    }
    return out;
}

/** Nomes de ligação citados (sem "this" e sem o campo final), na ordem em que aparecem. */
export function ligacoesCitadas(args) {
    const out = new Set();
    for (const k of ARGS_CAMPOS) {
        for (const t of textos(args?.[k])) {
            const semLiterais = semSubconsultas(t).replace(/'(?:[^']|'')*'/g, "''");
            for (const m of semLiterais.match(CAMINHO) ?? []) {
                const partes = m.split('.').map((p) => p.trim());
                if (partes[0].toLowerCase() === 'this') partes.shift();
                partes.pop();
                for (const p of partes) out.add(p);
            }
            // e as ligações que a tradução do critério (core/crud-ligacao.js) vai transformar em
            // subconsulta: a trava confere exatamente o que vai ser traduzido, com o mesmo leitor
            for (const p of predicadosDeLigacao(t)) for (const l of p.ligacoes) out.add(l);
        }
    }
    return [...out];
}

/**
 * Tabelas lidas por subconsultas nos argumentos do crud (critério, filtro, campos).
 * @returns {{tabelas:string[], duvida:string|null}}
 */
export function tabelasNoCriterio(args) {
    const tabelas = new Set(); let duvida = null;
    for (const k of ARGS_CAMPOS) {
        // criterioFields é {CAMPO: valor} do crud.find: os valores são dado puro (vão como atributo,
        // nunca como SQL), então só os nomes dos campos entram. Sem isso, um nome com apóstrofo
        // (SANT'ANA) ou com "from" no texto era recusado como SQL suspeito.
        const v = args?.[k];
        const fonte = k === 'criterioFields' && v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v) : v;
        for (const t of textos(fonte)) {
            const r = tabelasDoSql(t);
            r.tabelas.forEach((x) => tabelas.add(x));
            duvida ??= r.duvida;
        }
    }
    return { tabelas: [...tabelas].sort(), duvida };
}

const TEXTO = {
    'sem-vinculo': (_, canal) => (canal === 'whatsapp'
        ? 'RECUSADO: o seu usuário do Sankhya não está confirmado neste acesso. Diga à pessoa para entrar de novo pelo link de login do WhatsApp.'
        : 'RECUSADO: o usuário do Sankhya desta pessoa ainda não foi confirmado para esta empresa. Peça que entre no portal snkia e confirme o usuário do Sankhya (a tela aparece logo depois do login); as consultas seguem as permissões desse usuário.'),
    'usuario-inativo': () => 'RECUSADO: o usuário do Sankhya desta pessoa está inativo ou com o acesso vencido. Diga que fale com o administrador do Sankhya.',
    'sem-tela': (o) => `RECUSADO: ${o} não aparece em nenhuma tela do Sankhya; só o SUP pode consultar.`,
    'sem-acesso': (o) => `RECUSADO: o usuário do Sankhya desta pessoa não tem acesso de consulta à tela que mostra ${o}. Diga que, se precisar, peça a liberação ao administrador do Sankhya.`,
    'sem-tela-ferramenta': (o) => `RECUSADO: o usuário do Sankhya desta pessoa não tem acesso à tela ${o} no Sankhya. Diga que, se precisar, peça a liberação ao administrador do Sankhya.`,
};

/** Decide uma tabela (com as telas dela). */
async function podeTabela(fonte, u, tab, rotulo, heranca = null, visitadas = []) {
    if (u.codUsu === 0) return null; // SUP vê tudo (decisão do dono, 08/12/2026), inclusive tabela sem tela
    let { telas, legado } = await fonte.telasDaTabela(tab);
    if (!telas.length && DICIONARIO.test(tab)) ({ telas, legado } = await fonte.telasFixas([T.dicionario]));
    if (!telas.length && heranca && !visitadas.includes(tab)) {
        // filha, neta ou cruzamento sem tela própria: exige o acesso a TODAS as donas
        const donas = (await heranca(tab)).filter((d) => d !== tab);
        for (const d of donas) {
            const r = await podeTabela(fonte, u, d, `${rotulo} (parte de ${d})`, heranca, [...visitadas, tab]);
            if (r) return r;
        }
        if (donas.length) return null;
    }
    const linhas = await fonte.linhas(u, [...telas, ...Object.values(legado)]);
    const d = decidirLeitura({ tabela: tab, mapa: new Map([[tab, new Set(telas)]]), usuario: u, linhas, legado });
    return d.ok ? null : (TEXTO[d.motivo] ?? TEXTO['sem-acesso'])(rotulo);
}

/** Decide uma ferramenta pelas telas fixas dela. */
async function podeTelas(fonte, u, rids, nome) {
    const { telas, legado } = await fonte.telasFixas(rids);
    const linhas = await fonte.linhas(u, [...telas, ...Object.values(legado)]);
    const chave = '__FERRAMENTA__';
    const d = decidirLeitura({ tabela: chave, mapa: new Map([[chave, new Set(telas)]]), usuario: u, linhas, legado });
    return d.ok ? null : TEXTO['sem-tela-ferramenta'](nome);
}

/**
 * @param {string} name ferramenta
 * @param {object} args argumentos
 * @param {{codUsu:number|null, fonte:ReturnType<import('./sankhya-perm-source.js').criarFontePermissoes>,
 *          canal?:'whatsapp'|'mcp', heranca?:null|((tabela:string)=>Promise<string[]>)}} o
 *   heranca: donas de uma tabela sem tela própria (core/central-cadeia-source.js); null = não herda
 * @returns {Promise<null|string>} null = pode; texto = recusa
 */
export async function checkPerm(name, args, { codUsu, fonte, canal = 'whatsapp', heranca = null }) {
    if (SEM_DADOS.has(name)) return null;
    const arg = ENTITY_ARG[name];
    const telasFerramenta = TELAS_DA_FERRAMENTA[name];
    const tabelaFerramenta = TABELA_DA_FERRAMENTA[name];
    const ehSql = name === 'mge_dbexplorer_query';
    const ehGenerico = name === 'mge_generic_raw_service';
    if (!arg && !telasFerramenta && !tabelaFerramenta && !ehSql && !ehGenerico) {
        // escrita/execução: fora desta trava (segue concessão, dry-run e confirm). Leitura sem mapa: recusa.
        if (canal !== 'whatsapp' && !READ_TOOLS.has(name)) return null;
        return `RECUSADO: a ferramenta ${name} não tem checagem de permissão do Sankhya e não está disponível${canal === 'whatsapp' ? ' por este canal' : ''}.`;
    }
    if (!Number.isInteger(codUsu)) return TEXTO['sem-vinculo'](null, canal);
    try {
        const u = await fonte.usuario(codUsu);
        if (!u || !u.ativo) return TEXTO['usuario-inativo']();
        if (ehGenerico) {
            return u.codUsu === 0 ? null : 'RECUSADO: o serviço genérico chama qualquer serviço do Sankhya e só pode ser usado por quem confirmou o usuário SUP. Use as ferramentas específicas de consulta.';
        }
        if (telasFerramenta) return await podeTelas(fonte, u, telasFerramenta[0], telasFerramenta[1]);
        if (tabelaFerramenta) return await podeTabela(fonte, u, tabelaFerramenta, tabelaFerramenta, heranca);
        if (ehSql) {
            const semTela = await podeTelas(fonte, u, [T.dbExplorer], 'DbExplorer');
            if (semTela) return semTela;
            const { tabelas, duvida } = tabelasDoSql(args?.sql);
            if (duvida && u.codUsu !== 0) return `RECUSADO: ${duvida}; não é possível conferir as permissões deste SQL. Reescreva com as tabelas direto no FROM/JOIN.`;
            for (const tab of tabelas) {
                const r = await podeTabela(fonte, u, tab, tab, heranca);
                if (r) return r;
            }
            return null;
        }
        const raiz = String(args?.[arg] ?? '');
        const entidades = [raiz, ...ligacoesCitadas(args).filter((l) => l !== raiz)];
        for (const ent of entidades) {
            const tab = await fonte.tabelaDaEntidade(ent);
            if (!tab) {
                return ent === raiz
                    ? `RECUSADO: a entidade ${ent || '(vazia)'} não existe no dicionário do Sankhya deste cliente.`
                    : `RECUSADO: não foi possível confirmar o acesso à ligação ${ent}. Consulte a entidade ${ent} diretamente, se for o caso.`;
            }
            const r = await podeTabela(fonte, u, tab, `${ent} (${tab})`, heranca);
            if (r) return r;
        }
        // subconsultas no critério (this.CODPARC IN (SELECT CODPARC FROM TGFPAR ...)): cada tabela
        // segue a mesma regra; o que não dá para conferir é recusado, como no SQL livre
        const sub = tabelasNoCriterio(args);
        if (sub.duvida && u.codUsu !== 0) return `RECUSADO: ${sub.duvida}; não é possível conferir as permissões da subconsulta do filtro. Reescreva com as tabelas direto no FROM da subconsulta.`;
        for (const tab of sub.tabelas) {
            const r = await podeTabela(fonte, u, tab, tab, heranca);
            if (r) return r;
        }
    } catch (e) {
        if (e instanceof LoginRecusado) return textoLoginRecusado(e);
        return 'RECUSADO: não foi possível confirmar agora o acesso desta pessoa no Sankhya. Diga para tentar de novo em instantes.';
    }
    return null;
}
