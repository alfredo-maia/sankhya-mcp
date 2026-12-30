// Apoio dos testes do perfil gerente: o portal inteiro no ar (rotas, guardas e validação reais).
import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { randomBytes } from 'crypto';
import { mkdtempSync, rmSync } from 'fs';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import { AuthService } from '../auth/auth.service';
import { ErpLinksService } from '../erp-links/erp-links.service';
import { StoreService } from '../store/store.service';
import { Role } from '../users/user.types';
import { UsersService } from '../users/users.service';

// Cada teste faz dezenas de pedidos ao portal: com a máquina ocupada, passa dos 5 s do Jest e ainda atrapalha o seguinte.
jest.setTimeout(60_000);

export const SENHA_ERP = 'senha-guardada-ficticia';
export interface Resposta { status: number; body: any; texto: string; destino?: string | null }
export type Pessoa = { id: string; pedir: (metodo: string, rota: string, corpo?: unknown) => Promise<Resposta> };

export class Portal {
  recebido: string[] = [];
  private n = 0;
  private constructor(
    private readonly app: INestApplication,
    private readonly dir: string,
    private readonly url: string,
    private readonly erp: Server,
    readonly admin: Pessoa,
  ) {}

  static async subir(): Promise<Portal> {
    const dir = mkdtempSync(join(tmpdir(), 'gerente-'));
    delete process.env.PORTAL_DATABASE_URL;
    Object.assign(process.env, {
      PORTAL_DATA_DIR: dir, PORTAL_MASTER_KEY: randomBytes(32).toString('base64'),
      PORTAL_JWT_SECRET: randomBytes(32).toString('hex'), PORTAL_INTERNAL_KEY: randomBytes(16).toString('hex'),
      PORTAL_ENDERECOS_LIBERADOS: '127.0.0.1,localhost', // o Sankhya falso roda nesta máquina
      PORTAL_ADMIN_USER: 'chefe', PORTAL_ADMIN_PASSWORD: 'senha-do-chefe-1',
    });
    const { AppModule } = await import('../app.module');
    const app = await NestFactory.create(AppModule, { logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    let portal: Portal;
    // Sankhya falso: guarda tudo o que recebe (é onde uma senha vazaria)
    const erp = createServer(async (req, res) => {
      let corpo = '';
      for await (const c of req) corpo += c;
      portal.recebido.push(`${req.headers.host} ${req.url} ${corpo}`);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ status: '0', statusMessage: 'recusado' }));
    });
    await new Promise<void>((r) => erp.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    const chefe = (await app.get(UsersService).findByUsername('chefe'))!;
    portal = new Portal(app, dir, url, erp, await Portal.entrar(app, url, chefe.id));
    return portal;
  }

  async descer(): Promise<void> {
    this.erp.closeAllConnections();
    this.erp.close();
    await this.app.close();
    rmSync(this.dir, { recursive: true, force: true });
  }

  get urlErp(): string { return `http://127.0.0.1:${(this.erp.address() as AddressInfo).port}`; }
  /** Todas as rotas registradas no portal: "GET /clients/:id". */
  get rotas(): string[] {
    const http = this.app.getHttpAdapter().getInstance();
    const pilha: any[] = (http._router ?? http.router).stack;
    return pilha.filter((c) => c.route).flatMap((c) => Object.keys(c.route.methods).map((m) => `${m.toUpperCase()} ${c.route.path}`)).sort();
  }

  get store(): StoreService { return this.app.get(StoreService); }
  get users(): UsersService { return this.app.get(UsersService); }
  get vinculos(): ErpLinksService { return this.app.get(ErpLinksService, { strict: false }); }

