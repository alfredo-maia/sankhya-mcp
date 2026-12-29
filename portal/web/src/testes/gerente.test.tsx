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

// a conta do servidor, carregada só no teste: a conferência de tipos do portal web não depende da API instalada
const [segurancaEfetiva] = Object.values(
  import.meta.glob<(f: unknown) => string>('../../../api/src/clients/client.types.ts', { eager: true, import: 'segurancaEfetiva' }),
);

const logado = vi.hoisted(() => ({ user: null as unknown }));
vi.mock('../auth', () => ({ useAuth: () => ({ user: logado.user, loading: false, logout: () => {} }) }));

const ana = pessoa('ana', 'gerente');
const chefe = pessoa('chefe', 'admin');
const meu = cliente('meu', { access: 'write', proprio: true });
const recebido = cliente('recebido', { access: 'write', proprio: false });
const leitura = cliente('leitura', { access: 'read', proprio: false });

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
  it('no recebido não dá acesso nem exclui; só leitura nem edita', async () => {
    portal({ clientes: [meu, recebido, leitura], usuarios: [pessoa('rui', 'leitor')] });
    render(<Clients eu={ana} />);
    const u = userEvent.setup();
    for (const [c, edita, concede] of [[meu, true, true], [recebido, true, false], [leitura, false, false]] as const) {
      const li = await linha(c.name);
      await u.click(within(li).getByText(c.name));
      expect([c.id, botoes(li).includes('Editar'), botoes(li).includes('Conceder acesso')]).toEqual([c.id, edita, concede]);
      expect(within(li).queryByText('Cadastrado por')).toBeNull();
      if (!edita) continue;
      await u.click(within(li).getByText('Editar'));
      expect([c.id, !!screen.queryByText('Excluir cliente')]).toEqual([c.id, concede]);
      await u.click(screen.getByText('Cancelar'));
    }
  });

  it('o acesso dado pelo administrador aparece, mas não muda', async () => {
    portal({ clientes: [meu], usuarios: [pessoa('rui', 'leitor'), pessoa('eva', 'leitor')], acessos: [acesso('rui', 'meu', { grantedBy: 'ana' }), acesso('eva', 'meu', { grantedBy: 'chefe' })] });
    render(<Clients eu={ana} />);
    const u = userEvent.setup();
    const li = await linha(meu.name);
    await u.click(within(li).getByText(meu.name));
    expect(within(li).queryByRole('radiogroup', { name: /Acesso de rui/ })).not.toBeNull();
    expect(within(li).queryByRole('radiogroup', { name: /Acesso de eva/ })).toBeNull();
    await u.click(within(li).getByText('Conceder acesso'));
    expect(screen.getAllByRole('checkbox').map((x) => x.closest('label')!.textContent)).toEqual([expect.stringContaining('rui')]);
  });

  it('o administrador vê quem cadastrou cada cliente e continua podendo tudo', async () => {
    portal({ clientes: [cliente('antigo', { createdBy: null }), cliente('dela', { createdBy: 'ana' }), cliente('orfao', { createdBy: 'sumiu' })], usuarios: [chefe, ana] });
    render(<Clients eu={chefe} />);
    const u = userEvent.setup();
    for (const [id, quem] of [['antigo', 'administrador'], ['dela', 'ana'], ['orfao', 'usuário excluído']]) {
      const li = await linha(`Empresa ${id}`);
      await u.click(within(li).getByText(`Empresa ${id}`));
      expect([id, within(li).getByText('Cadastrado por').nextSibling!.textContent]).toEqual([id, quem]);
      expect(botoes(li)).toEqual(expect.arrayContaining(['Editar', 'Conceder acesso']));
    }
  });
});

