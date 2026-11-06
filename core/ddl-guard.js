// Trava de DDL de tabela/coluna fora do Construtor de Telas.
// No Sankhya, "criar tabela" e "criar coluna" se fazem pelo dicionário: o
// próprio Sankhya executa CREATE/ALTER TABLE e cadastra TDDTAB/TDDINS/TDDCAM.
// DDL solto (mge_dmexe, DbExplorer, serviço genérico) deixa a tabela fora do
// dicionário. Procedures, triggers, views, índices, sequences e constraints
// continuam liberados.

const DICA = {
    create: "Para criar tabela use mge_tela_criar_tabela (tabela + todos os campos, opções e ligações numa chamada) ou mge_dd_criar_tabela_personalizada seguido de mge_dd_criar_campo.",
    addColumn: "Para criar coluna use mge_dd_criar_campo (o Sankhya faz o ALTER TABLE ADD e cadastra o campo).",
    modifyColumn: "Para mudar coluna: propriedades (NOT NULL etc.) em mge_tela_salvar_atributos_campo; tipo/tamanho não mudam pelo dicionário: remova e recrie o campo (mge_guia tema=\"campos\").",
    dropColumn: "Para remover coluna use mge_dd_remover_campo (faz o DROP COLUMN e tira do dicionário).",
    dropTable: "Para remover tabela de tela use mge_dd_remover_tabela_personalizada (faz o DROP TABLE e limpa o dicionário).",
    rename: "Renomear tabela/coluna quebra o dicionário: crie a nova pelo Construtor e migre os dados."
};

function semComentarios(sql) {
    return String(sql || "").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
}

// Devolve a lista de DDLs de tabela/coluna encontrados (inclusive dentro de
// EXECUTE IMMEDIATE '...'), ou [] quando o SQL não mexe em estrutura de tabela.
export function ddlDeTabela(sql) {
    const s = semComentarios(sql).toUpperCase().replace(/''/g, "'").replace(/\s+/g, " ");
    const achados = [];
    const nome = String.raw`"?([A-Z0-9_$#]+(?:\.[A-Z0-9_$#]+)?)"?`;
    for (const m of s.matchAll(new RegExp(String.raw`\bCREATE\s+(?:GLOBAL\s+TEMPORARY\s+)?TABLE\s+${nome}`, "g"))) achados.push({ tipo: "create", tabela: m[1] });
    for (const m of s.matchAll(new RegExp(String.raw`\bDROP\s+TABLE\s+${nome}`, "g"))) achados.push({ tipo: "dropTable", tabela: m[1] });
    for (const m of s.matchAll(new RegExp(String.raw`\bRENAME\s+${nome}\s+TO\b`, "g"))) achados.push({ tipo: "rename", tabela: m[1] });
    for (const m of s.matchAll(new RegExp(String.raw`\bALTER\s+TABLE\s+${nome}\s+(.{0,80})`, "g"))) {
        const resto = m[2];
        if (/^ADD\s+(CONSTRAINT|PRIMARY|FOREIGN|UNIQUE|CHECK|SUPPLEMENTAL)\b/.test(resto)) continue;
        if (/^(DROP|ENABLE|DISABLE|MODIFY)\s+(CONSTRAINT|PRIMARY|UNIQUE|FOREIGN)\b/.test(resto)) continue;
        if (/^(MOVE|SHRINK|PARALLEL|NOPARALLEL|LOGGING|NOLOGGING|CACHE|NOCACHE|ENABLE\s+ROW|DISABLE\s+ROW|COMPRESS|NOCOMPRESS|ALLOCATE|DEALLOCATE)\b/.test(resto)) continue;
        if (/^ADD\b/.test(resto)) achados.push({ tipo: "addColumn", tabela: m[1] });
        else if (/^MODIFY\b/.test(resto)) achados.push({ tipo: "modifyColumn", tabela: m[1] });
        else if (/^(DROP|SET\s+UNUSED)\b/.test(resto)) achados.push({ tipo: "dropColumn", tabela: m[1] });
        else if (/^RENAME\b/.test(resto)) achados.push({ tipo: "rename", tabela: m[1] });
    }
    return achados;
}

export const OVERRIDE = "ddlForaDoDicionario";

// null = pode seguir; senão, o texto da recusa.
export function recusaDdl(sql, args = {}) {
    const achados = ddlDeTabela(sql);
    if (!achados.length) return null;
    const just = String(args?.[OVERRIDE] || "").trim();
    if (just.length >= 30) return null;
    const lista = achados.map(a => `${a.tipo === "create" ? "CREATE TABLE" : a.tipo === "dropTable" ? "DROP TABLE" : a.tipo === "rename" ? "RENAME" : "ALTER TABLE"} ${a.tabela}`).join(", ");
    const dicas = [...new Set(achados.map(a => DICA[a.tipo]))].join(" ");
    return `RECUSADO: o SQL mexe na estrutura de tabela (${lista}) fora do Construtor de Telas. No Sankhya, "criar tabela/coluna" significa cadastrar no Dicionário de Dados: o próprio Sankhya executa o DDL. DDL solto deixa a tabela fora do dicionário (JapeFactory, telas, eventos e botões não a enxergam). ${dicas} Guia: mge_guia tema="telas". Exceção rara (tabela técnica que nunca será entidade, ex.: staging de carga): repita com ${OVERRIDE} explicando o motivo (mín. 30 caracteres) e registre a decisão. Nenhuma chamada enviada ao ERP.`;
}
