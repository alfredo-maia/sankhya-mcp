import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { api, type Role } from '../api';
import { App } from '../App';
import { Clients } from '../pages/Clients';
import { Integracoes } from '../pages/Integracoes';
import { Security } from '../pages/Security';
import { Users } from '../pages/Users';
import { VpnNetworks } from '../pages/VpnNetworks';
import { acesso, cliente, pessoa, portal, rede } from './apoio';

const logado = vi.hoisted(() => ({ user: null as unknown }));
vi.mock('../auth', () => ({ useAuth: () => ({ user: logado.user, loading: false, logout: () => {} }) }));

const ana = pessoa('ana', 'gerente');
const chefe = pessoa('chefe', 'admin');
const meu = cliente('meu', { access: 'write' });
const recebido = cliente('recebido', { access: 'write' });

const linha = async (nome: string) => (await screen.findByText(nome)).closest('li, tr') as HTMLElement;
const botoes = (el: HTMLElement) => within(el).queryAllByRole('button').map((b) => b.textContent);

describe('menu', () => {
  const itens = async (role: Role) => {
    logado.user = pessoa('x', role);
    portal();
    vi.spyOn(api, 'sankhyaStatus').mockResolvedValue({ pendentes: [] } as never);
    const { unmount } = render(<App />);
    const r = within(await screen.findByRole('navigation')).getAllByRole('link').map((a) => a.textContent);
    unmount();
    return r;
  };
  it('gerente tem as telas de administração; operador e leitor, não', async () => {
    const comuns = ['Conectar', 'Meus tokens', 'Consultas', 'Documentação'];
    const todas = [...comuns, 'Clientes', 'Integrações', 'Usuários', 'Redes VPN', 'Ativador', 'Segurança'];
    expect([await itens('admin'), await itens('gerente'), await itens('operador'), await itens('leitor')]).toEqual([todas, todas, comuns, comuns]);
  });
});

describe('clientes', () => {
  it('edita, exclui e dá acesso em qualquer um, e nada na tela fala de Cliente Especial nem de Master', async () => {
    portal({ clientes: [meu, recebido], usuarios: [pessoa('rui', 'leitor')] });
    render(<Clients eu={ana} />);
    const u = userEvent.setup();
    for (const c of [meu, recebido]) {
      const li = await linha(c.name);
      await u.click(within(li).getByText(c.name));
      expect([c.id, botoes(li).includes('Editar'), botoes(li).includes('Conceder acesso')]).toEqual([c.id, true, true]);
      expect(within(li).queryByText('Cadastrado por')).toBeNull();
      await u.click(within(li).getByText('Editar'));
      expect([c.id, !!screen.queryByText('Excluir cliente'), /especial|master/i.test(document.body.textContent!)]).toEqual([c.id, true, false]);
      await u.click(screen.getByText('Cancelar'));
    }
  });

  it('muda qualquer acesso, inclusive o que ele não sabe quem deu', async () => {
    portal({ clientes: [meu], usuarios: [pessoa('rui', 'leitor'), pessoa('eva', 'leitor')], acessos: [acesso('rui', 'meu', { grantedBy: 'ana' }), acesso('eva', 'meu', { grantedBy: null })] });
    render(<Clients eu={ana} />);
    const u = userEvent.setup();
    const li = await linha(meu.name);
    await u.click(within(li).getByText(meu.name));
    for (const nome of ['rui', 'eva']) expect(within(li).queryByRole('radiogroup', { name: new RegExp(`Acesso de ${nome}`) })).not.toBeNull();
  });

  it('o administrador vê quem cadastrou cada cliente e continua podendo tudo', async () => {
    portal({ clientes: [cliente('antigo', { createdBy: null }), cliente('dela', { createdBy: 'ana' }), cliente('orfao', { createdBy: 'sumiu' })], usuarios: [chefe, ana] });
    render(<Clients eu={chefe} />);
    const u = userEvent.setup();
    for (const [id, quem] of [['antigo', 'Master'], ['dela', 'ana'], ['orfao', 'usuário excluído']]) {
      const li = await linha(`Empresa ${id}`);
      await u.click(within(li).getByText(`Empresa ${id}`));
      expect([id, within(li).getByText('Cadastrado por').nextSibling!.textContent]).toEqual([id, quem]);
      expect(botoes(li)).toEqual(expect.arrayContaining(['Editar', 'Conceder acesso']));
    }
  });
});

