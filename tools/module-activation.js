import { activationConfig, registrationConfig, invalidationConfig, activatorStatus, deploymentState, finishDeployment, invokeActivator, rollbackDeployment, summary, listDeployments, validateClasses } from '../core/module-activation.js';
import { invalidateCluster } from '../core/cluster-invalidate.js';
import { errorResult, jsonResult, runGuardedWrite } from '../core/http.js';
import { safeDmexeError } from '../core/dmexe.js';

const deploymentId = { type: 'string', description: 'UUID retornado pelo upload gerenciado; pertence ao cliente e URL atuais.' };
const confirm = { type: 'boolean', description: 'true para executar. Sem confirm, somente dry-run.' };
const result = data => ({ ...jsonResult(data), ...(data.sucessoParcial ? { isError: true } : {}) });
async function configured(kind = 'activation') {
    const config = await (kind === 'registration' ? registrationConfig() : kind === 'invalidation' ? invalidationConfig() : activationConfig());
    if (!config && kind === 'registration') throw new Error('Cadastre URL, actionId, activatorModuleId e masterEntity deste perfil para registrar/descobrir os nós. REGISTER não exige enabled=true nem expectedNodes preenchido.');
    if (!config && kind === 'invalidation') throw new Error('Ativador não habilitado para este perfil/ambiente. Habilite o cadastro (enabled=true) para invalidar o cache; a lista de nós não é exigida para o broadcast. Consulte mge_modulo_status_ativador.');
    if (!config) throw new Error('Sem configuração local de ativador habilitada para este perfil/ambiente. Consulte mge_modulo_status_ativador. O botão/JAR pode já estar instalado no ERP.');
    return config;
}
function tool(name, description, properties, required, execute, read = false, configKind = name === 'mge_modulo_registrar_ativador' ? 'registration' : 'activation') {
    return { definition: { name, description, inputSchema: { type: 'object', properties: read ? properties : { ...properties, confirm }, required } },
        handler: async (args = {}) => {
            try {
                if (required.some(k => args[k] == null)) return errorResult('Informe os parâmetros obrigatórios.');
                const run = async () => execute(await configured(configKind), args);
                return read ? await run() : await runGuardedWrite({ args, toolName: name,
                    requestBody: { operacao: name, deploymentId: args.deploymentId,
                        semReenviarJar: ['mge_modulo_ativar_jar', 'mge_modulo_registrar_ativador', 'mge_modulo_invalidar_cache'].includes(name) }, execute: run });
            } catch (e) { return errorResult(`Ativador: ${safeDmexeError(e.message)}. Nenhum login ou upload será repetido automaticamente.`); }
        } };
}

