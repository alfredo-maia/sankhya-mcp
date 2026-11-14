import { activationConfig, deploymentState, finishDeployment, invokeActivator, rollbackDeployment, summary, listDeployments } from '../core/module-activation.js';
import { errorResult, jsonResult, runGuardedWrite } from '../core/http.js';
import { safeDmexeError } from '../core/dmexe.js';

const deploymentId = { type: 'string', description: 'UUID retornado pelo upload gerenciado; pertence ao cliente e URL atuais.' };
const confirm = { type: 'boolean', description: 'true para executar. Sem confirm, somente dry-run.' };
const result = data => ({ ...jsonResult(data), ...(data.sucessoParcial ? { isError: true } : {}) });
async function configured() {
    const config = await activationConfig();
    if (!config) throw new Error('Ativador não configurado para este ambiente. Instale o pacote Java e configure module-activation.config.json.');
    return config;
}
function tool(name, description, properties, required, execute, read = false) {
    return { definition: { name, description, inputSchema: { type: 'object', properties: read ? properties : { ...properties, confirm }, required } },
        handler: async (args = {}) => {
            try {
                if (required.some(k => args[k] == null)) return errorResult('Informe os parâmetros obrigatórios.');
                const run = async () => execute(await configured(), args);
                return read ? await run() : await runGuardedWrite({ args, toolName: name,
                    requestBody: { operacao: name, deploymentId: args.deploymentId, semReenviarJar: name.includes('ativar_jar') }, execute: run });
            } catch (e) { return errorResult(`Ativador: ${safeDmexeError(e.message)}. Nenhum login ou upload será repetido automaticamente.`); }
        } };
}

export default [
    tool('mge_modulo_listar_deploys', 'Lista registros LOCAIS recentes deste cliente/URL. Use se o cliente MCP perdeu a resposta antes de receber deploymentId; localize por codModulo/codJar e SHA-256, sem reenviar o JAR. Não consulta o ERP nem retorna os bytes dos backups.',
        { codModulo: { type: 'integer', minimum: 1 }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, [],
        async (config, args) => jsonResult({ deployments: await listDeployments(config, args.codModulo, args.limit ?? 20) }), true),
    tool('mge_modulo_status_deploy', 'Consulta o estado LOCAL durável de um upload gerenciado (backup, checksum e confirmação por nó). Não consulta o ERP nem prova que o estado atual do ERP continua igual.',
        { deploymentId }, ['deploymentId'], async (config, args) => jsonResult(summary(await deploymentState(config, args.deploymentId))), true),
    tool('mge_modulo_ativar_jar', 'Confere SHA-256 do BLOB já gravado e retoma SOMENTE ativação/cache e reinício das entidades. Nunca reenvia o JAR. Exige ativador instalado e todas as confirmações esperadas no cluster. Dry-run por padrão.',
        { deploymentId }, ['deploymentId'], async (config, args) => result(await finishDeployment(config, await deploymentState(config, args.deploymentId)))),
    tool('mge_modulo_reverter_jar', 'Restaura o JAR anterior do backup privado deste deployment e ativa a versão restaurada. Bloqueia se outra versão substituiu o artefato no banco. Não remove JAR novo sem versão anterior. ESCRITA NO ERP; dry-run por padrão.',
        { deploymentId, classesEsperadas: { type: 'array', minItems: 1, maxItems: 30, items: { type: 'string' }, description: 'Classes existentes no JAR ANTERIOR, para verificar a versão restaurada.' } }, ['deploymentId', 'classesEsperadas'],
        async (config, args) => result(await rollbackDeployment(config, await deploymentState(config, args.deploymentId), args.classesEsperadas))),
    tool('mge_modulo_registrar_ativador', 'Registra o processador de ativação no nó que atender esta chamada e informa identidade/topologia. No cluster deve ser executado em CADA nó, usando acesso direto, após instalação e após reinício do ERP. Uma chamada pelo balanceador não registra todos os nós. Não altera JARs. Dry-run por padrão.',
        {}, [], async config => jsonResult(await invokeActivator(config, 'REGISTER')))
];
