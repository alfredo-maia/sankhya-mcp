// O ERP não leva a senha nem a sessão para outro servidor: num redirecionamento 307/308 o axios
// reenvia o corpo inteiro. No mesmo servidor (ex.: de http para https) continua valendo.
export function mesmoServidor(url) {
    const { hostname } = new URL(url);
    return {
        beforeRedirect: (destino) => {
            if (destino.hostname !== hostname) throw new Error('O Sankhya respondeu mandando para outro servidor. Por segurança, nada foi enviado. Confira o endereço no cadastro do cliente.');
        },
    };
}
