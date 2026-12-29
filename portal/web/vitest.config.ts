import { mergeConfig } from 'vitest/config';
import base from './vite.config';

export default mergeConfig(base, {
  // sem cache: o QA monta as dependências só para leitura
  test: { cache: false, environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}'], setupFiles: ['src/testes/apoio.tsx'], restoreMocks: true, testTimeout: 15_000 },
});
