// Ambiente do Jest com um Postgres embutido (PGlite). É carregado aqui fora porque o Jest não aceita
// o import dinâmico que ele faz. Uso no teste: @jest-environment <rootDir>/../test/ambiente-postgres.js
const { TestEnvironment } = require('jest-environment-node');
const { PGlite } = require('@electric-sql/pglite');

module.exports = class extends TestEnvironment {
  async setup() {
    await super.setup();
    this.global.criarPostgres = () => PGlite.create();
  }
};
