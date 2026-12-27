// Detecção de falha de LOGIN no resultado de uma ferramenta (gateway HTTP).
// Só conta resultado de erro: resposta de sucesso pode conter "bloqueado" como
// dado (ex.: cada item do menu traz "bloqueado": "false"), e isso não pode
// travar a sessão do agente. Mesmo critério do agent-env-bridge.cjs.
const LOGIN_FALHOU = /CORE_E05421|Falha no login|senha[^"]{0,40}inv[aá]lida|usu[aá]rio[^"]{0,40}bloquead/i;

export function falhaDeLogin(result) {
    if (!result || result.isError !== true) return false;
    return LOGIN_FALHOU.test(JSON.stringify(result));
}

const PAUSADO = /pausadas até (\d{2}:\d{2})/;

/** O Sankhya recusou a senha e o login está em pausa (core/login-sankhya.js). Licença ou queda não entram. */
export const loginPausado = (result) => falhaDeLogin(result) && PAUSADO.test(JSON.stringify(result));

/** Erro de leitura interna do MCP causado por login recusado: quem confere acesso precisa contar a causa. */
export class LoginRecusado extends Error {
    constructor(result) {
        super('o Sankhya recusou o login do usuário de serviço');
        this.ate = PAUSADO.exec(JSON.stringify(result))?.[1] ?? null;
    }
}

/** Recusa para a pessoa, sem o nome do usuário de serviço nem a mensagem do ERP. */
export const textoLoginRecusado = (e) => 'RECUSADO: o Sankhya recusou o login do usuário de serviço desta empresa, e sem ele não dá para conferir o acesso desta pessoa. '
    + `Novas tentativas estão pausadas até ${e.ate} (horário de Brasília). `
    + 'Não repita a consulta: peça ao responsável pelo Sankhya para conferir a senha no portal snkia ou o bloqueio do usuário.';
