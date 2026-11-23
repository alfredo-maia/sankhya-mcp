import { useEffect } from 'react';

/**
 * Guarda de saída: enquanto uma tela tiver algo que se perde ao sair (ex.: um
 * token mostrado uma vez e ainda não copiado), a navegação do App pergunta
 * antes de trocar de tela, e o navegador avisa ao fechar/recarregar a aba.
 */
let message: string | null = null;

export function leaveGuardMessage(): string | null {
  return message;
}

export function clearLeaveGuard() {
  message = null;
}

export function useLeaveGuard(active: boolean, msg: string) {
  useEffect(() => {
    if (!active) return;
    message = msg;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // navegadores exibem texto próprio; o retorno só ativa o aviso
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      if (message === msg) message = null;
    };
  }, [active, msg]);
}