describe('integrações', () => {
  const features = { security: { sessionHours: 6, mascararDados: true }, whatsapp: { enabled: true, blockedTables: ['TSIUSU', 'TGFPAR'], loginValidityDays: 3 } };
  it('no cliente que não cadastrou, o gerente também muda a segurança', async () => {
    portal({ clientes: [{ ...recebido, features } as never] });
    render(<Integracoes />);
    const u = userEvent.setup();
    await u.click(within(await linha(recebido.name)).getByText('Configurar'));
    await u.click(screen.getByRole('tab', { name: 'Segurança' }));
    for (const campo of within(screen.getByRole('tabpanel')).getAllByRole('combobox')) expect(campo.matches(':disabled')).toBe(false);
  });
});

describe('usuários', () => {
  const menu = async (nome: string) => {
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: `Mais ações para ${nome}` }));
    const r = screen.getAllByRole('menuitem').map((x) => x.textContent);
    await u.keyboard('{Escape}');
    return r;
  };
  it('administra todas as pessoas, e a tela não oferece nem cita o Master', async () => {
    portal({ usuarios: [ana, pessoa('rui', 'leitor'), pessoa('beto', 'gerente')] });
    render(<Users eu={ana} />);
    const tudo = ['Perfil e WhatsApp', 'Dados na conversa', 'Trocar perfil', 'Trocar senha', 'Redefinir 2FA', 'Desativar', 'Excluir usuário'];
    expect([await menu('rui'), await menu('beto')]).toEqual([tudo, tudo]);
    expect(await menu('ana')).toEqual(['Perfil e WhatsApp', 'Dados na conversa', 'Trocar senha', 'Redefinir 2FA']);
    await userEvent.click(screen.getByText('Novo usuário', { selector: 'button, button *' }));
    const papeis = within(screen.getByRole('radiogroup', { name: 'Papel' })).getAllByRole('radio');
    expect(papeis.map((r) => r.textContent)).toEqual(['Leitor', 'Operador', 'Administrador']);
    await userEvent.click(papeis[2]);
    expect(document.body.textContent).not.toMatch(/especial|master/i);
  });

  it('dá acesso a qualquer cliente que vê', async () => {
    portal({ usuarios: [pessoa('rui', 'leitor')], clientes: [meu, recebido] });
    render(<Users eu={ana} />);
    await userEvent.click(await screen.findByText('Acessos', { selector: 'button' }));
    expect(screen.getAllByRole('radiogroup').map((r) => r.getAttribute('aria-label'))).toEqual(['Acesso de rui a Empresa meu', 'Acesso de rui a Empresa recebido']);
  });

  it('salvar o perfil não mexe no superior que ele não vê', async () => {
    portal({ usuarios: [pessoa('eva', 'leitor', { reportsTo: null })] });
    const salvar = vi.spyOn(api, 'setUserProfile').mockResolvedValue(pessoa('eva', 'leitor'));
    render(<Users eu={ana} />);
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Mais ações para eva' }));
    await u.click(screen.getByText('Perfil e WhatsApp'));
    await u.selectOptions(screen.getByLabelText('Cargo'), 'supervisor');
    await u.click(screen.getByText('Salvar perfil'));
    await waitFor(() => expect(salvar).toHaveBeenCalled());
    expect(JSON.parse(JSON.stringify(salvar.mock.calls[0][1]))).toEqual({ name: 'eva', cargo: 'supervisor' });
  });
});

describe('VPN e segurança', () => {
  it('testa a que recebeu, mas não edita nem exclui; e não desconecta a que outra empresa usa', async () => {
    portal({ redes: [rede('minha', { podeDesconectar: true }), rede('dividida', { podeDesconectar: false })] });
    const testar = vi.spyOn(api, 'testVpn').mockResolvedValue({ ok: true, label: 'dividida', routes: [] } as never);
    const { unmount } = render(<VpnNetworks admin={false} />);
    expect(botoes(await linha('minha'))).toEqual(['Testar', 'Desconectar']);
    expect(botoes(await linha('dividida'))).toEqual(['Testar']);
    // na dividida o teste não reconecta: vai direto, sem o aviso de queda
    await userEvent.click(within(await linha('dividida')).getByText('Testar'));
    expect(testar).toHaveBeenCalledWith('dividida');
    unmount();
    render(<VpnNetworks admin />);
    expect(botoes(await linha('minha'))).toEqual(['Testar', 'Desconectar', 'Editar', 'Excluir']);
    screen.getByText('Adicionar rede VPN');
  });

  it('as chamadas da API são só do administrador', async () => {
    portal();
    vi.spyOn(api, 'retentionInfo').mockResolvedValue({ days: 30, cutoff: '', counts: { audit: 2, tests: 1 } });
    const { unmount } = render(<Security chamadasApi={false} />);
    await screen.findByText(/2 eventos/);
    expect(screen.queryByText(/NaN|undefined/)).toBeNull();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Acessos dos agentes', 'Testes de conexão']);
    unmount();
    render(<Security chamadasApi />);
    expect(screen.getAllByRole('tab')).toHaveLength(3);
  });
});
