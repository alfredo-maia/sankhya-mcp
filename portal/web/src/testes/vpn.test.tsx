import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../api';
import { VpnNetworks } from '../pages/VpnNetworks';
import { pessoa, portal, rede } from './apoio';

/** AC-04 da #206 (VPN): o gerente cadastra a própria VPN e o administrador aprova. */
const linha = async (nome: string) => (await screen.findByText(nome)).closest('li')!;
const acoes = (el: HTMLElement) => within(el).getAllByRole('button').map((b) => b.textContent);
const PARADA = { isActive: false, status: 'inactive' as const };

describe('VPN do gerente', () => {
  it('ele edita e exclui só as dele, e vê a que aguarda aprovação, sem testar nem aprovar', async () => {
    portal({ redes: [rede('minha', { podeEditar: true }), rede('nova', { podeEditar: true, pendente: true, ...PARADA }), rede('recebida', { podeEditar: false })] });
    render(<VpnNetworks admin={false} />);
    expect(acoes(await linha('minha'))).toEqual(['Testar', 'Desconectar', 'Editar', 'Excluir']);
    expect(acoes(await linha('nova'))).toEqual(['Editar', 'Excluir']);
    within(await linha('nova')).getByText('Aguardando aprovação');
    expect(acoes(await linha('recebida'))).toEqual(['Testar', 'Desconectar']);
    expect(api.listUsers).not.toHaveBeenCalled();
  });

  it('ao cadastrar e ao editar, a tela avisa da aprovação', async () => {
    portal({ redes: [rede('minha', { podeEditar: true })] });
    const criar = vi.spyOn(api, 'createVpn').mockResolvedValue(rede('x'));
    render(<VpnNetworks admin={false} />);
    const u = userEvent.setup();
    await u.click(within(await linha('minha')).getByText('Editar'));
    screen.getByText(/desconecta esta VPN até ela ser aprovada de novo/);
    await u.click(screen.getByRole('button', { name: 'Cancelar' }));
    await u.click(screen.getByRole('button', { name: 'Adicionar rede VPN' }));
    screen.getByText('A VPN só conecta depois de aprovada.');
    await u.type(screen.getByLabelText(/^Rótulo/), 'nova');
    await u.type(screen.getByLabelText(/^Gateway/), 'vpn.exemplo.com:443');
    await u.type(screen.getByLabelText(/^Usuário da VPN/), 'u');
    await u.type(screen.getByLabelText(/^Senha da VPN/), 's');
    await u.click(screen.getAllByRole('button', { name: 'Adicionar rede VPN' }).at(-1)!);
    await waitFor(() => expect(criar).toHaveBeenCalledWith({ label: 'nova', type: 'fortinet-ssl', gateway: 'vpn.exemplo.com:443', username: 'u', password: 's' }));
  });

  it('ele salva a edição e exclui, com confirmação, e a lista acompanha', async () => {
    portal({ redes: [rede('minha', { podeEditar: true })] });
    const salvar = vi.spyOn(api, 'updateVpn').mockResolvedValue(rede('minha'));
    const excluir = vi.spyOn(api, 'deleteVpn').mockResolvedValue(undefined);
    render(<VpnNetworks admin={false} />);
    const u = userEvent.setup();
    await u.click(within(await linha('minha')).getByText('Editar'));
    const gateway = screen.getByLabelText(/^Gateway/);
    await u.clear(gateway);
    await u.type(gateway, 'nova.exemplo.com:443');
    portal({ redes: [rede('minha', { podeEditar: true, gateway: 'nova.exemplo.com:443', pendente: true, ...PARADA })] });
    await u.click(screen.getByRole('button', { name: /^Salvar/ }));
    await waitFor(() => expect(salvar).toHaveBeenCalledWith('minha', expect.objectContaining({ gateway: 'nova.exemplo.com:443' })));
    // nem a senha nem a anotação que ele não mudou vão no envio
    for (const campo of ['password', 'notes']) expect(salvar.mock.calls[0][1]).not.toHaveProperty(campo);
    await screen.findByText('Aguardando aprovação');
    screen.getByText('nova.exemplo.com:443');

    await u.click(screen.getByRole('button', { name: 'Excluir a rede minha' }));
    expect(excluir).not.toHaveBeenCalled();
    portal({ redes: [] });
    await u.click(screen.getByRole('button', { name: 'Excluir rede' }));
    await waitFor(() => expect(excluir.mock.calls).toEqual([['minha']]));
    await waitFor(() => expect(screen.queryByText('nova.exemplo.com:443')).toBeNull());
  });

  it('o administrador vê quem cadastrou e aprova, com confirmação, a versão que viu', async () => {
    portal({ usuarios: [pessoa('ana', 'gerente'), pessoa('chefe', 'admin')], redes: [rede('nova', { createdBy: 'ana', pendente: true, updatedAt: 'v1', ...PARADA }), rede('comum', { createdBy: 'chefe' })] });
    const aprovar = vi.spyOn(api, 'aprovarVpn').mockResolvedValue(rede('nova'));
    render(<VpnNetworks admin />);
    expect((await linha('nova')).textContent).toContain('Cadastrada por ana');
    expect(acoes(await linha('nova'))).toEqual(['Aprovar', 'Editar', 'Excluir']);
    expect((await linha('comum')).textContent).not.toContain('Cadastrada por');
    expect(acoes(await linha('comum'))).not.toContain('Aprovar');
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Aprovar a VPN nova' }));
    expect(aprovar).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog', { name: 'Aprovar a VPN nova?' }).textContent).toContain('vpn.exemplo.com:443');
    // a lista recarrega sozinha: a aprovação continua valendo para a que estava na tela
    portal({ redes: [rede('nova', { pendente: false, updatedAt: 'v2' })] });
    await u.click(screen.getByRole('button', { name: 'Aprovar' }));
    await waitFor(() => expect(aprovar.mock.calls).toEqual([['nova', 'v1']]));
    await waitFor(() => expect(screen.queryByText('Aguardando aprovação')).toBeNull());
  });

  it('se a VPN mudou, a recusa aparece e a lista é recarregada', async () => {
    portal({ redes: [rede('nova', { pendente: true, ...PARADA })] });
    vi.spyOn(api, 'aprovarVpn').mockRejectedValue(new ApiError(409, 'esta VPN mudou'));
    render(<VpnNetworks admin />);
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Aprovar a VPN nova' }));
    portal({ redes: [rede('nova', { pendente: true, gateway: 'outra.exemplo.com:443', ...PARADA })] });
    await u.click(screen.getByRole('button', { name: 'Aprovar' }));
    await screen.findByText('esta VPN mudou');
    await screen.findByText('outra.exemplo.com:443');
  });
});
