import { mergeConfig } from 'vitest/config';
import base from './vite.config';

export default mergeConfig(base, {
  test: { environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}'], setupFiles: ['src/testes/apoio.tsx'], restoreMocks: true, testTimeout: 15_000 },
});
