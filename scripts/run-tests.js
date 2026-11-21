#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const activationOnly = process.argv.includes('--activation');
if (process.argv.slice(2).some(arg => arg !== '--activation')) {
    console.error('Uso: node scripts/run-tests.js [--activation]');
    process.exit(1);
}
const reportDir = process.env.SANKHYA_TEST_REPORT_DIR
    ? path.resolve(process.env.SANKHYA_TEST_REPORT_DIR) : mkdtempSync(path.join(tmpdir(), 'sankhya-tests-'));
mkdirSync(reportDir, { recursive: true, mode: 0o700 });

// Os testes fornecem credenciais fictícias e simulam HTTP. Não herdar configuração
// de ERP, gateway ou cofre do terminal que iniciou a suíte.
const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => !/^(SANKHYA_|SNK_|INFISICAL_|TEST_ACTIVATION_)/.test(key)));
for (const [command, args] of [['java', ['-version']], ['python3', ['--version']]]) {
    const checked = spawnSync(command, args, { env, stdio: 'ignore' });
    if (checked.error || checked.status !== 0) {
        console.error(`Pré-requisito ausente: ${command}. Veja docs/testing.md.`);
        process.exit(1);
    }
}
const files = activationOnly ? ['module-activation.test.js']
    : readdirSync(path.join(root, 'tests')).filter(name => name.endsWith('.test.js')).sort();
const cases = files.map(file => ({ name: file, file, env: {} }));
for (const [name, extra] of [
    ['activation-oracle-single', { TEST_ACTIVATION_TARGET: 'RM' }],
    ['activation-sqlserver-cluster', { TEST_ACTIVATION_DB: 'sqlserver' }],
    ['activation-sqlserver-single', { TEST_ACTIVATION_DB: 'sqlserver', TEST_ACTIVATION_TARGET: 'RM' }],
]) cases.push({ name, file: 'module-activation.test.js', env: extra });

console.log(`Executando ${cases.length} cenários com ERP simulado. Logs: ${reportDir}`);
const results = [];
for (const test of cases) {
    const logfile = path.join(reportDir, `${test.name}.log`);
    const fd = openSync(logfile, 'w', 0o600);
    console.log(`Executando ${test.name}...`);
    const started = Date.now();
    const code = await new Promise(resolve => {
        const child = spawn(process.execPath, [path.join(root, 'tests', test.file)],
            { cwd: root, env: { ...env, ...test.env }, stdio: ['ignore', fd, fd] });
        child.once('error', error => { console.error(error.message); resolve(1); });
        child.once('exit', (status, signal) => resolve(signal || status === null ? 1 : status));
    });
    closeSync(fd);
    results.push({ test: test.name, exitCode: code, durationMs: Date.now() - started });
    writeFileSync(path.join(reportDir, 'results.json'), JSON.stringify(results, null, 2) + '\n', { mode: 0o600 });
    if (code !== 0) {
        console.error(`FALHOU: ${test.name}\n${readFileSync(logfile, 'utf8').slice(-12000)}`);
        process.exit(1);
    }
    console.log(`PASSOU: ${test.name}`);
}
console.log(`${results.length} cenários aprovados. Nenhuma gravação em ERP real.`);
