// Apoio às ferramentas do Construtor de Telas (TelasAdicionais, recurso
// br.com.sankhya.core.cfg.TelasPersonalizadas).
//
// buildMetadataXml monta o metadata.xml lido por TelasAdicionais.importarEntidade
// (MetadataExporter / CustomInstanceMetadata / CustomFieldMetadata /
// CustomRelationShipMetadata, fonte 4.14). É o único caminho do produto que
// cadastra no dicionário uma tabela AD_ que já existe fisicamente: se a tabela
// existe, o Sankhya só faz ALTER TABLE ADD das colunas que faltam e grava
// TDDTAB/TDDINS/TDDCAM/TDDPCO/TDDOPC/TDDLIG, sem CREATE TABLE.
import zlib from "node:zlib";
import { xmlEscape } from "./config.js";

export const RESOURCE_ID = "br.com.sankhya.core.cfg.TelasPersonalizadas";
export const TIPOS_CAMPO = ["S", "I", "F", "D", "H", "T", "B", "C"];

const sn = (v) => (v ? "S" : "N");
const cdata = (v) => `<![CDATA[${String(v ?? "").replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;

export function validateMetadataSpec(spec) {
    const erros = [];
    const nome = String(spec?.nomeTabela || "");
    if (!/^AD_[A-Z0-9_]+$/.test(nome)) erros.push("nomeTabela deve ser o nome físico completo em maiúsculas, começando por AD_ (ex.: AD_TGSPIX).");
    if (spec?.nomeInstancia && !/^[A-Z][A-Z0-9_]*$/.test(spec.nomeInstancia)) erros.push("nomeInstancia em maiúsculas (letras, números e _).");
    if (!spec?.descricao) erros.push("descricao é obrigatória (vira a descrição da tela e da tabela).");
    const campos = Array.isArray(spec?.campos) ? spec.campos : [];
    if (!campos.length) erros.push("Informe todas as colunas físicas da tabela em campos.");
    const nomes = new Set();
    for (const c of campos) {
        const n = String(c?.nome || "");
        if (!/^[A-Z][A-Z0-9_]*$/.test(n)) erros.push(`Campo "${n}": use o nome da coluna em maiúsculas.`);
        if (nomes.has(n)) erros.push(`Campo "${n}" repetido.`);
        nomes.add(n);
        if (!TIPOS_CAMPO.includes(c?.tipo)) erros.push(`Campo "${n}": tipo deve ser um de ${TIPOS_CAMPO.join(", ")} (C = CLOB, B = BLOB).`);
        if (!c?.descricao) erros.push(`Campo "${n}": descricao é obrigatória.`);
    }
    const pk = Array.isArray(spec?.chavePrimaria) ? spec.chavePrimaria : [];
    if (!pk.length) erros.push("chavePrimaria deve listar todas as colunas da PK física (o Sankhya recusa PK incompatível, CORE_E04099).");
    for (const p of pk) if (!nomes.has(p)) erros.push(`Coluna de PK "${p}" não está em campos.`);
    if (spec?.campoNumeracao && !nomes.has(spec.campoNumeracao)) erros.push(`campoNumeracao "${spec.campoNumeracao}" não está em campos.`);
    if (spec?.campoApresentacao && !nomes.has(spec.campoApresentacao)) erros.push(`campoApresentacao "${spec.campoApresentacao}" não está em campos.`);
    for (const l of spec?.ligacoes || []) {
        if (!l?.entidade || !l?.tabela || !Array.isArray(l?.campos) || !l.campos.length) erros.push("Cada ligação precisa de entidade, tabela e campos [{local, destino}].");
        for (const f of l?.campos || []) if (!nomes.has(f?.local)) erros.push(`Ligação ${l?.entidade}: campo local "${f?.local}" não está em campos.`);
    }
    return erros;
}

export function buildMetadataXml(spec) {
    const erros = validateMetadataSpec(spec);
    if (erros.length) throw new Error(erros.join(" "));
    const t = spec.nomeTabela;
    const seqType = spec.campoNumeracao ? "A" : "M";
    const fields = spec.campos.map((c) => {
        const attrs = [
            `name="${xmlEscape(c.nome)}"`, `systemField="N"`, `dataType="${c.tipo}"`,
            `presentationType="${xmlEscape(c.apresentacao || "P")}"`,
            `allowNull="${sn(c.permiteNulo !== false && !spec.chavePrimaria.includes(c.nome))}"`,
            `allowSearch="${sn(c.pesquisavel !== false)}"`, `visibleOnSearch="${sn(c.visivelNaPesquisa !== false)}"`,
            `calculated="${sn(c.calculado)}"`, `allowDefault="${sn(c.permitePadrao !== false)}"`
        ];
        if (c.tamanho) attrs.push(`size="${Number(c.tamanho)}"`);
        const opcoes = (c.opcoes || []).map(o => `<option value="${xmlEscape(o.valor)}" default="${sn(o.padrao)}">${xmlEscape(o.descricao)}</option>`).join("");
        const props = Object.entries(c.propriedades || {}).map(([k, v]) => `<prop name="${xmlEscape(k)}">${xmlEscape(v)}</prop>`).join("");
        // Igual ao exportarEntidade real: <expression> só quando há expressão.
        return `<field ${attrs.join(" ")}><description>${cdata(c.descricao)}</description>` + (c.expressao ? `<expression>${cdata(c.expressao)}</expression>` : "")
            + (opcoes ? `<options>${opcoes}</options>` : "") + (props ? `<properties>${props}</properties>` : "") + `</field>`;
    }).join("");
    const rels = (spec.ligacoes || []).map((l) =>
        `<relation entityName="${xmlEscape(l.entidade)}" type="${xmlEscape(l.tipo || "")}" insert="N" update="N" remove="N">`
        + `<targetInfo tableName="${xmlEscape(l.tabela)}" systemInstance="${sn(l.sistema !== false)}"/>`
        + `<fields>${l.campos.map(f => `<field localName="${xmlEscape(f.local)}" targetName="${xmlEscape(f.destino)}"/>`).join("")}</fields></relation>`
    ).join("");
    return `<?xml version="1.0" encoding="UTF-8"?>`
        + `<metadata><exportInfo><dbMetadata><urlConnection>${cdata(spec.urlConexao || "jdbc:oracle:thin")}</urlConnection></dbMetadata></exportInfo>`
        + `<instances><instance name="${xmlEscape(spec.nomeInstancia || t)}" isUpdate="false"><instanceDescription>${cdata(spec.descricao)}</instanceDescription>`
        + `<tableInfo name="${xmlEscape(t)}" sequenceType="${seqType}"`
        + (spec.campoNumeracao ? ` sequenceField="${xmlEscape(spec.campoNumeracao)}"` : "")
        + (spec.campoApresentacao ? ` presentationField="${xmlEscape(spec.campoApresentacao)}"` : "") + `>`
        + `<tableDescription>${cdata(spec.descricaoTabela || spec.descricao)}</tableDescription>`
        + `<category>${cdata(spec.categoria || "null")}</category><telaDescription>${cdata(spec.descricaoTela || "null")}</telaDescription>`
        + `<primaryKey>${spec.chavePrimaria.map(p => `<${p}/>`).join("")}</primaryKey></tableInfo>`
        + `<fields>${fields}</fields>` + (rels ? `<relationShip>${rels}</relationShip>` : "")
        + `</instance></instances></metadata>`;
}

// Leitor mínimo de ZIP pelo diretório central (o ZipOutputStream do Java grava
// tamanhos só no descritor de dados, então o cabeçalho local não basta).
export function readZipEntries(buf) {
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("Arquivo não é um ZIP válido.");
    const total = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    const out = new Map();
    for (let n = 0; n < total; n++) {
        if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("Diretório central do ZIP inválido.");
        const method = buf.readUInt16LE(p + 10);
        const csize = buf.readUInt32LE(p + 20);
        const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
        const local = buf.readUInt32LE(p + 42);
        const name = buf.subarray(p + 46, p + 46 + nlen).toString("utf8");
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const data = buf.subarray(start, start + csize);
        out.set(name, method === 0 ? Buffer.from(data) : method === 8 ? zlib.inflateRawSync(data) : null);
        p += 46 + nlen + xlen + clen;
    }
    return out;
}