describe('integrações', () => {
  const features = { security: { sessionHours: 6, mascararDados: true }, whatsapp: { enabled: true, blockedTables: ['TSIUSU', 'TGFPAR'], loginValidityDays: 3 } };
  it('no recebido a segurança aparece travada, e desligar o assistente não a apaga', async () => {
    portal({ clientes: [{ ...recebido, features }, leitura] });
    const salvar = vi.spyOn(api, 'updateClient').mockResolvedValue(recebido);
    render(<Integracoes />);
    const u = userEvent.setup();
    expect(botoes(await linha(leitura.name))).toEqual([]);
    await u.click(within(await linha(recebido.name)).getByText('Configurar'));
    await u.click(screen.getByRole('tab', { name: 'Segurança' }));
    screen.getByText('Só o administrador muda a segurança deste cliente.');
    for (const campo of within(screen.getByRole('tabpanel')).getAllByRole('combobox')) expect(campo.matches(':disabled')).toBe(true);
    await u.click(screen.getByRole('tab', { name: 'Dados pessoais' }));
    for (const chave of screen.getAllByRole('switch')) expect(chave.matches(':disabled')).toBe(true);
    await u.click(screen.getByRole('tab', { name: 'WhatsApp' }));
    expect((screen.getByPlaceholderText(/TSIUSU/) as HTMLInputElement).disabled).toBe(true);
    await u.click(screen.getAllByRole('switch')[0]);
    await u.click(screen.getByText('Salvar'));
    await waitFor(() => expect(salvar).toHaveBeenCalled());
    const enviado = JSON.parse(JSON.stringify(salvar.mock.calls[0][1])).features;
    expect(enviado.whatsapp.enabled).toBe(false);
    // a mesma conta que o servidor faz para recusar
    expect(segurancaEfetiva(enviado)).toBe(segurancaEfetiva(features));
  });

  it('no próprio, a segurança muda', async () => {
    portal({ clientes: [{ ...meu, features } as never] });
    render(<Integracoes />);
    const u = userEvent.setup();
    await u.click(within(await linha(meu.name)).getByText('Configurar'));
    await u.click(screen.getByRole('tab', { name: 'Segurança' }));
    expect(screen.queryByText('Só o administrador muda a segurança deste cliente.')).toBeNull();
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
  it('cria só operador e leitor, e o menu não oferece o que o servidor recusa', async () => {
    portal({ usuarios: [
      pessoa('rui', 'leitor', { pode: { entrar: true, reativar: true } }),
      pessoa('eva', 'leitor', { pode: { entrar: false, reativar: true } }),
      pessoa('leo', 'leitor', { active: false, pode: { entrar: true, reativar: false } }),
    ] });
    render(<Users eu={ana} />);
    expect(await menu('rui')).toEqual(['Perfil e WhatsApp', 'Trocar senha', 'Redefinir 2FA', 'Desativar', 'Excluir usuário']);
    expect(await menu('eva')).toEqual(['Perfil e WhatsApp', 'Desativar']);
    expect(await menu('leo')).toEqual(['Perfil e WhatsApp', 'Trocar senha', 'Redefinir 2FA', 'Excluir usuário']);
    await userEvent.click(screen.getByText('Novo usuário', { selector: 'button, button *' }));
    expect(within(screen.getByRole('radiogroup', { name: 'Papel' })).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Leitor', 'Operador']);
  });

  it('dá acesso só aos clientes que cadastrou', async () => {
    portal({ usuarios: [pessoa('rui', 'leitor')], clientes: [meu, recebido, leitura] });
    render(<Users eu={ana} />);
    await userEvent.click(await screen.findByText('Acessos', { selector: 'button' }));
    expect(screen.getAllByRole('radiogroup').map((r) => r.getAttribute('aria-label'))).toEqual(['Acesso de rui a Empresa meu']);
  });

  it('salvar o perfil não mexe no superior que o gerente não vê, nem no telefone travado', async () => {
    portal({ usuarios: [pessoa('eva', 'leitor', { phone: '5562991230496', whatsappAllowed: true, reportsTo: null, pode: { entrar: false, reativar: true } })] });
    const salvar = vi.spyOn(api, 'setUserProfile').mockResolvedValue(pessoa('eva', 'leitor'));
    render(<Users eu={ana} />);
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Mais ações para eva' }));
    await u.click(screen.getByText('Perfil e WhatsApp'));
    expect((screen.getByPlaceholderText('(62) 99123-0496') as HTMLInputElement).disabled).toBe(true);
    await u.selectOptions(screen.getByLabelText('Cargo'), 'supervisor');
    await u.click(screen.getByText('Salvar perfil'));
    await waitFor(() => expect(salvar).toHaveBeenCalled());
    expect(JSON.parse(JSON.stringify(salvar.mock.calls[0][1]))).toEqual({ name: 'eva', cargo: 'supervisor' });
  });
});

describe('VPN e segurança', () => {
  it('testa, mas não cadastra, edita nem exclui; e não desconecta a que outra empresa usa', async () => {
    portal({ redes: [rede('minha', { podeDesconectar: true }), rede('dividida', { podeDesconectar: false })] });
    const testar = vi.spyOn(api, 'testVpn').mockResolvedValue({ ok: true, label: 'dividida', routes: [] } as never);
    const { unmount } = render(<VpnNetworks podeCadastrar={false} />);
    expect(botoes(await linha('minha'))).toEqual(['Testar', 'Desconectar']);
    expect(botoes(await linha('dividida'))).toEqual(['Testar']);
    expect(screen.queryByText('Adicionar rede VPN')).toBeNull();
    // na dividida o teste não reconecta: vai direto, sem o aviso de queda
    await userEvent.click(within(await linha('dividida')).getByText('Testar'));
    expect(testar).toHaveBeenCalledWith('dividida');
    unmount();
    render(<VpnNetworks podeCadastrar />);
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
