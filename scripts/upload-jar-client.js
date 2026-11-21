// Run in the client's runtime: binary data never passes through model output.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { MAX_JAR_BYTES } from '../core/upload-limits.js';

async function main() {
    const { values: v } = parseArgs({ options: {
        file: { type: 'string' }, profile: { type: 'string' },
        'cod-jar': { type: 'string' }, 'cod-modulo': { type: 'string' },
        sha256: { type: 'string' }, confirm: { type: 'boolean', default: false },
        classes: { type: 'string', multiple: true },
        help: { type: 'boolean', default: false }
    } });
    if (v.help) {
        console.log('node scripts/upload-jar-client.js --file <jar> --profile <perfil MCP> --cod-jar <id> --cod-modulo <id> --sha256 <hash revisado de 64 hex> [--classes br.exemplo.Botao,br.exemplo.Evento] [--confirm]\n--classes é obrigatório para ativação gerenciada; aceita lista separada por vírgulas ou opções repetidas. Sem --confirm: somente dry-run. Usa o Environment SNK_* do agente; não imprime base64 nem credenciais.');
        return;
    }
    if (!v.file || !v.profile || !/^[a-f0-9]{64}$/i.test(v.sha256 || '')) throw new Error('Informe --file, --profile e --sha256 completo revisado.');
    const codJar = Number(v['cod-jar']);
    const codModulo = Number(v['cod-modulo']);
    if (![codJar, codModulo].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error('Informe IDs inteiros positivos.');
    const classesEsperadas = v.classes?.flatMap(value => value.split(',').map(name => name.trim()));
    if (classesEsperadas && (classesEsperadas.length < 1 || classesEsperadas.length > 30
        || classesEsperadas.some(name => !/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(name)))) {
        throw new Error('--classes deve conter de 1 a 30 nomes completos de classes Java revisadas. Nenhuma chamada enviada.');
    }
    const bytes = readFileSync(v.file);
    if (!bytes.length || bytes.length > MAX_JAR_BYTES || !/\.jar$/i.test(v.file)) throw new Error('Esperado arquivo .jar não vazio de até 25 MiB.');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (sha256 !== v.sha256.toLowerCase()) throw new Error('SHA-256 diverge do hash revisado. Nenhuma chamada enviada.');
    const prefix = 'SNK_' + v.profile.replace(/^sankhya-/, '').toUpperCase().replace(/-/g, '_');
    const env = process.env;
    for (const key of ['SNK_GATEWAY_URL', 'SNK_GATEWAY_TOKEN', 'SNK_AGENT_ID', prefix + '_URL', prefix + '_USER', prefix + '_PASS']) {
        if (!env[key]) throw new Error(`Environment obrigatório ausente: ${key}`);
    }
    if (v.confirm && env.SNK_ALLOW_WRITE !== 'true') throw new Error('Environment não autoriza escrita (SNK_ALLOW_WRITE).');
    const url = new URL(env.SNK_GATEWAY_URL);
    url.searchParams.set('profile', v.profile);
    const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers: {
        Authorization: 'Bearer ' + env.SNK_GATEWAY_TOKEN,
        'X-Sankhya-Agent': env.SNK_AGENT_ID,
        'X-Sankhya-Url': env[prefix + '_URL'],
        'X-Sankhya-User': env[prefix + '_USER'],
        'X-Sankhya-Password': Buffer.from(env[prefix + '_PASS']).toString('base64'),
        'X-Sankhya-Allow-Write': env.SNK_ALLOW_WRITE || 'false'
    } } });
    const client = new Client({ name: 'sankhya-jar-file-client', version: '1.0.0' });
    try {
        await client.connect(transport);
        const result = await client.callTool({ name: 'mge_modulo_upload_jar', arguments: {
            conteudoBase64: bytes.toString('base64'), nomeArquivo: path.basename(v.file),
            codJar, codModulo, sha256Esperado: v.sha256, confirm: v.confirm,
            ...(classesEsperadas !== undefined ? { classesEsperadas } : {})
        } }, undefined, { timeout: 120000 });
        for (const item of result.content || []) if (item.type === 'text') console.log(item.text);
        if (result.isError) process.exitCode = 1;
    } finally { await client.close(); }
}

main().catch(() => {
    // SDK/fetch errors may include request headers: don't dump transport objects.
    console.error('Falha no cliente de upload. Confira argumentos, hash revisado, Environment e conectividade. Se houve escrita, consulte o ERP antes de repetir.');
    process.exitCode = 1;
});