  private static async entrar(app: INestApplication, url: string, id: string): Promise<Pessoa> {
    const user = (await app.get(UsersService).findById(id))!;
    const { accessToken } = await (app.get(AuthService) as any).issue(user);
    return {
      id,
      async pedir(metodo, rota, corpo) {
        const r = await fetch(url + rota, {
          method: metodo,
          redirect: 'manual',
          headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
          body: corpo === undefined ? undefined : JSON.stringify(corpo),
        });
        const texto = await r.text();
        let body: any = null;
        try { body = JSON.parse(texto); } catch { /* sem corpo */ }
        return { status: r.status, body, texto, destino: r.headers.get('location') };
      },
    };
  }

  /** A versão do cliente que a pessoa vê ao abrir a tela. */
  async versao(quem: Pessoa, id: string): Promise<string> { return (await quem.pedir('GET', `/clients/${id}`)).body?.updatedAt ?? 'fora-do-alcance'; }
  /** Abre e salva, como a tela faz. */
  async editar(quem: Pessoa, id: string, corpo: object): Promise<Resposta> {
    return quem.pedir('PATCH', `/clients/${id}`, { ...corpo, versao: await this.versao(quem, id) });
  }

  /** Rota interna, chamada pelo MCP. */
  async interno(rota: string, corpo: unknown): Promise<Resposta> {
    const r = await fetch(this.url + rota, {
      method: 'POST',
      headers: { 'x-internal-key': process.env.PORTAL_INTERNAL_KEY!, 'content-type': 'application/json' },
      body: JSON.stringify(corpo),
    });
    const texto = await r.text();
    return { status: r.status, body: JSON.parse(texto), texto };
  }

  async internoGet(rota: string): Promise<Resposta> {
    const r = await fetch(this.url + rota, { headers: { 'x-internal-key': process.env.PORTAL_INTERNAL_KEY! } });
    const texto = await r.text();
    return { status: r.status, body: JSON.parse(texto), texto };
  }

  /** Direto no serviço: o portal só aceita cadastrar gerente na última entrega. */
  async pessoa(role: Role): Promise<Pessoa> {
    const u = await this.users.create({ username: `${role}-${++this.n}`, role, password: 'senha-ficticia-1' } as any, this.admin.id); // como na vida real: um Master cadastra
    return Portal.entrar(this.app, this.url, u.id);
  }
  /** A resposta que o login devolve à tela. */
  async login(id: string): Promise<any> { return (this.app.get(AuthService) as any).issue(await this.users.findById(id)); }
  entrarComo(id: string): Promise<Pessoa> { return Portal.entrar(this.app, this.url, id); }

  novoCliente(extra: object = {}) {
    return { name: `Empresa ${++this.n}`, environment: 'Homologação', apiType: 'legacy', baseUrl: 'http://127.0.0.1:9', erpUser: 'SERVICO', erpPassword: SENHA_ERP, ...extra };
  }
  novoUsuario(extra: object = {}) {
    return { username: `pessoa-${++this.n}`, name: 'Pessoa', role: 'leitor', password: 'senha-ficticia-1', ...extra };
  }
  async cliente(de: Pessoa, extra: object = {}): Promise<string> { return this.criado(await de.pedir('POST', '/clients', this.novoCliente(extra))); }
  async usuario(de: Pessoa, extra: object = {}): Promise<string> { return this.criado(await de.pedir('POST', '/users', this.novoUsuario(extra))); }
  async conceder(de: Pessoa, userId: string, clientId: string, access = 'read'): Promise<string> { return this.criado(await de.pedir('POST', '/grants', { userId, clientId, access })); }
  /** O administrador marca (ou desmarca) o cliente especial. */
  async marcar(clientId: string, especial = true): Promise<void> {
    const r = await this.admin.pedir('PATCH', `/clients/${clientId}`, { especial });
    if (r.status !== 200) throw new Error(`esperava marcar: ${r.status} ${r.texto}`);
  }
  private criado(r: Resposta): string {
    if (r.status !== 201) throw new Error(`esperava criar: ${r.status} ${r.texto}`);
    return r.body.id;
  }
}
