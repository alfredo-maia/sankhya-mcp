import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { api, ApiError } from '../api';
import { Clients } from '../pages/Clients';
import { Integracoes } from '../pages/Integracoes';
import { cliente, pessoa, portal } from './apoio';

const AVISO = 'Outra pessoa alterou este cliente enquanto você editava.';
const antes = cliente('a', { name: 'Nome antigo', website: 'https://antigo.com', updatedAt: 'v1' });
const depois = cliente('a', { name: 'Nome novo', website: 'https://novo.com', updatedAt: 'v2' });

function comConflito() {
  portal();
  vi.spyOn(api, 'listClients').mockResolvedValueOnce([antes]).mockResolvedValue([depois]);
  return vi.spyOn(api, 'updateClient').mockRejectedValueOnce(new ApiError(409, AVISO)).mockResolvedValue(depois);
}

it('Clientes: depois do aviso, reabrir mostra e envia a versão atual', async () => {
  const salvar = comConflito();
  render(<Clients eu={pessoa('chefe', 'admin')} />);
  const u = userEvent.setup();
  await u.click(await screen.findByText('Editar'));
  await u.type(screen.getByDisplayValue('Nome antigo'), ' x');
  await u.click(screen.getByText('Salvar alterações'));
  await screen.findByText(AVISO);
  // o que a pessoa digitou continua na tela até ela sair
  screen.getByDisplayValue('Nome antigo x');
  await u.click(screen.getByText('Cancelar'));
  const descartar = screen.queryByRole('button', { name: /Descartar|Sair/ });
  if (descartar) await u.click(descartar);
  await u.click(await screen.findByText('Editar'));
  await u.type(screen.getByDisplayValue('Nome novo'), ' y');
  await u.click(screen.getByText('Salvar alterações'));
  expect(salvar.mock.calls.map((c) => [c[1].versao, c[1].name])).toEqual([['v1', 'Nome antigo x'], ['v2', 'Nome novo y']]);
});

it('Integrações: depois do aviso, reabrir envia a versão atual', async () => {
  const salvar = comConflito();
  render(<Integracoes />);
  const u = userEvent.setup();
  const mudarESalvar = async () => {
    await u.click(await screen.findByText('Configurar'));
    await u.click(within(screen.getByRole('tabpanel')).getAllByRole('switch')[0]);
    await u.click(screen.getByText('Salvar'));
  };
  await mudarESalvar();
  await screen.findByText(AVISO);
  await u.click(screen.getByText('Cancelar'));
  await u.click(screen.getByRole('button', { name: /Descartar|Sair/ }));
  await mudarESalvar();
  expect(salvar.mock.calls.map((c) => [c[1].versao, c[1].website])).toEqual([['v1', 'https://antigo.com'], ['v2', 'https://novo.com']]);
});
