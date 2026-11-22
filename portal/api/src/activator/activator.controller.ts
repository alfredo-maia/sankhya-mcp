import { Controller, Get, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ActivatorInfo, ActivatorService } from './activator.service';

// Serve o JAR do ativador (última versão) a partir do diretório montado no
// container — assim o download sai do próprio portal, sem depender do GitHub.
// Exige login (qualquer papel), igual aos treinamentos.
@Controller('activator')
@UseGuards(JwtAuthGuard)
export class ActivatorController {
  constructor(private readonly svc: ActivatorService) {}

  @Get('info')
  info(): ActivatorInfo {
    return this.svc.info();
  }

  @Get('download')
  download(@Res() res: Response): void {
    const { stream, fileName, size } = this.svc.jarFile();
    res.setHeader('Content-Type', 'application/java-archive');
    res.setHeader('Content-Length', String(size));
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    stream.on('error', () => {
      if (!res.headersSent) res.status(404).end();
      else res.end();
    });
    stream.pipe(res);
  }
}
