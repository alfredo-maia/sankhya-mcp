import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import { Integracoes } from '../pages/Integracoes';
import { cliente, portal } from './apoio';

/** #204: a opção "Proteger senhas e chaves", que só o Master muda. */
const abrir = async (master: boolean, security: object) => {
  const c = cliente('a', { features: { security } } as never);
  portal({ clientes: [c] });
  const salvar = vi.spyOn(api, 'updateClient').mockResolvedValue(c);
  render(<Integracoes master={master} />);
  const u = userEvent.setup();
  await u.click(within((await screen.findByText('Empresa a')).closest('li, tr') as HTMLElement).getByText('Configurar'));
  await u.click(screen.getByRole('tab', { name: 'Dados pessoais' }));
  return { u, salvar, opcao: screen.getByRole('switch', { name: /Proteger senhas e chaves/ }) };
};
const RISCO = /podem aparecer na conversa/;

describe('proteção de senhas e chaves', () => {
  it('o Master vê ligada, desliga com aviso do risco e salva', async () => {
    const { u, salvar, opcao } = await abrir(true, {});
    expect([opcao.getAttribute('aria-checked'), screen.queryByText(RISCO)]).toEqual(['true', null]);
    await u.click(opcao);
    expect(screen.queryByText(RISCO)).not.toBeNull();
    await u.click(screen.getByText('Salvar', { selector: 'button, button *' }));
    await waitFor(() => expect(salvar).toHaveBeenCalledWith('a', expect.objectContaining({ features: expect.objectContaining({ security: expect.objectContaining({ protegerSegredos: false }) }) })));
  });

  it('o Administrador vê como está, não muda, e a tela não cita o Master', async () => {
    const { opcao } = await abrir(false, { protegerSegredos: false });
    expect([opcao.getAttribute('aria-checked'), opcao.matches(':disabled')]).toEqual(['false', true]);
    expect(screen.getByRole('tabpanel').textContent).toMatch(/Seu perfil não muda esta opção/);
    expect(document.body.textContent).not.toMatch(/master/i);
  });
});
