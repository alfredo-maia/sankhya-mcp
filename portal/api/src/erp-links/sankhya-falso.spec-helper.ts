/* Sankhya falso para testes (HTTP de verdade). Usado pelos specs de erp-links e wa-login. */
import { createServer, Server } from 'http';
import { randomBytes } from 'crypto';

export const SENHA = `certa-${randomBytes(6).toString('hex')}`;
export const SENHA_SVC = `svc-${randomBytes(6).toString('hex')}`;

/**
 * Sankhya falso, por HTTP de verdade (o serviço usa o fetch real). Só aceita a consulta a TSIUSU
 * pela sessão da conta de serviço, registra cada corpo recebido e as sessões abertas.
 */
interface UsuarioFalso { cod: number; senha: string; dtlim: string | null }
export function sankhyaFalso() {
  const usuarios: Record<string, UsuarioFalso> = {
    MARIA: { cod: 12, senha: SENHA, dtlim: null },
    VENCIDO: { cod: 11, senha: SENHA, dtlim: '2020-01-01 00:00:00.0' },
    FUTURO: { cod: 13, senha: SENHA, dtlim: '2099-12-31 00:00:00.0' },
    SERVICO: { cod: 99, senha: SENHA_SVC, dtlim: null },
    SUP: { cod: 0, senha: SENHA, dtlim: null },
  };
  const sessoes = new Map<string, string>(); // jsessionid → usuário
  const corpos: { servico: string; corpo: string }[] = [];
  const opcoes = { idusu: 'certo' as 'certo' | 'ausente' | 'errado' };
  const server: Server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const servico = url.searchParams.get('serviceName') ?? '';
      corpos.push({ servico, corpo: raw });
      const body = JSON.parse(raw || '{}');
      const json = (o: unknown) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
      const sess = url.searchParams.get('mgeSession') ?? '';
      if (servico === 'MobileLoginSP.login') {
        const nome = String(body?.requestBody?.NOMUSU?.$ ?? '').toUpperCase();
        const u = usuarios[nome];
        if (!u || u.senha !== body?.requestBody?.INTERNO?.$) {
          return json({ status: '0', statusMessage: Buffer.from('Usuário/Senha inválido.').toString('base64') });
        }
        const id = randomBytes(8).toString('hex');
        sessoes.set(id, nome);
        const cod = opcoes.idusu === 'errado' ? u.cod + 1 : u.cod;
        const rb: Record<string, unknown> = { jsessionid: { $: id } };
        if (opcoes.idusu !== 'ausente') rb.idusu = { $: Buffer.from(String(cod)).toString('base64') };
        return json({ status: '1', responseBody: rb });
      }
      if (servico === 'MobileLoginSP.logout') { sessoes.delete(sess); return json({ status: '1' }); }
      if (servico === 'DbExplorerSP.executeQuery') {
        if (sessoes.get(sess) !== 'SERVICO') return json({ status: '0', statusMessage: 'sem permissão' });
        const m = /UPPER\(NOMEUSU\) = '([A-Z0-9._@-]+)'$/.exec(body?.requestBody?.sql ?? '');
        if (!m) return json({ status: '0', statusMessage: 'SQL inesperado' });
        const u = usuarios[m[1]];
        return json({ status: '1', responseBody: { rows: u ? [[u.cod, m[1], u.dtlim]] : [] } });
      }
      res.statusCode = 404;
      res.end('nao');
    });
  });
  return { server, usuarios, sessoes, corpos, opcoes };
}

