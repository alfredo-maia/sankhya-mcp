import { Pessoa, Portal } from './gerente-apoio';

/** AC-05 da #206: a segurança do cliente liberado pelo administrador é do administrador. */
describe('gerente: configurações de segurança', () => {
  let p: Portal; let ana: Pessoa; let recebido: string;
  const seguranca = {
    sessionHours: 4, oauthOnly: true, centralCertificacao: 'aplicar', dadosPessoais: 'observar', mascararDados: true, bloquearSensiveis: true,
  };
  const whatsapp = { enabled: true, blockedTables: ['TSIUSU', 'TGFFIN'], loginValidityDays: 2 };
  beforeAll(async () => {
    p = await Portal.subir();
    ana = await p.pessoa('gerente');
    recebido = await p.cliente(p.admin);
    expect((await p.admin.pedir('PATCH', `/clients/${recebido}`, { features: { security: seguranca, whatsapp } })).status).toBe(200);
    await p.conceder(p.admin, ana.id, recebido, 'write');
  }, 60000);
  afterAll(() => p.descer());
  const mudar = (features: unknown, id = recebido, de = ana) => de.pedir('PATCH', `/clients/${id}`, { features });
  const atual = async (id = recebido) => (await p.admin.pedir('GET', `/clients/${id}`)).body;
  const formasDeAfrouxar = (): unknown[] => [
    null, // apaga tudo
    { security: null, whatsapp },
    { security: {}, whatsapp },
    { security: { ...seguranca, sessionHours: 24 }, whatsapp },
    { security: { ...seguranca, oauthOnly: false }, whatsapp },
    { security: { ...seguranca, erpPermissions: false }, whatsapp },
    { security: { ...seguranca, centralCertificacao: 'desligada' }, whatsapp },
    { security: { ...seguranca, dadosPessoais: 'desligada' }, whatsapp },
    { security: { ...seguranca, mascararDados: false }, whatsapp },
    { security: { ...seguranca, bloquearSensiveis: false }, whatsapp },
    { security: seguranca }, // omitir o WhatsApp volta as tabelas ao padrão
    { security: seguranca, whatsapp: null },
    { security: seguranca, whatsapp: { ...whatsapp, blockedTables: [] } },
    { security: seguranca, whatsapp: { ...whatsapp, blockedTables: ['TSIUSU'] } },
    { security: seguranca, whatsapp: { ...whatsapp, loginValidityDays: 90 } },
  ];

  it('no cliente recebido, nenhuma forma de mudar passa, e nada é gravado', async () => {
    const antes = await atual();
    for (const f of formasDeAfrouxar()) {
      const r = await mudar(f);
      expect([f, r.status]).toEqual([f, 403]);
      expect(r.body.message).toBe('só o administrador muda a segurança deste cliente');
    }
    expect(await atual()).toEqual(antes);
  });

  it('o resto das funções continua editável, com a segurança reenviada igual', async () => {
    const tabelas = [...whatsapp.blockedTables].reverse(); // a ordem não importa
    const r = await mudar({ security: seguranca, whatsapp: { ...whatsapp, blockedTables: tabelas, maxPerDay: 10, graficos: true }, memory: { enabled: true } });
    expect(r.status).toBe(200);
    const f = (await atual()).features;
    expect([f.memory.enabled, f.whatsapp.maxPerDay, f.security.mascararDados]).toEqual([true, 10, true]);
    expect((await ana.pedir('PATCH', `/clients/${recebido}`, { name: 'Outro nome' })).status).toBe(200);
  });

  it('também não muda onde o administrador deixou o padrão', async () => {
    const id = await p.cliente(p.admin);
    await p.conceder(p.admin, ana.id, id, 'write');
    expect((await mudar({ security: { erpPermissions: false } }, id)).status).toBe(403);
    expect((await mudar({ whatsapp: { enabled: true, blockedTables: [] } }, id)).status).toBe(403);
    expect((await mudar({ security: { oauthOnly: false, erpPermissions: true }, whatsapp: { enabled: true } }, id)).status).toBe(200);
  });

  it('no cliente que ele cadastrou, muda; e o administrador muda em qualquer um', async () => {
    const meu = await p.cliente(ana);
    for (const [id, de] of [[meu, ana], [recebido, p.admin]] as const) {
      expect((await mudar({ security: { erpPermissions: false } }, id, de)).status).toBe(200);
      expect((await atual(id)).features.security.erpPermissions).toBe(false);
    }
  });
});
