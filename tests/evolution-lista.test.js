// Correção da lista nativa na imagem da Evolution: troca só os dois trechos e para se a base mudar.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { corrigir, TROCAS } = createRequire(import.meta.url)('../whatsapp/evolution/corrigir-lista.cjs');
const base = `a;${TROCAS[0][0]};b;${TROCAS[1][0]};c`;
assert.equal(corrigir(base), `a;${TROCAS[0][1]};b;${TROCAS[1][1]};c`);
assert.throws(() => corrigir(corrigir(base)), /achado 0/, 'já corrigido');
assert.throws(() => corrigir(base + base), /achado 2/);
console.log('evolution-lista: ok');
