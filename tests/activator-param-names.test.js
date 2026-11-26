// Regressão: nenhum parâmetro enviado ao botão do ativador pode começar com "MASTER_".
// O ServerSideAction do Sankhya trata nomes MASTER_* como campos do registro mestre e tenta
// carregá-lo pela PK antes de chamar a ação, falhando com
// "Elemento de um EntityPrimaryKey não pode ser nulo" (provado no ERP da Social em 2026-11-26).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

for (const file of ['core/module-activation.js', 'core/cluster-invalidate.js']) {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    // chaves de objeto e paramName literais
    const keys = [...src.matchAll(/\b(MASTER_[A-Z0-9_]+)\s*:/g)].map(m => m[1]);
    const names = [...src.matchAll(/paramName:\s*['"](MASTER_[A-Z0-9_]+)['"]/g)].map(m => m[1]);
    assert.deepEqual([...keys, ...names], [], `${file} envia parâmetro MASTER_* ao botão: ${[...keys, ...names].join(', ')}`);
}

const java = readFileSync(new URL('../erp-activator/src/br/com/dm/sankhya/mcp/ModuleActivationAction.java', import.meta.url), 'utf8');
const javaParams = [...java.matchAll(/(?:parameter\(ctx,\s*|ctx\.getParam\(|param\()"(MASTER_[A-Z0-9_]+)"/g)].map(m => m[1]);
assert.deepEqual(javaParams, [], `o ativador lê parâmetro MASTER_*: ${javaParams.join(', ')}`);
console.log('OK: nenhum parâmetro MASTER_* entre MCP e ativador.');
