// Atributos de entidade que o ERP exige no CONFIG do botão de ação. Sem eles o botão GRAVA, mas toda
// execução volta "Erro interno." (IIllegalStateException, sem detalhe no server.log):
// - Script (SC, JavaScript/Rhino): <runScript entityName="..."> (ActionButtonsSPBean.executeScript
//   lê com getRequiredAttributeAsString).
// - Procedure (SP): <dbCall rootEntity="...">. Provado na Social homologação em 2026-11-30: a mesma
//   procedure falhou sem o atributo e rodou com ele.
const RULES = {
    SC: { el: 'runScript', attr: 'entityName', rest: 'refreshType="SEL" txManual="false"' },
    SP: { el: 'dbCall', attr: 'rootEntity', rest: 'name="PROCEDURE" refreshType="SEL" txManual="false"' },
};

/**
 * Confere o atributo de entidade do CONFIG. tipo: SC/SP (ou omitido: deduz pelo elemento presente).
 * nomeInstancia: quando informado, o atributo precisa ser igual a ele. Lança Error com o formato certo.
 */
export function assertButtonConfigEntity(xml, tipo, nomeInstancia) {
    const types = tipo ? [tipo] : Object.keys(RULES).filter((t) => new RegExp(`<${RULES[t].el}\\b`).test(xml));
    for (const type of types) {
        const rule = RULES[type];
        if (!rule) continue;
        const tag = xml.match(new RegExp(`<${rule.el}\\b([^>]*)>`));
        if (!tag) throw new Error(`Botão ${type} exige <${rule.el}> no actionConfigXml.`);
        const value = tag[1].match(new RegExp(`\\b${rule.attr}\\s*=\\s*"([^"]*)"`))?.[1];
        const example = nomeInstancia || 'NOMEINSTANCIA';
        if (!value || !value.trim()) throw new Error(`Botão ${type} exige o atributo ${rule.attr} no <${rule.el}> (sem ele o ERP responde "Erro interno." em toda execução). Use <${rule.el} ${rule.attr}="${example}" ${rule.rest}>.`);
        if (nomeInstancia && value !== nomeInstancia) throw new Error(`${rule.attr} do ${rule.el} (${value}) difere da instância do botão (${nomeInstancia}).`);
    }
}
