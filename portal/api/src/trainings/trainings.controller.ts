import { Controller, Get, Param, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { createReadStream } from 'node:fs';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TrainingsService } from './trainings.service';

// Treinamentos: catálogo + streaming de vídeo, SÓ para usuários logados
// (qualquer papel). Os .mp4 nunca são servidos como estático público.
@Controller('trainings')
@UseGuards(JwtAuthGuard)
export class TrainingsController {
  constructor(private readonly trainings: TrainingsService) {}

  @Get('manifest')
  manifest() {
    return this.trainings.getManifest();
  }

  @Get('media/:file')
  media(@Param('file') file: string, @Req() req: Request, @Res() res: Response): void {
    const { path, size } = this.trainings.resolveMedia(file);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=3600');

    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m && m[1] ? parseInt(m[1], 10) : 0;
      let end = m && m[2] ? parseInt(m[2], 10) : size - 1;
      if (Number.isNaN(start) || start < 0) start = 0;
      if (Number.isNaN(end) || end >= size) end = size - 1;
      if (start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${size}`);
        res.end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
      res.setHeader('Content-Length', String(end - start + 1));
      createReadStream(path, { start, end }).pipe(res);
    } else {
      res.setHeader('Content-Length', String(size));
      createReadStream(path).pipe(res);
    }
  }
}
