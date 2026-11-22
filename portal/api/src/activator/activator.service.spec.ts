import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// DIR é lido no carregamento do módulo → define a env antes de requerer o serviço.
const dir = mkdtempSync(join(tmpdir(), 'activator-'));
process.env.PORTAL_ACTIVATOR_DIR = dir;
for (const v of ['1.1.0', '1.3.0', '1.2.0']) {
  const vd = join(dir, v);
  mkdirSync(vd);
  writeFileSync(join(vd, `dm-mcp-module-activator-${v}.jar`), Buffer.from(`JAR-${v}`));
}
writeFileSync(
  join(dir, '1.3.0', 'dm-mcp-module-activator-1.3.0.jar.sha256'),
  `${'a'.repeat(64)}  dm-mcp-module-activator-1.3.0.jar\n`,
);
mkdirSync(join(dir, 'README')); // pasta não-semver deve ser ignorada

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ActivatorService } = require('./activator.service');

describe('ActivatorService', () => {
  it('escolhe a maior versão (semver) e lê o checksum', () => {
    const svc = new ActivatorService();
    const info = svc.info();
    expect(info.version).toBe('1.3.0');
    expect(info.fileName).toBe('dm-mcp-module-activator-1.3.0.jar');
    expect(info.sha256).toBe('a'.repeat(64));
    expect(info.bytes).toBeGreaterThan(0);
    expect(svc.jarFile().fileName).toBe('dm-mcp-module-activator-1.3.0.jar');
  });
});
