import { Portal } from './gerente-apoio';

/** AC-02 da #213: o gerente muda a segurança de qualquer cliente que não é especial. */
it('gerente muda a segurança do cliente do administrador, e do especial não', async () => {
  const p = await Portal.subir();
  try {
    const ana = await p.pessoa('gerente');
    const id = await p.cliente(p.admin);
    const mudar = (sessionHours: number) => ana.pedir('PATCH', `/clients/${id}`, { features: { security: { sessionHours, mascararDados: true } } });
    const atual = async () => (await p.admin.pedir('GET', `/clients/${id}`)).body.features.security;
    expect((await mudar(4)).status).toBe(200);
    expect(await atual()).toMatchObject({ sessionHours: 4, mascararDados: true });
    await p.marcar(id);
    expect((await mudar(9)).status).toBe(404);
    expect((await atual()).sessionHours).toBe(4);
  } finally {
    await p.descer();
  }
}, 60000);
