import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import { Clients } from '../pages/Clients';
import { Users } from '../pages/Users';
import { acesso, cliente, pessoa, portal } from './apoio';

/** AC-03 da #213: a marca de cliente especial, só para o administrador. */
const chefe = pessoa('chefe', 'admin');
const pessoas = [chefe, pessoa('ana', 'gerente'), pessoa('rui', 'leitor')];
const linha = async (nome: string) => (await screen.findByText(nome)).closest('li, tr') as HTMLElement;

describe('cliente especial', () => {
  it('o administrador marca e desmarca no cadastro', async () => {
    portal({ clientes: [cliente('a'), cliente('b', { especial: true })], usuarios: pessoas });
    const salvar = vi.spyOn(api, 'updateClient').mockResolvedValue(cliente('a'));
    render(<Clients eu={chefe} />);
    const u = userEvent.setup();
    for (const [id, antes] of [['a', false], ['b', true]] as const) {
      await u.click(within(await linha(`Empresa ${id}`)).getByText('Editar'));
      const marca = within(screen.getByText('Cliente especial').closest('label, div') as HTMLElement).getByRole('switch');
      expect([id, marca.getAttribute('aria-checked')]).toEqual([id, String(antes)]);
      await u.click(marca);
      await u.click(screen.getByText('Salvar alterações'));
      await waitFor(() => expect(salvar).toHaveBeenLastCalledWith(id, expect.objectContaining({ especial: !antes })));
    }
  });

  it('na lista aparece a marca, e o especial não oferece dar acesso', async () => {
    portal({ clientes: [cliente('a'), cliente('b', { especial: true })], usuarios: pessoas, acessos: [acesso('rui', 'a'), acesso('ana', 'a'), acesso('rui', 'b')] });
    render(<Clients eu={chefe} />);
    const u = userEvent.setup();
    const [a, b] = [await linha('Empresa a'), await linha('Empresa b')];
    // o gerente não conta: entra sem concessão
    await waitFor(() => expect(a.textContent).toContain('1 pessoa'));
    expect([a.textContent!.includes('especial'), b.textContent!.includes('especial'), b.textContent!.includes('só administradores')]).toEqual([false, true, true]);
    await u.click(within(b).getByText('Empresa b'));
    expect(within(b).queryByText('Conceder acesso')).toBeNull();
    await u.click(within(a).getByText('Empresa a'));
    expect(within(a).queryByText('Conceder acesso')).not.toBeNull();
  });

  it('em Usuários, o gerente não precisa de acesso, e o especial não é oferecido', async () => {
    portal({ clientes: [cliente('a'), cliente('b', { especial: true })], usuarios: pessoas });
    render(<Users eu={chefe} />);
    const u = userEvent.setup();
    const ana = await screen.findByText('Todos os clientes, menos os especiais, com escrita');
    expect(within(ana.closest('li, tr') as HTMLElement).queryByText('Acessos')).toBeNull();
    await u.click(screen.getByText('Acessos', { selector: 'button' }));
    expect(screen.getAllByRole('radiogroup').map((r) => r.getAttribute('aria-label'))).toEqual(['Acesso de rui a Empresa a']);
  });
});
