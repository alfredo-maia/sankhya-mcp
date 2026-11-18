import { databaseType } from './database.js';
import { sqlServerModuleEntities } from './dmexe-sqlserver.js';
import { xmlEscape } from './config.js';
import { callJson, callXml, jsonResult, wrapServiceRequest } from './http.js';
import { safeDmexeError } from './dmexe.js';

export const RESTART_SERVICE = 'TelasAdicionais.restartEntity';

function id(value) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error('Código deve ser inteiro positivo.');
    return value;
}

export function moduleEntitiesSql(codModulo, dialect = databaseType()) {
    const code = id(codModulo);
    if (databaseType(dialect) === 'sqlserver') return sqlServerModuleEntities(code);
    // Match do atributo completo: módulo 42 não pode casar com 420. CONFIG é
    // XML cru no banco (encodedTransport só se aplica ao transporte do CRUD).
    const pattern = `<javaCall([[:space:]][^>]*)?[[:space:]]codModulo[[:space:]]*=[[:space:]]*["']0*${code}["']`;
    const literal = `'${pattern.replace(/'/g, "''")}'`;
    return `SELECT DISTINCT NOMEINSTANCIA FROM (
      SELECT B.NOMEINSTANCIA FROM TSIBTA B
      WHERE B.CODMODULO = ${code} OR REGEXP_LIKE(B.CONFIG, ${literal}, 'i')
      UNION ALL
      SELECT E.NOMEINSTANCIA FROM TSIEVP E
      WHERE REGEXP_LIKE(E.CONFIG, ${literal}, 'i')
    ) WHERE NOMEINSTANCIA IS NOT NULL ORDER BY NOMEINSTANCIA`;
}

async function queryEntities(sql) {
    const r = await callJson('DbExplorerSP.executeQuery', { sql }, { retrySession: false });
    const rows = r.data?.responseBody?.rows;
    if (!r.ok || String(r.data?.status) !== '1' || !Array.isArray(rows)) {
        throw new Error(`Não foi possível consultar os vínculos: ${safeDmexeError(r.error)}`);
    }
    return [...new Set(rows.map(row => {
        if (!Array.isArray(row) || !row.length) throw new Error('Formato inesperado na consulta de vínculos.');
        const name = row[0]?.$ ?? row[0];
        if (name == null) return '';
        if (typeof name !== 'string') throw new Error('Nome de entidade inválido na consulta de vínculos.');
        return name.trim();
    }).filter(Boolean))];
}

export function findButtonEntities(idBtnAcao) {
    return queryEntities(`SELECT NOMEINSTANCIA FROM TSIBTA WHERE IDBTNACAO = ${id(idBtnAcao)}`);
}

export async function restartEntities(names) {
    const entidadesEncontradas = [...new Set(names.filter(n => typeof n === 'string' && n.trim()).map(n => n.trim()))];
    const report = { servico: RESTART_SERVICE, entidadesEncontradas, reiniciadas: [], falhas: [], concluido: false };
    for (const name of entidadesEncontradas) {
        try {
            const xml = wrapServiceRequest(RESTART_SERVICE, `<instancia nomeinst="${xmlEscape(name)}"/>`, { withClientEventList: false });
            const r = await callXml(RESTART_SERVICE, xml, { retrySession: false });
            const status = typeof r.data === 'string'
                ? r.data.match(/<serviceResponse\b[^>]*\bstatus\s*=\s*["']([^"']+)["']/i)?.[1]
                : String(r.data?.status);
            if (status !== '1') {
                const msg = typeof r.data === 'string'
                    ? r.data.match(/<statusMessage>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/statusMessage>/i)?.[1]
                    : r.data?.statusMessage;
                throw new Error(safeDmexeError(msg || `Resposta do reinício sem status de sucesso (${status ?? 'ausente'}).`));
            }
            report.reiniciadas.push(name);
        } catch (e) {
            report.falhas.push({ nomeInstancia: name, erro: safeDmexeError(e.message) });
        }
    }
    report.concluido = report.falhas.length === 0;
    return report;
}

export async function restartModuleEntities(codModulo) {
    try { return await restartEntities(await queryEntities(moduleEntitiesSql(codModulo))); }
    catch (e) {
        return { servico: RESTART_SERVICE, entidadesEncontradas: [], reiniciadas: [], falhas: [], concluido: false,
            erroDescoberta: safeDmexeError(e.message) };
    }
}

export function withRestartResult(data, reinicioEntidades) {
    const result = jsonResult({ ...data, reinicioEntidades, sucessoParcial: !reinicioEntidades.concluido,
        ...(reinicioEntidades.concluido ? {} : {
            naoRepetirGravacao: true,
            orientacao: 'A gravação via DMEXE foi confirmada. Não reenvie o JAR nem repita a edição. Corrija a descoberta/reinício e use mge_tela_reiniciar_entidade somente nas entidades pendentes.'
        }) });
    if (!reinicioEntidades.concluido) result.isError = true;
    return result;
}
