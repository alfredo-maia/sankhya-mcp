import { Injectable, NotFoundException } from '@nestjs/common';
import {
  createReadStream,
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type { ReadStream } from 'node:fs';

// Diretório (montado read-only no container) com uma subpasta por versão:
//   <DIR>/1.3.0/dm-mcp-module-activator-1.3.0.jar (+ .sha256)
const DIR = resolve(
  process.env.PORTAL_ACTIVATOR_DIR || join(process.cwd(), 'activator-artifacts'),
);
const SEMVER = /^\d+\.\d+\.\d+$/;

export interface ActivatorInfo {
  version: string;
  fileName: string;
  sha256: string | null;
  bytes: number;
}

@Injectable()
export class ActivatorService {
  /** Maior versão (semver) disponível no diretório. */
  private latest(): { version: string; dir: string } {
    let entries: string[] = [];
    try {
      entries = readdirSync(DIR);
    } catch {
      throw new NotFoundException('diretório do ativador indisponível no servidor');
    }
    const versions = entries
      .filter((n) => {
        try {
          return SEMVER.test(n) && statSync(join(DIR, n)).isDirectory();
        } catch {
          return false;
        }
      })
      .sort(cmpSemverDesc);
    if (!versions.length) {
      throw new NotFoundException('nenhuma versão do ativador disponível');
    }
    return { version: versions[0], dir: join(DIR, versions[0]) };
  }

  private jarPath(dir: string, version: string): string {
    const named = join(dir, `dm-mcp-module-activator-${version}.jar`);
    if (existsSync(named)) return named;
    const anyJar = readdirSync(dir).find((f) => f.endsWith('.jar'));
    if (!anyJar) throw new NotFoundException('JAR do ativador não encontrado');
    return join(dir, anyJar);
  }

  info(): ActivatorInfo {
    const { version, dir } = this.latest();
    const path = this.jarPath(dir, version);
    let sha256: string | null = null;
    try {
      const raw = readFileSync(`${path}.sha256`, 'utf8').trim().split(/\s+/)[0];
      if (/^[0-9a-f]{64}$/.test(raw)) sha256 = raw;
    } catch {
      /* sem checksum ao lado */
    }
    return { version, fileName: basename(path), sha256, bytes: statSync(path).size };
  }

  /** Dados para o streaming do download. */
  jarFile(): { stream: ReadStream; fileName: string; size: number } {
    const { version, dir } = this.latest();
    const path = this.jarPath(dir, version);
    return {
      stream: createReadStream(path),
      fileName: basename(path),
      size: statSync(path).size,
    };
  }
}

function cmpSemverDesc(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pb[i] - pa[i];
  }
  return 0;
}
