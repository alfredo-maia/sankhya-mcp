import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TrainingManifest } from './trainings.types';

// Pasta de mídia (volume do host). Contém os .mp4 e o manifest.json.
const MEDIA_DIR = resolve(process.env.PORTAL_MEDIA_DIR || join(process.cwd(), 'media'));
const SAFE_FILE = /^[a-zA-Z0-9._-]+\.mp4$/;

@Injectable()
export class TrainingsService {
  /** Lê o catálogo do manifest.json; se não existir, devolve vazio. */
  getManifest(): TrainingManifest {
    const p = join(MEDIA_DIR, 'manifest.json');
    if (!existsSync(p)) return { categories: [] };
    try {
      const raw = JSON.parse(readFileSync(p, 'utf8')) as TrainingManifest;
      return { categories: raw.categories ?? [], updatedAt: raw.updatedAt };
    } catch {
      return { categories: [] };
    }
  }

  /** Resolve o caminho de um .mp4 de forma segura (sem path traversal). */
  resolveMedia(file: string): { path: string; size: number } {
    if (!SAFE_FILE.test(file)) {
      throw new BadRequestException('nome de arquivo inválido');
    }
    const full = resolve(MEDIA_DIR, file);
    if (!full.startsWith(MEDIA_DIR + '/')) {
      throw new BadRequestException('caminho fora da pasta de mídia');
    }
    if (!existsSync(full)) throw new NotFoundException('vídeo não encontrado');
    return { path: full, size: statSync(full).size };
  }
}