export default [
    {
        definition: { name: 'mge_modulo_status_ativador',
            description: 'Consulta somente a configuração do ativador selecionada pelo perfil e URL desta sessão (cadastro do portal ou arquivo local). Informa botão, módulo, topologia, erro de configuração e o próximo passo, inclusive cadastro ausente, desabilitado ou sem nós. Não chama o ERP, não registra nós nem confirma instalação do JAR.',
            inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
        handler: async () => {
            try { return jsonResult(await activatorStatus()); }
            catch (e) { return errorResult(`Configuração do ativador: ${safeDmexeError(e.message)}`); }
        }
    },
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
    tool('mge_modulo_registrar_ativador', 'Registra o processador no nó atendente e descobre a topologia completa do cluster. É o passo certo quando o upload ou o status diz que faltam os nós esperados. Permite cadastro desabilitado e expectedNodes vazio, mas exige perfil/URL e IDs válidos. Na sessão do portal grava os nós descobertos no cadastro do cliente (reconecte depois). Não habilita ativação automaticamente. No cluster, o processador só fica ativo no nó que atendeu: registre CADA nó por acesso direto após instalação/reinício. Não grava JAR/eventos. Dry-run por padrão.',
        {}, [], async config => jsonResult(await invokeActivator(config, 'REGISTER'))),
    tool('mge_modulo_invalidar_cache', 'Invalida o cache do módulo Java SOMENTE no nó que atender esta chamada (o balanceador costuma mandar sempre para o mesmo nó). Confere SHA-256, invalida, recarrega do BLOB e verifica a classe nova — operação LOCAL e confirmada naquele nó. Use em nó único (RM) ou como peça de diagnóstico; para cobrir TODOS os nós de um cluster use mge_modulo_invalidar_cluster. Não dispara broadcast por padrão. Não grava JAR. ESCRITA NO ERP (altera cache em runtime); dry-run por padrão.',
        { codModulo: { type: 'integer', minimum: 1, description: 'Módulo alvo cujo cache será invalidado.' },
          codJar: { type: 'integer', minimum: 1, description: 'CODJAR do artefato gravado, para conferir o BLOB no nó atendente.' },
          sha256Esperado: { type: 'string', description: 'SHA-256 do JAR gravado; conferido no nó atendente.' },
          classesEsperadas: { type: 'array', minItems: 1, maxItems: 30, items: { type: 'string' }, description: 'Classes do JAR novo que devem carregar no nó atendente.' } },
        ['codModulo', 'codJar', 'sha256Esperado', 'classesEsperadas'],
        async (config, args) => {
            const out = await invokeActivator(config, 'INVALIDATE', { codModulo: args.codModulo, codJar: args.codJar,
                sha256: String(args.sha256Esperado || '').toLowerCase(), classes: validateClasses(args.classesEsperadas) });
            const sucessoParcial = out.localVerified !== true;
            return { ...jsonResult({ ...out, sucessoParcial,
                orientacao: sucessoParcial
                    ? 'Nó atendente não confirmou a classe nova. Confira localNode e repita (idempotente).'
                    : 'Cache invalidado e classe nova verificada NO NÓ ATENDENTE. Para os demais nós do cluster, use mge_modulo_invalidar_cluster.' }),
                ...(sucessoParcial ? { isError: true } : {}) };
        }, false, 'invalidation'),
    tool('mge_modulo_invalidar_cluster', 'SOLUÇÃO DEFINITIVA de invalidação em cluster: invalida o cache do módulo em CADA nó por chamada DIRETA ao IP do nó (contornando o balanceador). Cada nó faz uma operação LOCAL e confirmada (confere SHA-256, invalida, recarrega do BLOB e verifica a classe) — sem depender do broadcast best-effort nem de processador registrado por nó. Devolve confirmação por nó (porNo) e completo=true só quando TODOS confirmam; é idempotente, pode repetir. Exige expectedNodes preenchido (a lista de nós) e que o servidor MCP alcance os IPs/hosts dos nós. Use depois de gravar o JAR. Não grava JAR. ESCRITA NO ERP (altera cache em runtime); dry-run por padrão.',
        { codModulo: { type: 'integer', minimum: 1, description: 'Módulo alvo cujo cache será invalidado em todos os nós.' },
          codJar: { type: 'integer', minimum: 1, description: 'CODJAR do artefato gravado, conferido em cada nó.' },
          sha256Esperado: { type: 'string', description: 'SHA-256 do JAR gravado; conferido em cada nó.' },
          classesEsperadas: { type: 'array', minItems: 1, maxItems: 30, items: { type: 'string' }, description: 'Classes do JAR novo que devem carregar em cada nó.' } },
        ['codModulo', 'codJar', 'sha256Esperado', 'classesEsperadas'],
        async (config, args) => {
            const r = await invalidateCluster(config, args);
            return { ...jsonResult(r), ...(r.sucessoParcial ? { isError: true } : {}) };
        }),
    tool('mge_modulo_invalidar_cluster_interno', 'Invalidação em cluster SEM VPN: chama UMA vez o ativador pela URL pública; o próprio ERP (nó atendente) faz o fan-out interno na LAN — invalida localmente e, para cada outro nó, faz login + INVALIDATE por dentro, devolvendo confirmação por nó (perNode) e completo=true só com todos. O servidor MCP NÃO precisa alcançar os IPs dos nós. Requer o ativador 1.5.0+ instalado e a credencial de serviço nos nós via -Ddm.mcp.nodeauth.user/pass (NÃO lê senha do ERP). Idempotente. Não grava JAR. ESCRITA NO ERP (altera cache em runtime); dry-run por padrão.',
        { codModulo: { type: 'integer', minimum: 1, description: 'Módulo alvo cujo cache será invalidado em todos os nós.' },
          codJar: { type: 'integer', minimum: 1, description: 'CODJAR do artefato gravado, conferido em cada nó.' },
          sha256Esperado: { type: 'string', description: 'SHA-256 do JAR gravado; conferido em cada nó.' },
          classesEsperadas: { type: 'array', minItems: 1, maxItems: 30, items: { type: 'string' }, description: 'Classes do JAR novo que devem carregar em cada nó.' } },
        ['codModulo', 'codJar', 'sha256Esperado', 'classesEsperadas'],
        async (config, args) => {
            const out = await invokeActivator(config, 'INVALIDATE_CLUSTER', { codModulo: args.codModulo, codJar: args.codJar,
                sha256: String(args.sha256Esperado || '').toLowerCase(), classes: validateClasses(args.classesEsperadas) });
            const sucessoParcial = out.completo !== true;
            return { ...jsonResult({ ...out, sucessoParcial,
                orientacao: sucessoParcial
                    ? 'Nem todos os nós confirmaram. Veja perNode/errors e repita (idempotente). Se faltou credencial, configure -Ddm.mcp.nodeauth.* nos nós.'
                    : 'Todos os nós do cluster invalidaram e verificaram a classe nova, por fan-out interno (sem VPN).' }),
                ...(sucessoParcial ? { isError: true } : {}) };
        }, false, 'invalidation')
];
