// Oráculo "sem login" do motor de permissões: pergunta ao próprio Sankhya, com a conta de serviço,
// o que ele calcula para QUALQUER usuário ou grupo, sem senha e sem criar usuário.
//
// Serviço: PermissaoAcessoSP.getXMLPermissaoAcessoFolha (somente leitura; é o que a tela
// "Controle de acesso" usa). Pelo código 4.36b145:
//   - params codUsu=U → MGEAuthorizationManager.getMGEResourceAuthorization(rid, U), o mesmo cálculo
//     do login (grupos do usuário, TSIGPU vigente e tela legada incluídos), e devolve, por ação,
//     allow = permissão da linha do usuário e group = "usar o grupo". O resultado dos grupos
//     (dominioGrupo) não é exposto.
//     Tela sem nenhuma linha (usuário e grupos dele) → a ação não existe → allow=N group=N.
//     Sem linha do usuário, mas com linha de grupo → allow=N group=S.
//   - params codGrupo=G → getMGEResourceGroupAuthorization(rid, G): allow = permissão do grupo.
// Decisão do Sankhya = allow(U) || (group(U) && algum grupo G do usuário com allow(G)).
//
// Limite: o conjunto de grupos do usuário não é devolvido. Ele é conferido indiretamente: numa tela
// em que só um grupo tem linha, o Sankhya responde group=S se o considera do usuário e N (tela vazia)
// se não — a comparação "usuario" pega essa diferença.
import { dominioNaTela, bitsDaAcao, podeNaTelaDireto } from './sankhya-perm.js';

const atributos = (tag) => {
    const out = {};
    for (const m of tag.matchAll(/([\w:-]+)="([^"]*)"/g)) out[m[1]] = m[2];
    return out;
};

/**
 * Lê a resposta XML do serviço para uma ação.
 * @returns {{allow:boolean, group:boolean}|{erro:string}}
 */
export function lerFolha(xml, sigla = 'C') {
    const t = String(xml ?? '');
    const resp = /<serviceResponse\b[^>]*>/.exec(t);
    if (!resp) return { erro: 'resposta sem serviceResponse' };
    if (atributos(resp[0]).status !== '1') return { erro: `status ${atributos(resp[0]).status ?? '?'}` };
    for (const m of t.matchAll(/<access\b[^>]*>/g)) {
        const a = atributos(m[0]);
        if (a.sigla !== sigla) continue;
        if (!['S', 'N'].includes(a.allow) || !['S', 'N'].includes(a.group)) return { erro: `ação ${sigla} sem allow/group` };
        return { allow: a.allow === 'S', group: a.group === 'S' };
    }
    return { erro: `ação ${sigla} ausente` };
}

/** O que o serviço deve devolver para o usuário, segundo o motor. */
export function esperadoFolhaUsuario(rid, u, sigla = 'C') {
    const d = dominioNaTela(rid, u);
    if (d.sup) return { allow: true, group: true, tela: d.tela };
    if (d.vazio) return { allow: false, group: false, tela: d.tela };
    const b = bitsDaAcao(d.usuario, sigla);
    if (!b) return { allow: false, group: true, tela: d.tela }; // sem linha do usuário: usa os grupos
    return { allow: b.permissao, group: b.usaGrupo, tela: d.tela };
}

/** O que o serviço deve devolver para um grupo, segundo o motor (sem tela legada, como no Sankhya). */
export function esperadoFolhaGrupo(rid, codGrupo, linhas, sigla = 'C') {
    const l = linhas.find((x) => x.IDACESSO === rid && Number(x.CODUSU) === 0 && Number(x.CODGRUPO) === Number(codGrupo));
    const b = l ? bitsDaAcao(l.ACESSO, sigla) : null;
    return b ? { allow: b.permissao, group: b.usaGrupo } : { allow: false, group: false };
}

/** Decisão do Sankhya montada a partir das respostas do serviço. */
export function efetivoSankhya(folhaUsuario, folhasGrupo = []) {
    if (folhaUsuario.allow) return true;
    if (!folhaUsuario.group) return false;
    return folhasGrupo.some((g) => g.allow);
}

/**
 * Compara o motor com o Sankhya para um usuário, tela a tela.
 * @param {{u:{codUsu:number,grupos:number[],linhas:Array,legado?:object}, telas:string[],
 *          folha:(rid:string, alvo:{codUsu?:number,codGrupo?:number})=>Promise<string>,
 *          sigla?:string, motorU?:object}} p  motorU: dados entregues ao motor (padrão = u);
 *          serve para sabotar o motor de propósito e provar que o oráculo pega.
 */
export async function compararUsuario({ u, telas, folha, sigla = 'C', motorU = u, cacheGrupo = new Map() }) {
    const res = { comparadas: 0, iguais: 0, erros: 0, liberadasSankhya: 0, divergencias: [], amostraErros: [] };
    for (const rid of telas) {
        const fu = lerFolha(await folha(rid, { codUsu: u.codUsu }), sigla);
        if (fu.erro) { res.erros++; if (res.amostraErros.length < 5) res.amostraErros.push(`${rid}: ${fu.erro}`); continue; }
        const esperado = esperadoFolhaUsuario(rid, motorU, sigla);
        let fg = [];
        if (!fu.allow && fu.group) {
            fg = [];
            for (const g of u.grupos) {
                const k = `${esperado.tela}\u0000${g}`;
                if (!cacheGrupo.has(k)) cacheGrupo.set(k, lerFolha(await folha(esperado.tela, { codGrupo: g }), sigla));
                const r = cacheGrupo.get(k);
                if (r.erro) { fg = null; break; }
                fg.push(r);
            }
            if (fg === null) { res.erros++; if (res.amostraErros.length < 5) res.amostraErros.push(`${rid}: grupo sem resposta`); continue; }
        }
        const sankhya = efetivoSankhya(fu, fg);
        const motor = podeNaTelaDireto(rid, motorU, sigla);
        res.comparadas++;
        if (sankhya) res.liberadasSankhya++;
        const difUsuario = fu.allow !== esperado.allow || fu.group !== esperado.group;
        if (sankhya !== motor) res.divergencias.push({ rid, tipo: 'decisao', sankhya, motor, folha: fu, esperado });
        else if (difUsuario) res.divergencias.push({ rid, tipo: 'usuario', sankhya, motor, folha: fu, esperado });
        else res.iguais++;
    }
    return res;
}
