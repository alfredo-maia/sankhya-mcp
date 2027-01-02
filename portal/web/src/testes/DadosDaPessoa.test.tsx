import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { permissaoDados } from '../permissao-dados';
import { Users } from '../pages/Users';
import { acesso, cliente, pessoa, portal } from './apoio';

/** AC-08 da #221: liga e desliga o que a IA entrega a cada pessoa. */
const chefe = pessoa('chefe', 'admin');
const abrir = async (nome: string) => {
  const u = userEvent.setup();
  await u.click(await screen.findByLabelText(`Mais ações para ${nome}`));
  await u.click(await screen.findByText('Dados na conversa'));
  return u;
};
const marca = (nome: string) => screen.findByRole('checkbox', { name: nome }) as Promise<HTMLInputElement>;

describe('dados na conversa', () => {
  it('mostra só os clientes da pessoa, com o que está gravado, e salva só o que mudou', async () => {
    portal({ clientes: [cliente('a'), cliente('b'), cliente('c')], usuarios: [chefe, pessoa('rui', 'leitor')], acessos: [acesso('rui', 'a'), acesso('rui', 'b')] });
    vi.spyOn(permissaoDados, 'ler').mockResolvedValue([{ userId: 'rui', clientId: 'b', dadosPessoais: true, folha: false }]);
    const salvar = vi.spyOn(permissaoDados, 'salvar').mockImplementation(async (userId, clientId, p) => ({ userId, clientId, ...p }));
    render(<Users eu={chefe} />);
    const u = await abrir('rui');
    expect([(await marca('Pode ver dados pessoais em Empresa a')).checked, (await marca('Pode ver dados pessoais em Empresa b')).checked]).toEqual([false, true]);
    expect(screen.queryByRole('checkbox', { name: /Empresa c/ })).toBeNull();
    const botao = screen.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement;
    expect(botao.disabled).toBe(true);
    expect(screen.getByText(/provedor de IA/)).toBeTruthy();
    await u.click(await marca('Pode ver valores da folha em Empresa a'));
    await u.click(botao);
    await waitFor(() => expect(salvar.mock.calls).toEqual([['rui', 'a', { dadosPessoais: false, folha: true }]]));
    await screen.findByText(/Dados na conversa de rui salvos/);
  });

  it('ao Administrador não é oferecido o Cliente Especial; falha ao salvar mantém o pendente', async () => {
    portal({ clientes: [cliente('a'), cliente('b', { especial: true })], usuarios: [chefe, pessoa('ana', 'gerente')] });
    vi.spyOn(permissaoDados, 'ler').mockResolvedValue([]);
    vi.spyOn(permissaoDados, 'salvar').mockRejectedValue(new Error('rede'));
    render(<Users eu={chefe} />);
    const u = await abrir('ana');
    const a = await marca('Pode ver dados pessoais em Empresa a');
    expect(within(a.closest('ul')!).queryByText('Empresa b')).toBeNull();
    await u.click(a);
    await u.click(screen.getByRole('button', { name: 'Salvar' }));
    await screen.findByText(/continua pendente/);
    expect([(await marca('Pode ver dados pessoais em Empresa a')).checked, (screen.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled]).toEqual([true, false]);
  });

  it('sem conseguir ler o que está gravado, não deixa salvar', async () => {
    portal({ clientes: [cliente('a')], usuarios: [chefe, pessoa('rui', 'leitor')], acessos: [acesso('rui', 'a')] });
    vi.spyOn(permissaoDados, 'ler').mockRejectedValue(new Error('rede'));
    render(<Users eu={chefe} />);
    await abrir('rui');
    await screen.findByText(/Não foi possível carregar as permissões/);
    expect([screen.queryByRole('checkbox', { name: /Empresa a/ }), (screen.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled]).toEqual([null, true]);
  });
});
