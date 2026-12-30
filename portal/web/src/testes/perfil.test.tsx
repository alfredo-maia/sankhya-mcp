import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { api, ApiError, type Role } from '../api';
import { Users } from '../pages/Users';
import { pessoa, portal } from './apoio';

const chefe = pessoa('chefe', 'admin');

/** Abre "Trocar perfil" de `rui` e escolhe o novo; devolve a chamada ao servidor. */
async function escolher(de: Role, para: string) {
  portal({ usuarios: [chefe, pessoa('rui', de)] });
  const trocar = vi.spyOn(api, 'setUserRole').mockImplementation(async (id, role) => pessoa(id, role));
  render(<Users eu={chefe} />);
  const u = userEvent.setup();
  await u.click(await screen.findByRole('button', { name: 'Mais ações para rui' }));
  await u.click(screen.getByRole('menuitem', { name: 'Trocar perfil' }));
  expect((screen.getByRole('button', { name: 'Trocar perfil' }) as HTMLButtonElement).disabled).toBe(true);
  await u.click(within(screen.getByRole('radiogroup', { name: 'Novo perfil' })).getByText(para));
  await u.click(screen.getByRole('button', { name: 'Trocar perfil' }));
  return { u, trocar };
}

describe('trocar o perfil de um usuário', () => {
  it('sem perfil que administra envolvido, troca direto', async () => {
    const { trocar } = await escolher('leitor', 'Operador');
    await screen.findByText('rui agora é Operador. Já está valendo.');
    expect(trocar.mock.calls).toEqual([['rui', 'operador', 'leitor']]);
  });

  it.each([
    ['leitor', 'Master', 'Tornar rui Master?', 'Tornar Master', 'admin'],
    ['leitor', 'Administrador', 'Tornar rui Administrador?', 'Tornar Administrador', 'gerente'],
    ['admin', 'Administrador', 'Tornar rui Administrador?', 'Tornar Administrador', 'gerente'],
    ['gerente', 'Leitor', 'Tirar rui de Administrador?', 'Mudar para Leitor', 'leitor'],
    ['admin', 'Operador', 'Tirar rui de Master?', 'Mudar para Operador', 'operador'],
  ] as const)('de %s para %s pede confirmação', async (de, para, titulo, botao, role) => {
    const { u, trocar } = await escolher(de, para);
    screen.getByText(titulo);
    expect(trocar).not.toHaveBeenCalled();
    await u.click(screen.getByRole('button', { name: botao }));
    await waitFor(() => expect(trocar.mock.calls).toEqual([['rui', role, de]]));
  });

  it('a recusa do servidor aparece e a tela não diz que trocou', async () => {
    const { u, trocar } = await escolher('leitor', 'Operador');
    await screen.findByText(/agora é/);
    trocar.mockRejectedValue(new ApiError(403, 'recusado pelo servidor'));
    await u.click(await screen.findByRole('button', { name: 'Mais ações para rui' }));
    await u.click(screen.getByRole('menuitem', { name: 'Trocar perfil' }));
    await u.click(within(screen.getByRole('radiogroup', { name: 'Novo perfil' })).getByText('Operador'));
    await u.click(screen.getByRole('button', { name: 'Trocar perfil' }));
    await screen.findByText('recusado pelo servidor');
    expect(screen.queryByText(/agora é/)).toBeNull();
  });

  it('se outra pessoa já trocou o perfil, avisa, fecha e mostra o perfil atual', async () => {
    const { u, trocar } = await escolher('leitor', 'Operador');
    await screen.findByText(/agora é/);
    trocar.mockImplementation(async () => { portal({ usuarios: [chefe, pessoa('rui', 'admin')] }); throw new ApiError(409, 'o perfil mudou'); });
    await u.click(await screen.findByRole('button', { name: 'Mais ações para rui' }));
    await u.click(screen.getByRole('menuitem', { name: 'Trocar perfil' }));
    await u.click(within(screen.getByRole('radiogroup', { name: 'Novo perfil' })).getByText('Operador'));
    await u.click(screen.getByRole('button', { name: 'Trocar perfil' }));
    await screen.findByText('o perfil mudou');
    expect(screen.queryByRole('radiogroup', { name: 'Novo perfil' })).toBeNull();
    // ao reabrir, já parte de Master e por isso pede confirmação
    await u.click(await screen.findByRole('button', { name: 'Mais ações para rui' }));
    await u.click(screen.getByRole('menuitem', { name: 'Trocar perfil' }));
    await u.click(within(screen.getByRole('radiogroup', { name: 'Novo perfil' })).getByText('Leitor'));
    await u.click(screen.getByRole('button', { name: 'Trocar perfil' }));
    screen.getByText('Tirar rui de Master?');
  });

  it('ninguém troca o próprio perfil; o Administrador troca o dos outros, sem a opção Master', async () => {
    const ana = pessoa('ana', 'gerente');
    portal({ usuarios: [chefe, ana, pessoa('rui', 'leitor')] });
    for (const eu of [chefe, ana]) {
      const { unmount } = render(<Users eu={eu} />);
      await userEvent.click(await screen.findByRole('button', { name: `Mais ações para ${eu.username}` }));
      expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).not.toContain('Trocar perfil');
      unmount();
    }
    render(<Users eu={ana} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Mais ações para rui' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Trocar perfil' }));
    expect(within(screen.getByRole('radiogroup', { name: 'Novo perfil' })).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Leitor', 'Operador', 'Administrador']);
  });

  it('o Master cadastra os quatro perfis', async () => {
    portal({ usuarios: [chefe] });
    render(<Users eu={chefe} />);
    await userEvent.click(await screen.findByText('Novo usuário', { selector: 'button, button *' }));
    expect(within(screen.getByRole('radiogroup', { name: 'Papel' })).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Leitor', 'Operador', 'Administrador', 'Master']);
  });
});
