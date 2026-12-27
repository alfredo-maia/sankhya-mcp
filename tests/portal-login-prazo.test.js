// O prazo padrão que o painel mostra é o que o portal aplica (docs/specs/199-login-12-horas.md).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SESSAO_PADRAO_HORAS } from '../portal/web/src/seguranca.ts';

const ler = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const doPortal = ler('../portal/api/src/clients/client.types.ts').match(/export const DEFAULT_SESSION_HOURS = (\d+);/)?.[1];
assert.equal(SESSAO_PADRAO_HORAS, 12);
assert.equal(Number(doPortal), SESSAO_PADRAO_HORAS, 'painel e portal com o mesmo padrão');
const tela = ler('../portal/web/src/pages/SegurancaEmpresa.tsx');
assert.match(tela, /Vazio usa o padrão \(\$\{SESSAO_PADRAO_HORAS\} h\)/);
assert.match(tela, /placeholder=\{String\(SESSAO_PADRAO_HORAS\)\}/);
assert.doesNotMatch(tela, /padrão \(\d+ h\)/, 'número solto na tela');
console.log('portal-login-prazo: OK');
