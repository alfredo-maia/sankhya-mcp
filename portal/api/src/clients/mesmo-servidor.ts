const VEZES = 5;

/**
 * fetch para o ERP que não sai do servidor cadastrado: num 307/308 o fetch comum reenviaria a senha para onde o
 * ERP mandasse. No mesmo servidor (ex.: de http para https) segue; os outros redirecionamentos voltam como resposta.
 */
export async function fetchNoMesmoServidor(url: string, init: RequestInit): Promise<Response> {
  let atual = new URL(url);
  for (let i = 0; ; i++) {
    const res = await fetch(atual, { ...init, redirect: 'manual' });
    const para = res.headers.get('location');
    if (![307, 308].includes(res.status) || !para || i >= VEZES) return res;
    const proximo = new URL(para, atual);
    if (proximo.hostname !== atual.hostname) return res;
    await res.body?.cancel();
    atual = proximo;
  }
}
